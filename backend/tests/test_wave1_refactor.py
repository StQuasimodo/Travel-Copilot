"""Wave 1 回归测试：3 个真实 Bug 修复、持久化 map_cache、阶段键对齐与经验名称匹配。"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas.enums import ActivityKind, Confidence, DataSource
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import GeoPoint, Place
from app.services.map.persistent_cache import (
    clear_map_cache,
    get_cached_json,
    make_cache_key,
    map_cache_stats,
    set_cached_json,
)
from app.services.planner.map_tools import RegistryPlannerTools
from app.services.planner.runtime import _PHASE_META
from app.services.travel_notes.base import ExperienceNote
from app.services.travel_notes.imported import imported_payloads


@pytest.mark.asyncio
async def test_registry_planner_tools_search_around_uses_center_param() -> None:
    """回归 Bug 1：RegistryPlannerTools.search_around 必须传 center= 给 MapProviderRegistry。"""
    sample_place = Place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        provider_place_id="R1",
        name="楼外楼",
        kind=ActivityKind.MEAL,
        location=GeoPoint(lng=120.14, lat=30.25),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )

    class FakeRegistry:
        def capabilities(self):
            return type("Cap", (), {"provider": MapProviderId.AMAP, "has": lambda _self, _c: True})()

        async def search_around(self, *, center: GeoPoint, keywords=None, radius_meters=3000, page_size=20):
            assert center.lng == 120.14 and center.lat == 30.25
            assert keywords == "餐厅"
            return [sample_place]

    tools = RegistryPlannerTools(FakeRegistry())  # type: ignore[arg-type]
    results = await tools.search_around(location=GeoPoint(lng=120.14, lat=30.25), keywords="餐厅")
    assert len(results) == 1 and results[0].name == "楼外楼"


def test_all_pipeline_phases_exist_in_runtime_phase_meta() -> None:
    """回归 Bug 2：pipeline.py 与 trips.py 中所有 set_phase(...) 键必须在 _PHASE_META 中有映射。"""
    root = Path(__file__).resolve().parents[1] / "app"
    pattern = re.compile(r"set_phase\(\s*['\"]([a-z_]+)['\"]\s*\)")
    for rel in ("services/planner/pipeline.py", "api/routes/trips.py"):
        text = (root / rel).read_text(encoding="utf-8")
        for phase in pattern.findall(text):
            assert phase in _PHASE_META, f"{rel} 中的阶段 {phase!r} 缺失于 runtime._PHASE_META"


def test_persistent_map_cache_roundtrip_and_clear_api() -> None:
    with TestClient(app) as client:
        clear_map_cache()
        key = make_cache_key("amap", "place_text", ["西湖", "杭州"])
        assert get_cached_json(key) is None
        set_cached_json(key, provider="amap", kind="place_text", payload=[{"name": "西湖"}], ttl_seconds=600)
        assert get_cached_json(key) == [{"name": "西湖"}]

        stats = client.get("/api/settings/map-cache")
        assert stats.status_code == 200
        assert stats.json()["valid"] >= 1

        purged = client.delete("/api/settings/map-cache")
        assert purged.status_code == 200
        assert purged.json()["cleared"] >= 1
        assert map_cache_stats()["total"] == 0


def test_imported_notes_match_long_amap_poi_name() -> None:
    poi = Place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        provider_place_id="P_LFT",
        name="杭州西湖风景名胜区-雷峰塔景区",
        kind=ActivityKind.SIGHTSEEING,
        location=GeoPoint(lng=120.148, lat=30.231),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )
    note = ExperienceNote(
        note_id="n1",
        title="雷峰塔避坑",
        summary="傍晚登塔看日落最值，电梯排队约20分钟。",
        source_label="用户导入",
        fetched_at=datetime.now(timezone.utc),
        place_name="雷峰塔",
        is_sample_data=False,
    )
    payloads = imported_payloads([poi], [note])
    assert len(payloads) == 1
    assert payloads[0]["provider_place_id"] == "P_LFT"
