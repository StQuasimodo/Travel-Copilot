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
