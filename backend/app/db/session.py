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


# places 表在引入 Provider 架构前的遗留列。这些列在新模型中已不存在。
_LEGACY_PLACES_COLUMNS = ("amap_poi_id",)

# 迁移过程中使用的临时表名。若外键仍指向它，说明该库被早期版本的迁移脚本损坏过。
_LEGACY_PLACES_TABLE = "places_legacy"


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
        copied = [column.name for column in model_table.columns if column.name in existing]
        column_list = ", ".join(f'"{name}"' for name in copied)
        connection.exec_driver_sql(
            f'INSERT INTO "{table}" ({column_list}) SELECT {column_list} FROM "{temporary}"'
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

                # 两边都存在的列直接拷贝；provider_place_id 用旧列兜底（可能为 NULL）
                copied = [name for name in target_columns if name in existing]
                column_list = ", ".join(f'"{name}"' for name in copied)
                if "provider_place_id" in copied:
                    # COALESCE 保证已有值不被覆盖，同时补上半迁移状态下的 NULL
                    select_list = ", ".join(
                        'COALESCE("provider_place_id", "amap_poi_id")'
                        if name == "provider_place_id"
                        else f'"{name}"'
                        for name in copied
                    )
                else:
                    select_list = column_list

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
