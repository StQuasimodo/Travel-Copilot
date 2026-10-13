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
    if name in {"kind"}:
        return "'sightseeing'"
    if name in {"ticket_source", "cost_source"}:
        return "'unknown'"
    if name in {"source"}:
        return "'amap'"
    if name in {"confidence"}:
        return "'unknown'"
    if name in {"raw_tags", "tips", "payload", "details", "snapshot_json"}:
        return "'[]'"
    return None


def _repair_broken_place_foreign_key(engine: Engine) -> None:
    """修复指向已删除的 places_legacy 的外键。

    背景：SQLite 在 ALTER TABLE ... RENAME 时会顺带改写引用它的外键定义。
    早期版本的迁移脚本没有先关闭外键约束，导致引用 places 的表（activities、
    place_sources 等）在 places 重建后仍指向 places_legacy；该表随后被删除，
    于是任何写入这些表的操作都会报 "no such table: main.places_legacy"。

    做法是**通用**的：扫描所有表的外键，凡是指向 places_legacy 的就重建该表，
    把外键修回 places。仅在确实检测到损坏时执行，且数据会被完整拷贝。
    """
    broken_tables: list[str] = []
    with engine.connect() as connection:
        tables = [
            row[0]
            for row in connection.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        ]
        for table in tables:
            foreign_keys = connection.exec_driver_sql(
                f'PRAGMA foreign_key_list("{table}")'
            ).fetchall()
            if any(row[2] == _LEGACY_PLACES_TABLE for row in foreign_keys):
                broken_tables.append(table)

    if not broken_tables:
        return

    logger.warning(
        "db.repair_broken_fk",
        extra={"tables": broken_tables, "referenced": _LEGACY_PLACES_TABLE},
    )

    from app.db.models import Base

    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        try:
            for table in broken_tables:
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

    用显式 BEGIN/COMMIT 包住，失败则整体回滚；先删该表的索引，
    因为 ALTER TABLE RENAME 不会重命名索引，旧索引名会与新表冲突。
    """
    temporary = f"{table}_repaired"
    connection.exec_driver_sql("BEGIN")
    try:
        connection.exec_driver_sql(f'DROP TABLE IF EXISTS "{temporary}"')
        for index_row in connection.exec_driver_sql(
            "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?", (table,)
        ).fetchall():
            name = index_row[0]
            # sqlite_autoindex_* 由 UNIQUE/PRIMARY KEY 自动生成，不能也不需手动删除
            if name and not name.startswith("sqlite_autoindex"):
                connection.exec_driver_sql(f'DROP INDEX IF EXISTS "{name}"')

        connection.exec_driver_sql(f'ALTER TABLE "{table}" RENAME TO "{temporary}"')
        model_table.create(bind=connection)

        existing = {
            row[1]
            for row in connection.exec_driver_sql(f'PRAGMA table_info("{temporary}")').fetchall()
        }
        # 逐列构造：旧表已有的直接拷贝；模型新增的列要给出取值，否则 NOT NULL 会挡下整次迁移
        # （模型 default 是 Python 端默认值，原生 INSERT ... SELECT 不会触发）。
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
                expressions.append(f"{missing_value} AS \"{name}\"")

        column_list = ", ".join(f'"{name}"' for name in copied)
        select_list = ", ".join(expressions)
        connection.exec_driver_sql(
            f'INSERT INTO "{table}" ({column_list}) SELECT {select_list} FROM "{temporary}"'
        )
        connection.exec_driver_sql(f'DROP TABLE "{temporary}"')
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
