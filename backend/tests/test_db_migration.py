"""数据库结构兼容迁移测试。

背景：引入地图 Provider 架构后，`places.amap_poi_id` 改名为 `provider_place_id`。
SQLite 不支持 DROP COLUMN 也不支持修改列约束，而旧库的 `amap_poi_id` 是 NOT NULL ——
只加新列会让后续插入直接报 "NOT NULL constraint failed"。
因此需要一个受控的表重建迁移，并且**必须验证数据不丢**。
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from sqlalchemy import create_engine

from app.db.models import Place as PlaceModel
from app.db.session import _migrate_places_columns

# 引入 Provider 架构之前的 places 表结构（节选关键列，包含 NOT NULL 的 amap_poi_id）
_LEGACY_PLACES_DDL = """
CREATE TABLE places (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    trip_id VARCHAR(32) NOT NULL,
    amap_poi_id VARCHAR(64) NOT NULL,
    name VARCHAR(160) NOT NULL,
    kind VARCHAR(30) NOT NULL,
    category VARCHAR(160),
    lng FLOAT NOT NULL,
    lat FLOAT NOT NULL,
    address VARCHAR(255),
    city VARCHAR(80),
    tel VARCHAR(80),
    rating FLOAT,
    opening_hours JSON,
    ticket_amount FLOAT,
    ticket_source VARCHAR(20) NOT NULL,
    source VARCHAR(20) NOT NULL,
    confidence VARCHAR(20) NOT NULL,
    raw_tags JSON NOT NULL,
    fetched_at DATETIME NOT NULL
)
"""


def _build_legacy_db(path: Path, *, with_new_column: bool) -> None:
    connection = sqlite3.connect(path)
    connection.executescript(_LEGACY_PLACES_DDL)
    if with_new_column:
        # 模拟"已经跑过一次加列迁移"的中间状态：
        # 新列已存在，但历史行的值仍为 NULL —— 这正是最容易踩的坑。
        connection.execute("ALTER TABLE places ADD COLUMN provider_place_id VARCHAR(128)")
    connection.execute(
        """
        INSERT INTO places (trip_id, amap_poi_id, name, kind, lng, lat, ticket_source,
                            source, confidence, raw_tags, fetched_at)
        VALUES ('trip-1', 'B000A83M61', '西湖', 'sightseeing', 120.15, 30.28, 'unknown',
                'amap', 'verified', '[]', '2026-01-01 00:00:00')
        """
    )
    connection.execute(
        """
        INSERT INTO places (trip_id, amap_poi_id, name, kind, lng, lat, ticket_source,
                            source, confidence, raw_tags, fetched_at)
        VALUES ('trip-1', 'B000A83M62', '灵隐寺', 'sightseeing', 120.10, 30.24, 'unknown',
                'amap', 'verified', '[]', '2026-01-01 00:00:00')
        """
    )
    connection.commit()
    connection.close()


def _inspect(path: Path) -> tuple[list[str], list[tuple[str | None, str]]]:
    connection = sqlite3.connect(path)
    columns = [row[1] for row in connection.execute("PRAGMA table_info(places)")]
    rows = list(
        connection.execute("SELECT provider_place_id, name FROM places ORDER BY name")
    )
    connection.close()
    return columns, rows


def test_migration_removes_legacy_column_and_preserves_rows(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy.db"
    _build_legacy_db(db_path, with_new_column=True)

    columns_before, rows_before = _inspect(db_path)
    assert "amap_poi_id" in columns_before
    assert len(rows_before) == 2
    # 半迁移状态下新列全为 NULL，迁移必须把它补上
    assert all(row[0] is None for row in rows_before)

    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    _migrate_places_columns(engine)

    columns_after, rows_after = _inspect(db_path)
    assert "amap_poi_id" not in columns_after, "遗留列必须被移除"
    assert "provider_place_id" in columns_after
    assert sorted(rows_after) == [
        ("B000A83M61", "西湖"),
        ("B000A83M62", "灵隐寺"),
    ], "迁移必须保留数据并从旧列回填标识"


def test_migration_backfills_new_column_when_absent(tmp_path: Path) -> None:
    """旧库完全没有新列时，必须从旧列回填标识，而不是留空。"""
    db_path = tmp_path / "legacy_old.db"
    _build_legacy_db(db_path, with_new_column=False)

    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    _migrate_places_columns(engine)

    columns, rows = _inspect(db_path)
    assert "amap_poi_id" not in columns
    assert sorted(row[0] for row in rows if row[0]) == ["B000A83M61", "B000A83M62"]


def test_migration_is_noop_on_current_schema(tmp_path: Path) -> None:
    """当前结构上重复执行必须安全（幂等）。"""
    db_path = tmp_path / "current.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    PlaceModel.__table__.create(bind=engine)

    _migrate_places_columns(engine)
    _migrate_places_columns(engine)

    columns, _ = _inspect(db_path)
    assert "provider_place_id" in columns
    assert "amap_poi_id" not in columns


def test_migration_leaves_no_legacy_table_behind(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy_cleanup.db"
    _build_legacy_db(db_path, with_new_column=True)

    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    _migrate_places_columns(engine)

    connection = sqlite3.connect(db_path)
    tables = {
        row[0]
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    connection.close()
    assert "places" in tables
    assert "places_legacy" not in tables, "临时表必须被清理"


@pytest.mark.parametrize("with_new_column", [True, False])
def test_migrated_table_accepts_insert_without_legacy_column(
    tmp_path: Path, with_new_column: bool
) -> None:
    """迁移后必须能正常插入 —— 这正是原始故障的直接复现。"""
    db_path = tmp_path / f"insert_{with_new_column}.db"
    _build_legacy_db(db_path, with_new_column=with_new_column)

    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    _migrate_places_columns(engine)

    connection = sqlite3.connect(db_path)
    connection.execute(
        """
        INSERT INTO places (trip_id, provider_place_id, name, kind, lng, lat, ticket_source,
                            source, confidence, raw_tags, fetched_at)
        VALUES ('trip-2', 'demo-1', '演示地点', 'sightseeing', 120.1, 30.2, 'unknown',
                'fixture', 'unknown', '[]', '2026-01-02 00:00:00')
        """
    )
    connection.commit()
    count = connection.execute("SELECT COUNT(*) FROM places").fetchone()[0]
    connection.close()
    assert count == 3


# ─────────────────────────────────────────────────────────────
# 外键损坏修复
# ─────────────────────────────────────────────────────────────


def _build_broken_fk_db(path: Path) -> None:
    """构造"activities 外键指向 places_legacy"的损坏库。

    这是早期迁移脚本（未先关闭外键约束）留下的真实故障形态：
    SQLite 在 RENAME 时把外键一起改写，places_legacy 随后被删除，
    于是任何写入 activities 的操作都会报 no such table。
    """
    connection = sqlite3.connect(path)
    connection.executescript(
        """
        CREATE TABLE places (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            provider_place_id VARCHAR(128) NOT NULL,
            name VARCHAR(160) NOT NULL
        );
        CREATE TABLE days (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            trip_id VARCHAR(32) NOT NULL
        );
        CREATE TABLE activities (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            day_id INTEGER NOT NULL REFERENCES days(id) ON DELETE CASCADE,
            place_id INTEGER REFERENCES places_legacy(id) ON DELETE SET NULL,
            activity_key VARCHAR(64) NOT NULL,
            order_index INTEGER NOT NULL,
            kind VARCHAR(30) NOT NULL,
            title VARCHAR(160) NOT NULL,
            start_time VARCHAR(5) NOT NULL,
            end_time VARCHAR(5) NOT NULL,
            duration_minutes INTEGER NOT NULL,
            reason TEXT,
            reason_source VARCHAR(20) NOT NULL,
            tips JSON NOT NULL,
            cost_amount FLOAT,
            cost_source VARCHAR(20) NOT NULL,
            locked BOOLEAN NOT NULL
        );
        CREATE INDEX ix_activities_day_order ON activities (day_id, order_index);
        INSERT INTO days (trip_id) VALUES ('trip-1');
        INSERT INTO activities (day_id, place_id, activity_key, order_index, kind, title,
                                start_time, end_time, duration_minutes, reason_source,
                                tips, cost_source, locked)
        VALUES (1, NULL, 'P1', 0, 'sightseeing', '西湖', '09:00', '10:30', 90, 'llm',
                '[]', 'unknown', 0);
        """
    )
    connection.commit()
    connection.close()


def test_repair_fixes_foreign_key_pointing_at_dropped_table(tmp_path: Path) -> None:
    from app.db.session import _repair_broken_place_foreign_key

    db_path = tmp_path / "broken_fk.db"
    _build_broken_fk_db(db_path)
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)

    before = list(
        sqlite3.connect(db_path).execute("PRAGMA foreign_key_list(activities)")
    )
    assert any(row[2] == "places_legacy" for row in before), "前置条件：外键应指向不存在的表"

    _repair_broken_place_foreign_key(engine)

    connection = sqlite3.connect(db_path)
    after = list(connection.execute("PRAGMA foreign_key_list(activities)"))
    assert any(row[2] == "places" for row in after), "外键必须修回 places"
    assert not any(row[2] == "places_legacy" for row in after)
    # 数据必须保留
    rows = list(connection.execute("SELECT activity_key, title FROM activities"))
    connection.close()
    assert rows == [("P1", "西湖")]


def test_repair_is_noop_when_foreign_key_is_healthy(tmp_path: Path) -> None:
    from app.db.models import Base
    from app.db.session import _repair_broken_place_foreign_key

    db_path = tmp_path / "healthy.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    Base.metadata.create_all(bind=engine)

    _repair_broken_place_foreign_key(engine)
    _repair_broken_place_foreign_key(engine)  # 幂等

    connection = sqlite3.connect(db_path)
    fks = list(connection.execute("PRAGMA foreign_key_list(activities)"))
    connection.close()
    assert any(row[2] == "places" for row in fks)
