"""地点来源持久化测试。

背景（这是一个真实发生过的正确性缺陷）：
引入地图 Provider 架构后给 `Place` 加了 `provider` / `coordinate_system` 字段，
但**数据库没有对应列**，读取时字段回退到模型默认值。后果是：
用 `seed_demo.py` 生成的演示数据（本应 provider=none）被读成 `provider=amap`，
界面上就会显示"地点、坐标来自高德地图"——也就是把模拟数据伪装成了真实厂商数据，
直接违反 AGENTS.md §3.5。

这类缺陷不会报错、不会崩溃，只会让数据来源悄悄失真，因此必须有测试锁住：
1. 写库再读库必须完整保留 provider 与 coordinate_system；
2. 演示数据绝不能被读成某家地图厂商；
3. 历史数据（缺列）迁移后必须按 source 正确回填。
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.db.models import Place as PlaceRow
from app.schemas.enums import ActivityKind, Confidence, CostSource, DataSource
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import CostEstimate, GeoPoint, Place
from app.schemas.travel import TravelRequest
from app.schemas.enums import Interest, Pace, WalkingTolerance


def _place(
    *,
    provider: MapProviderId,
    coordinate_system: CoordSystem,
    source: DataSource,
    poi_id: str = "p-1",
    name: str = "测试地点",
) -> Place:
    return Place(
        provider=provider,
        coordinate_system=coordinate_system,
        provider_place_id=poi_id,
        name=name,
        kind=ActivityKind.SIGHTSEEING,
        category="测试分类",
        location=GeoPoint(lng=120.15, lat=30.28),
        address="测试地址",
        city="杭州市",
        ticket=CostEstimate(amount=None, source=CostSource.UNKNOWN),
        source=source,
        confidence=Confidence.UNKNOWN,
        fetched_at=datetime.now(timezone.utc),
    )


@pytest.fixture
def db_session(tmp_path: Path):  # noqa: ANN201
    """每个用例一个独立的 SQLite 文件，避免相互影响。"""
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.db.models import Base

    engine = create_engine(f"sqlite:///{(tmp_path / 'repo.db').as_posix()}", future=True)
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    session = factory()
    try:
        yield session
    finally:
        session.close()


def _make_trip(session) -> object:  # noqa: ANN001
    from app.repositories import trips as trips_repository

    request = TravelRequest(
        destination="杭州",
        start_date=datetime(2026, 5, 1).date(),
        duration_days=2,
        adults=1,
        interests=[Interest.FOOD],
        pace=Pace.MODERATE,
        walking_tolerance=WalkingTolerance.MEDIUM,
        wake_up_time=datetime(2026, 5, 1, 9, 0).time(),
    )
    trip = trips_repository.create_trip(session, request)
    session.flush()
    return trip


@pytest.mark.parametrize(
    ("provider", "coordinate_system", "source"),
    [
        (MapProviderId.AMAP, CoordSystem.GCJ02, DataSource.AMAP),
        (MapProviderId.BAIDU, CoordSystem.BD09, DataSource.BAIDU),
        (MapProviderId.NONE, CoordSystem.GCJ02, DataSource.FIXTURE),
    ],
)
def test_place_provider_survives_database_round_trip(
    db_session, provider: MapProviderId, coordinate_system: CoordSystem, source: DataSource
) -> None:
    """写库再读库必须原样保留来源与坐标系。

    这是最核心的一条：如果实现漏写这两列，读取时会回退到默认值 amap/gcj02，
    于是百度数据和演示数据都会被标成高德。
    """
    from app.repositories import trips as trips_repository

    trip = _make_trip(db_session)
    original = _place(
        provider=provider, coordinate_system=coordinate_system, source=source
    )

    row = trips_repository._upsert_place(db_session, trip.id, original)  # noqa: SLF001
    db_session.flush()
    db_session.expire_all()

    stored = db_session.get(PlaceRow, row.id)
    assert stored is not None
    assert stored.provider == provider.value, "数据库层必须存下 provider"
    assert stored.coordinate_system == coordinate_system.value

    restored = trips_repository._place_from_row(stored)  # noqa: SLF001
    assert restored.provider is provider, f"读取后 provider 变成 {restored.provider}"
    assert restored.coordinate_system is coordinate_system
    assert restored.source is source


def test_demo_data_is_never_reported_as_a_map_vendor(db_session) -> None:
    """演示数据绝不能被读成某家地图厂商 —— 这正是缺陷的实际表现。"""
    from app.repositories import trips as trips_repository

    trip = _make_trip(db_session)
    demo = _place(
        provider=MapProviderId.NONE,
        coordinate_system=CoordSystem.GCJ02,
        source=DataSource.FIXTURE,
        poi_id="demo-1",
        name="演示地点",
    )
    row = trips_repository._upsert_place(db_session, trip.id, demo)  # noqa: SLF001
    db_session.flush()
    db_session.expire_all()

    stored = db_session.get(PlaceRow, row.id)
    restored = trips_repository._place_from_row(stored)  # noqa: SLF001

    assert restored.provider is MapProviderId.NONE
    assert restored.provider is not MapProviderId.AMAP
    assert restored.source is DataSource.FIXTURE


def test_restore_infers_provider_when_column_is_empty(db_session) -> None:
    """历史行的 provider 为空时，按 source 推断，而不是留在默认值上。"""
    from app.repositories import trips as trips_repository

    trip = _make_trip(db_session)
    demo = _place(
        provider=MapProviderId.NONE,
        coordinate_system=CoordSystem.GCJ02,
        source=DataSource.FIXTURE,
        poi_id="legacy-1",
    )
    row = trips_repository._upsert_place(db_session, trip.id, demo)  # noqa: SLF001
    db_session.flush()

    # 模拟"迁移前写入的行"：列存在但值为空
    row.provider = ""
    row.coordinate_system = ""
    db_session.flush()

    restored = trips_repository._place_from_row(row)  # noqa: SLF001
    assert restored.provider is MapProviderId.NONE, "演示数据不得被推断成地图厂商"
    assert restored.coordinate_system is CoordSystem.GCJ02


def test_legacy_rows_are_backfilled_by_migration(tmp_path: Path) -> None:
    """缺 provider 列的旧库：迁移必须加列并按 source 回填。"""
    from sqlalchemy import create_engine

    from app.db.session import _migrate_provider_columns

    db_path = tmp_path / "legacy_provider.db"
    connection = sqlite3.connect(db_path)
    connection.executescript(
        """
        CREATE TABLE places (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            trip_id VARCHAR(32) NOT NULL,
            provider_place_id VARCHAR(128) NOT NULL,
            name VARCHAR(160) NOT NULL,
            source VARCHAR(20) NOT NULL,
            confidence VARCHAR(20) NOT NULL,
            lng FLOAT NOT NULL,
            lat FLOAT NOT NULL,
            fetched_at DATETIME NOT NULL
        );
        INSERT INTO places (trip_id, provider_place_id, name, source, confidence, lng, lat, fetched_at)
        VALUES ('t1', 'demo-1', '演示地点', 'fixture', 'unknown', 120.1, 30.2, '2026-01-01 00:00:00');
        INSERT INTO places (trip_id, provider_place_id, name, source, confidence, lng, lat, fetched_at)
        VALUES ('t1', 'B000A83M61', '高德地点', 'amap', 'verified', 120.2, 30.3, '2026-01-01 00:00:00');
        INSERT INTO places (trip_id, provider_place_id, name, source, confidence, lng, lat, fetched_at)
        VALUES ('t1', 'baidu-uid-1', '百度地点', 'baidu', 'verified', 120.3, 30.4, '2026-01-01 00:00:00');
        """
    )
    connection.commit()
    connection.close()

    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    _migrate_provider_columns(engine)

    connection = sqlite3.connect(db_path)
    rows = dict(
        connection.execute("SELECT name, provider FROM places").fetchall()
    )
    coords = dict(
        connection.execute("SELECT name, coordinate_system FROM places").fetchall()
    )
    connection.close()

    assert rows["演示地点"] == "none", "演示数据必须回填为 none，绝不能是 amap"
    assert rows["高德地点"] == "amap"
    assert rows["百度地点"] == "baidu"
    assert coords["百度地点"] == "bd09", "百度使用 BD-09"
    assert coords["高德地点"] == "gcj02"


def test_migration_is_idempotent(tmp_path: Path) -> None:
    """迁移重复执行必须安全。"""
    from sqlalchemy import create_engine

    from app.db.models import Base
    from app.db.session import _migrate_provider_columns

    db_path = tmp_path / "idempotent.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    Base.metadata.create_all(bind=engine)

    _migrate_provider_columns(engine)
    _migrate_provider_columns(engine)

    connection = sqlite3.connect(db_path)
    columns = [row[1] for row in connection.execute("PRAGMA table_info(places)")]
    connection.close()
    assert columns.count("provider") == 1
    assert columns.count("coordinate_system") == 1


# ─────────────────────────────────────────────────────────────
# 跨服务商的地点身份
# ─────────────────────────────────────────────────────────────


def test_same_place_id_from_different_providers_do_not_collide(db_session) -> None:
    """不同服务商的相同 ID 必须是两个不同地点。

    高德 POI ID 与百度 uid 是两套独立命名空间。若只按 provider_place_id 去重，
    百度返回的同名 ID 会覆盖掉高德的地点，反之亦然 —— 在切换 Provider 后
    这会造成"地点被悄悄替换成另一家的数据"。
    """
    from app.repositories import trips as trips_repository

    trip = _make_trip(db_session)
    shared_id = "SAME-ID-123"

    amap_place = _place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        source=DataSource.AMAP,
        poi_id=shared_id,
        name="高德的地点",
    )
    baidu_place = _place(
        provider=MapProviderId.BAIDU,
        coordinate_system=CoordSystem.BD09,
        source=DataSource.BAIDU,
        poi_id=shared_id,
        name="百度的地点",
    )

    row_amap = trips_repository._upsert_place(db_session, trip.id, amap_place)  # noqa: SLF001
    db_session.flush()
    row_baidu = trips_repository._upsert_place(db_session, trip.id, baidu_place)  # noqa: SLF001
    db_session.flush()

    assert row_amap.id != row_baidu.id, "两家服务商的同 ID 地点必须是两行"
    db_session.expire_all()

    stored = db_session.get(PlaceRow, row_amap.id)
    assert stored is not None
    assert stored.name == "高德的地点", "高德地点不得被百度数据覆盖"
    assert stored.provider == "amap"

    stored_baidu = db_session.get(PlaceRow, row_baidu.id)
    assert stored_baidu is not None
    assert stored_baidu.name == "百度的地点"
    assert stored_baidu.provider == "baidu"


def test_repeated_upsert_of_same_provider_place_updates_in_place(db_session) -> None:
    """同一服务商的同一地点重复写入应更新而不是新增。"""
    from app.repositories import trips as trips_repository

    trip = _make_trip(db_session)
    first = _place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        source=DataSource.AMAP,
        poi_id="AMAP-1",
        name="旧名称",
    )
    row1 = trips_repository._upsert_place(db_session, trip.id, first)  # noqa: SLF001
    db_session.flush()

    updated = _place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        source=DataSource.AMAP,
        poi_id="AMAP-1",
        name="新名称",
    )
    row2 = trips_repository._upsert_place(db_session, trip.id, updated)  # noqa: SLF001
    db_session.flush()

    assert row1.id == row2.id
    assert row2.name == "新名称"
    total = db_session.query(PlaceRow).filter(PlaceRow.trip_id == trip.id).count()
    assert total == 1


def test_legacy_unique_constraint_is_migrated(tmp_path: Path) -> None:
    """旧库的 (行程, POI ID) 唯一约束必须被升级，否则同 ID 跨厂商会插入失败。"""
    from sqlalchemy import create_engine

    from app.db.session import _migrate_place_unique_constraint

    db_path = tmp_path / "legacy_unique.db"
    connection = sqlite3.connect(db_path)
    connection.executescript(
        """
        CREATE TABLE places (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            trip_id VARCHAR(32) NOT NULL,
            provider VARCHAR(20) NOT NULL DEFAULT 'amap',
            coordinate_system VARCHAR(10) NOT NULL DEFAULT 'gcj02',
            provider_place_id VARCHAR(128) NOT NULL,
            name VARCHAR(160) NOT NULL,
            kind VARCHAR(30) NOT NULL DEFAULT 'sightseeing',
            lng FLOAT NOT NULL,
            lat FLOAT NOT NULL,
            ticket_source VARCHAR(20) NOT NULL DEFAULT 'unknown',
            source VARCHAR(20) NOT NULL DEFAULT 'amap',
            confidence VARCHAR(20) NOT NULL DEFAULT 'unknown',
            raw_tags JSON NOT NULL DEFAULT '[]',
            fetched_at DATETIME NOT NULL,
            CONSTRAINT uq_place_trip_poi UNIQUE (trip_id, provider_place_id)
        );
        """
    )
    connection.commit()
    connection.close()

    engine = create_engine(f"sqlite:///{db_path.as_posix()}", future=True)
    _migrate_place_unique_constraint(engine)

    connection = sqlite3.connect(db_path)
    # 迁移后应能插入"同 ID 不同服务商"的两行
    connection.execute(
        "INSERT INTO places (trip_id, provider, provider_place_id, name, lng, lat, fetched_at) "
        "VALUES ('t1','amap','X1','高德地点',120.1,30.2,'2026-01-01')"
    )
    connection.execute(
        "INSERT INTO places (trip_id, provider, provider_place_id, name, lng, lat, fetched_at) "
        "VALUES ('t1','baidu','X1','百度地点',120.3,30.4,'2026-01-01')"
    )
    connection.commit()
    count = connection.execute("SELECT COUNT(*) FROM places").fetchone()[0]
    connection.close()
    assert count == 2, "升级后同 ID 跨服务商必须能共存"
