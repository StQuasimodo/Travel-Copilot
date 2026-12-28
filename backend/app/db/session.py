"""数据库会话与初始化。"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.models import Base

logger = get_logger(__name__)

_engine: Engine | None = None
_SessionFactory: sessionmaker[Session] | None = None


def _enable_sqlite_foreign_keys(engine: Engine) -> None:
    """SQLite 默认不强制外键，不开启会导致级联删除失效。"""

    @event.listens_for(engine, "connect")
    def _set_pragma(dbapi_connection, _connection_record) -> None:  # noqa: ANN001
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        settings = get_settings()
        url = settings.sqlalchemy_url
        connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
        _engine = create_engine(url, connect_args=connect_args, future=True)
        if url.startswith("sqlite"):
            _enable_sqlite_foreign_keys(_engine)
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    global _SessionFactory
    if _SessionFactory is None:
        _SessionFactory = sessionmaker(bind=get_engine(), autoflush=False, expire_on_commit=False)
    return _SessionFactory


def init_db() -> None:
    """创建缺失的表，并做最小化的兼容迁移。

    MVP 阶段表结构仍在演进，因此用 create_all 而不是迁移工具；
    引入 Alembic 的时机见 docs/ROADMAP.md 的已知风险表。

    这里处理一个具体的历史遗留：`places.amap_poi_id` 在引入地图 Provider 架构后
    改名为 `provider_place_id`。SQLite 既不支持 DROP COLUMN 也不支持修改列约束，
    而旧库的 `amap_poi_id` 是 NOT NULL —— 只加新列会导致插入时报
    "NOT NULL constraint failed"。因此这里做一次受控的表重建（建新表 → 拷数据 → 换名）。
    """
    import app.db.models  # noqa: F401  确保所有模型已注册到 metadata

    engine = get_engine()
    Base.metadata.create_all(bind=engine)
    _migrate_places_columns(engine)
    _repair_broken_place_foreign_key(engine)
    _migrate_provider_columns(engine)
    _migrate_place_unique_constraint(engine)
    _ensure_place_photo_urls(engine)
    _ensure_trip_preference_columns(engine)
    _migrate_optional_dates(engine)
    _ensure_activity_schedule_window(engine)


def _ensure_activity_schedule_window(engine: Engine) -> None:
    """旧活动只补可空 JSON 列，不重建或改写任何已有活动。"""
    if engine.dialect.name != 'sqlite':
        return
    with engine.begin() as connection:
        columns = connection.exec_driver_sql('PRAGMA table_info(activities)').fetchall()
        if columns and 'schedule_window' not in {column[1] for column in columns}:
            connection.exec_driver_sql('ALTER TABLE activities ADD COLUMN schedule_window JSON')


# places 表在引入 Provider 架构前的遗留列。这些列在新模型中已不存在。
_LEGACY_PLACES_COLUMNS = ("amap_poi_id",)

# 迁移过程中使用的临时表名。若外键仍指向它，说明该库被早期版本的迁移脚本损坏过。
_LEGACY_PLACES_TABLE = "places_legacy"

# 引入地图 Provider 架构时漏掉的列：provider / coordinate_system。
# 不加这两列的后果很严重 —— 读取地点时会回退到模型默认值，
# 把演示数据（provider=none）或百度数据（provider=baidu）统统标成高德（amap）。
# 这是"把数据伪装成另一来源"的正确性问题，因此单独做一次带回填的迁移。
_PROVIDER_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("provider", "VARCHAR(20)", "amap"),
    ("coordinate_system", "VARCHAR(10)", "gcj02"),
)


def _migrate_provider_columns(engine: Engine) -> None:
    """补上 provider / coordinate_system 两列，并按 source 回填历史数据。

    回填依据：source 字段一直在持久化，它能可靠地反映数据真实来源。
    - source 为 amap/baidu/huawei → provider 取同名值
    - source 为 fixture（演示数据）→ provider 取 none，绝不能标成某家厂商
    - 其余（user 等）→ 保持默认，由 coordinate_system 与 confidence 共同表达不确定性
    """
    with engine.connect() as connection:
        rows = connection.exec_driver_sql("PRAGMA table_info(places)").fetchall()
        if not rows:
            return
        existing = {row[1] for row in rows}
        missing = [column for column, _, _ in _PROVIDER_COLUMNS if column not in existing]
        if not missing:
            return

        logger.warning("db.migrate_provider_columns", extra={"missing": missing})

    with engine.begin() as connection:
        for column, column_type, default in _PROVIDER_COLUMNS:
            if column in missing:
                connection.exec_driver_sql(
                    f'ALTER TABLE places ADD COLUMN "{column}" {column_type} DEFAULT \'{default}\''
                )

        # 按 source 回填 provider（覆盖列默认值）
        connection.exec_driver_sql(
            "UPDATE places SET provider = source "
            "WHERE source IN ('amap','baidu','huawei')"
        )
        # 演示数据的坐标由 seed_demo.py 按 GCJ-02 录入（真实杭州坐标），
        # 因此 coordinate_system 保持 gcj02；关键是把 provider 标成 none，
        # 绝不能让它留在默认值 amap 上。
        connection.exec_driver_sql(
            "UPDATE places SET provider = 'none' WHERE source = 'fixture'"
        )
        # 坐标系：先统一为 GCJ-02，再单独把百度改成 BD-09。
        # 顺序很重要 —— 反过来写会把百度覆盖回 gcj02（曾经踩过这个坑）。
        connection.exec_driver_sql(
            "UPDATE places SET coordinate_system = 'gcj02' "
            "WHERE provider IN ('amap','baidu','huawei','none')"
        )
        connection.exec_driver_sql(
            "UPDATE places SET coordinate_system = 'bd09' WHERE provider = 'baidu'"
        )


def _missing_column_expression(name: str) -> str | None:
    """旧表缺少某列时，拷贝阶段该列应取什么值。

    只对**非空列**需要取值（NOT NULL 约束不允许 NULL）；可空列返回 None 表示跳过，
    让它保持 NULL。取值必须按语义正确，不能图省事统一填默认值 ——
    例如 provider 若统一填 'amap'，演示数据就会被标成高德数据。
    """
    if name == "provider":
        # 按 source 推断：演示数据(fixture) → none，其余按来源同名映射
        return (
            "CASE \"source\" "
            "WHEN 'amap' THEN 'amap' "
            "WHEN 'baidu' THEN 'baidu' "
            "WHEN 'huawei' THEN 'huawei' "
            "WHEN 'fixture' THEN 'none' "
            "ELSE 'none' END"
        )
    if name == "coordinate_system":
        return "CASE WHEN \"source\" = 'baidu' THEN 'bd09' ELSE 'gcj02' END"
    if name == "provider_place_id":
        # 正常情况下由上面的 COALESCE 分支处理；这里只是兜底，避免出现 NULL
        return "COALESCE(\"amap_poi_id\", 'legacy-unknown')"
    if name == "photo_urls":
        # 历史数据从未抓取过高德图片，只能给空数组。
        # 不能填任何占位 URL —— 那会让前端把编造的地址当成真实图片。
        return "'[]'"
    if name in {"kind"}:
        return "'sightseeing'"
    if name in {"ticket_source", "cost_source"}:
        return "'unknown'"
    if name in {"source"}:
        return "'amap'"
    if name in {"confidence"}:
        return "'unknown'"
    if name in {"raw_tags", "tips"}:
        return "'[]'"
    if name in {"payload", "details", "snapshot_json"}:
        return "'{}'"
    if name == "fetched_at":
        return "'1970-01-01T00:00:00+00:00'"
    return None


def _broken_foreign_key_tables(engine: Engine) -> dict[str, str]:
    """找出外键指向**不存在表**的所有表，返回 {表名: 被引用的缺失表}。

    为什么要通用判断而不是只看某个固定表名：SQLite 在 ALTER TABLE ... RENAME 时
    会把引用一并改写成新名字。一旦临时表随后被删除，引用它的表就指向了不存在的表，
    后续任何写入都会报 "no such table"。这类损坏的表名取决于当时用的临时表名，
    因此必须按"目标表是否存在"来判断，而不是硬编码名字。
    """
    result: dict[str, str] = {}
    with engine.connect() as connection:
        tables = {
            row[0]
            for row in connection.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
        for table in tables:
            foreign_keys = connection.exec_driver_sql(
                f'PRAGMA foreign_key_list("{table}")'
            ).fetchall()
            for row in foreign_keys:
                referenced = row[2]
                if referenced not in tables:
                    result[table] = referenced
                    break
    return result


def _repair_broken_place_foreign_key(engine: Engine) -> None:
    """修复指向已删除表的外键（由 SQLite 的 RENAME 改写导致）。

    背景：SQLite 在 ALTER TABLE ... RENAME 时会顺带改写引用它的外键定义。
    早期版本的迁移脚本用 RENAME 重建 places 表，导致 activities / place_sources
    等引用表的外键指向了临时表名；临时表删除后，这些表就永久损坏。

    修复方式：扫描所有表，凡外键指向不存在的表，就按当前模型重建该表（保留数据）。
    新版的 _rebuild_table 已改为完全不使用 RENAME，因此不会再产生此类损坏。
    """
    broken = _broken_foreign_key_tables(engine)
    if not broken:
        return

    logger.warning("db.repair_broken_fk", extra={"tables": sorted(broken)})

    from app.db.models import Base

    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        try:
            for table in sorted(broken):
                model_table = Base.metadata.tables.get(table)
                if model_table is None:
                    logger.error("db.repair_missing_model", extra={"table": table})
                    continue
                _rebuild_table(connection, table, model_table)
        finally:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")


def _migrate_place_unique_constraint(engine: Engine) -> None:
    """把地点唯一约束从 (行程, POI ID) 升级为 (行程, 服务商, POI ID)。

    旧约束只按 provider_place_id 去重，而高德 POI ID 与百度 uid 是两套独立命名空间，
    同一个字符串可能指向完全不同的地点。旧约束会让"同一行程内切换 Provider 后
    两家各有一个同 ID 地点"这种合法情况插入失败。

    做法：检测旧约束索引是否存在，存在则按当前模型重建 places 表（保留数据）。
    """
    with engine.connect() as connection:
        rows = connection.exec_driver_sql("PRAGMA table_info(places)").fetchall()
        if not rows:
            return
        indexes = {
            row[1]
            for row in connection.exec_driver_sql(
                "SELECT type, name FROM sqlite_master WHERE tbl_name='places'"
            ).fetchall()
        }
        # 旧约束在 SQLite 中体现为自动索引 sqlite_autoindex_places_N，
        # 无法按名字判断语义，因此改用"索引列组合"来识别。
        legacy_found = False
        for name in indexes:
            if not name or name.startswith("sqlite_autoindex") is False:
                continue
            info = connection.exec_driver_sql(f'PRAGMA index_info("{name}")').fetchall()
            columns = [row[2] for row in info]
            if columns == ["trip_id", "provider_place_id"]:
                legacy_found = True
                break
        if not legacy_found:
            return

    logger.warning("db.migrate_place_unique_constraint")

    from app.db.models import Place as PlaceModel

    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        # 重建表会 RENAME，必须关外键，否则引用表的外键会被改写（见 _repair_broken_place_foreign_key）
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        try:
            _rebuild_table(connection, "places", PlaceModel.__table__)
        finally:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")


def _rebuild_table(connection, table: str, model_table) -> None:  # noqa: ANN001
    """按模型定义重建一张表并保留数据。

    步骤（顺序至关重要）：
        1. 以同样的列定义建一张**临时表**
        2. 把数据从原表拷进临时表（按列名匹配，缺失的非空列按语义取值）
        3. 删除原表，再把临时表改名为原表名

    **为什么不能反过来（先把原表 RENAME 成临时名）**：SQLite 在
    `ALTER TABLE 被引用表 RENAME` 时，会把引用它的外键定义一并改写成新表名。
    改成临时名后，临时表一旦删除，引用方（activities / place_sources）就永久指向
    不存在的表，之后任何写入都报 "no such table: main.xxx_repaired"。
    本项目已因此损坏过两次数据库，因此这里改为对**没有任何表引用的临时表**做改名 ——
    原表名全程不变，引用方外键自然指向重建后的新表。
    """
    temporary = f"{table}_repaired"
    connection.exec_driver_sql("BEGIN")
    try:
        connection.exec_driver_sql(f'DROP TABLE IF EXISTS "{temporary}"')
        # 旧索引名会与新表的索引冲突，先删（自动索引不能也不需删）
        for index_row in connection.exec_driver_sql(
            "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?", (table,)
        ).fetchall():
            name = index_row[0]
            if name and not name.startswith("sqlite_autoindex"):
                connection.exec_driver_sql(f'DROP INDEX IF EXISTS "{name}"')

        # 用模型定义复制出一张临时表（to_metadata 只改表名，列与约束保持完全一致）
        temp_table = model_table.to_metadata(model_table.metadata, name=temporary)
        try:
            temp_table.create(bind=connection, checkfirst=False)

            existing = {
                row[1]
                for row in connection.exec_driver_sql(
                    f'PRAGMA table_info("{table}")'
                ).fetchall()
            }
            # 逐列构造：原表已有的直接拷贝；模型新增的非空列必须给出取值，
            # 否则插入 NULL 会违反 NOT NULL 并让整次迁移失败
            # （模型的 default 只是 Python 端默认值，原生 INSERT ... SELECT 不会触发）。
            copied: list[str] = []
            expressions: list[str] = []
            for column in model_table.columns:
                name = column.name
                if name in existing:
                    copied.append(name)
                    expressions.append(f'"{name}"')
                    continue
                if column.nullable:
                    continue  # 可空列缺失时留空即可
                missing_value = _missing_column_expression(name)
                if missing_value is not None:
                    copied.append(name)
                    expressions.append(f'{missing_value} AS "{name}"')

            column_list = ", ".join(f'"{name}"' for name in copied)
            select_list = ", ".join(expressions)
            connection.exec_driver_sql(
                f'INSERT INTO "{temporary}" ({column_list}) SELECT {select_list} FROM "{table}"'
            )
            connection.exec_driver_sql(f'DROP TABLE "{table}"')
            connection.exec_driver_sql(f'ALTER TABLE "{temporary}" RENAME TO "{table}"')
        finally:
            # metadata 是进程级共享对象，用完必须移除临时表定义
            model_table.metadata.remove(temp_table)
    except Exception:
        connection.exec_driver_sql("ROLLBACK")
        raise
    else:
        connection.exec_driver_sql("COMMIT")


def _migrate_places_columns(engine: Engine) -> None:
    """把旧的 places 表迁移到当前模型定义。

    SQLite 既不支持 DROP COLUMN 也不支持修改列约束，因此只能重建表：
        1. 关闭外键约束（关键，见下）
        2. 旧表改名为 places_legacy
        3. 按当前模型 DDL 建一张新的 places
        4. 按列名把数据拷进新表
        5. 删除 legacy，恢复外键约束

    **为什么必须关外键**：activities.place_id 外键指向 places。SQLite 在
    ALTER TABLE ... RENAME 时会把引用一并改名，于是外键变成指向 places_legacy；
    等我们删掉 places_legacy，activities 的外键就指向了不存在的表，
    后续任何写操作都会报 "no such table: main.places_legacy"。
    关闭外键后 RENAME 不会改写引用，新表建好后引用原样指向 places。

    安全性：整个过程在一个事务内完成，失败即回滚；只有在检测到遗留列时才执行。
    """
    # 关键：PRAGMA foreign_keys 在事务内不生效，因此必须使用自动提交连接，
    # 并且在**任何查询之前**设定 isolation_level（SQLAlchemy 要求事务未开始时才可改）。
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        rows = connection.exec_driver_sql("PRAGMA table_info(places)").fetchall()
        if not rows:
            return  # 表刚由 create_all 建好，列名已是新的

        existing = {row[1] for row in rows}
        if not any(column in existing for column in _LEGACY_PLACES_COLUMNS):
            return  # 已经是当前结构

        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        try:
            # 用一个显式事务包住整个重建过程，失败可整体回滚
            connection.exec_driver_sql("BEGIN")
            try:
                # 新列不存在时先补上，便于随后统一回填
                if "provider_place_id" not in existing:
                    connection.exec_driver_sql(
                        "ALTER TABLE places ADD COLUMN provider_place_id VARCHAR(128)"
                    )
                    existing.add("provider_place_id")

                from app.db.models import Place as PlaceModel

                target_columns = [column.name for column in PlaceModel.__table__.columns]

                connection.exec_driver_sql("DROP TABLE IF EXISTS places_legacy")
                connection.exec_driver_sql("ALTER TABLE places RENAME TO places_legacy")
                PlaceModel.__table__.create(bind=connection)

                # 逐列构造拷贝表达式。两类特殊处理：
                # 1) provider_place_id：旧列叫 amap_poi_id，需要回退取值；
                # 2) 旧表根本没有的非空列（provider / coordinate_system）：
                #    模型的 default 只是 Python 端默认值，原生 INSERT ... SELECT 不会触发，
                #    直接拷贝会插入 NULL 并违反 NOT NULL 约束 —— 必须显式给出取值。
                select_expressions: list[str] = []
                copied_columns: list[str] = []
                for name in target_columns:
                    if name == "provider_place_id" and "provider_place_id" not in existing:
                        select_expressions.append('COALESCE("provider_place_id", "amap_poi_id")')
                        copied_columns.append(name)
                        continue
                    if name in existing:
                        if name == "provider_place_id":
                            select_expressions.append('COALESCE("provider_place_id", "amap_poi_id")')
                        else:
                            select_expressions.append(f'"{name}"')
                        copied_columns.append(name)
                        continue
                    missing_value = _missing_column_expression(name)
                    if missing_value is not None:
                        select_expressions.append(f"{missing_value} AS \"{name}\"")
                        copied_columns.append(name)

                column_list = ", ".join(f'"{name}"' for name in copied_columns)
                select_list = ", ".join(select_expressions)
                connection.exec_driver_sql(
                    f"INSERT INTO places ({column_list}) SELECT {select_list} FROM places_legacy"
                )
                connection.exec_driver_sql("DROP TABLE places_legacy")
            except Exception:
                connection.exec_driver_sql("ROLLBACK")
                raise
            else:
                connection.exec_driver_sql("COMMIT")
        finally:
            # 无论成功失败都要恢复外键约束，避免后续写入失去完整性检查
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")


@contextmanager
def session_scope() -> Iterator[Session]:
    """事务边界：正常提交，异常回滚。"""
    session = get_session_factory()()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_db() -> Iterator[Session]:
    """FastAPI 依赖注入用。"""
    session = get_session_factory()()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def _ensure_place_photo_urls(engine: Engine) -> None:
    """给已有的 places 表补上 photo_urls 列。

    为什么单独写一个而不是依赖 create_all：`create_all` 只建**缺失的表**，
    不会给已存在的表加列。历史库因此会缺这一列，读取地点时直接报
    "no such column: places.photo_urls"。

    补列用 ALTER TABLE ADD COLUMN 就够（不像 provider 那样需要回填语义）：
    历史数据从未抓取过高德图片，空数组是唯一正确的取值，
    不能填任何占位 URL —— 那会让前端把编造的地址当成真实图片。
    """
    from sqlalchemy import text

    with engine.connect() as connection:
        existing = {
            row[1]
            for row in connection.exec_driver_sql('PRAGMA table_info("places")').fetchall()
        }
        if not existing:
            return  # 表还不存在，create_all 会按新模型建好
        if "photo_urls" in existing:
            return
        connection.exec_driver_sql(
            'ALTER TABLE "places" ADD COLUMN "photo_urls" JSON DEFAULT \'[]\' NOT NULL'
        )
        connection.commit()


def _ensure_trip_preference_columns(engine: Engine) -> None:
    """给已有的 trip_preferences 表补上缺失的 Trip Setup 列。

    create_all 只建缺失的表，不会给已有表加列。
    缺列的后果是读取行程直接报 "no such column"，整个工作台打不开。
    """
    columns: tuple[tuple[str, str, str], ...] = (
        ("departure_location", "VARCHAR(60)", ""),
        ("transport_modes", "JSON", "[]"),
        ("must_visit_places", "JSON", "[]"),
        ("excluded_places", "JSON", "[]"),
        ("travel_preferences", "JSON", "[]"),
        ("daily_end_time", "VARCHAR(5)", "21:00"),
        ("dietary_preferences", "VARCHAR(160)", ""),
        ("budget_mode", "VARCHAR(20)", "unknown"),
        ("budget_scope", "VARCHAR(20)", "total"),
        ("budget_per_person", "FLOAT", ""),
    )
    with engine.connect() as connection:
        existing = {
            row[1]
            for row in connection.exec_driver_sql('PRAGMA table_info("trip_preferences")').fetchall()
        }
        if not existing:
            return
        for name, column_type, default in columns:
            if name in existing:
                continue
            if default:
                ddl = (
                    f'ALTER TABLE "trip_preferences" ADD COLUMN "{name}" '
                    f"{column_type} DEFAULT '{default}'"
                )
                if column_type != "JSON":
                    ddl += " NOT NULL"
            else:
                ddl = f'ALTER TABLE "trip_preferences" ADD COLUMN "{name}" {column_type}'
            connection.exec_driver_sql(ddl)
        connection.commit()


def _migrate_optional_dates(engine: Engine) -> None:
    """保留旧数据及外键，放宽日期空值；每张表事务重建，支持中断后重试。"""
    if engine.dialect.name != "sqlite":
        return
    from app.db.models import Trip, Day

    targets = [(Trip.__table__, {"start_date", "end_date"}), (Day.__table__, {"date"})]
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        pending = []
        for table, columns in targets:
            rows = connection.exec_driver_sql(f'PRAGMA table_info("{table.name}")').fetchall()
            if not any(row[1] in columns and row[3] for row in rows):
                continue
            if {row[1] for row in rows} - set(table.columns.keys()):
                raise RuntimeError(f"{table.name} 存在未知列，停止日期迁移以保护数据")
            if connection.exec_driver_sql("SELECT 1 FROM sqlite_master WHERE name=?", (f"{table.name}_repaired",)).first():
                raise RuntimeError(f"{table.name} 临时表已存在，停止日期迁移以保护数据")
            objects = connection.exec_driver_sql(
                "SELECT type, name FROM sqlite_master WHERE tbl_name=? AND type IN ('index', 'trigger')",
                (table.name,)).fetchall()
            known_indexes = {index.name for index in table.indexes}
            if any(kind == "trigger" or (not name.startswith("sqlite_autoindex") and name not in known_indexes)
                   for kind, name in objects):
                raise RuntimeError(f"{table.name} 存在自定义索引或触发器，停止日期迁移以保护结构")
            pending.append(table)
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        try:
            for table in pending:
                _rebuild_table(connection, table.name, table)
        finally:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
