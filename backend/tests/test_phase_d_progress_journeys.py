"""Phase D 后端测试：规划阶段实时进度接口与多城市日期冲突/锚点增强。"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import app
from app.services.planner.runtime import get_plan_progress, planning_run, set_phase


@pytest.mark.asyncio
async def test_plan_progress_tracks_phases_and_resets_on_finish() -> None:
    trip_id = "trip-progress-test"
    idle = get_plan_progress(trip_id)
    assert idle["active"] is False
    assert idle["phase"] == "idle"

    async with planning_run(trip_id, Settings(plan_rate_limit_seconds=0)):
        started = get_plan_progress(trip_id)
        assert started["active"] is True
        assert started["phase"] == "starting"

        set_phase("llm_select")
        mid = get_plan_progress(trip_id)
        assert mid["active"] is True
        assert mid["phase"] == "llm_select"
        assert mid["step_index"] == 3
        assert "DeepSeek" in str(mid["label"])

    done = get_plan_progress(trip_id)
    assert done["active"] is False
    assert done["phase"] == "completed"


def test_plan_progress_http_endpoint_and_journey_date_warnings() -> None:
    with TestClient(app) as client:
        created = client.post(
            "/api/trips",
            json={"request": {"destination": "成都", "duration_days": 2, "interests": ["food"]}},
        )
        assert created.status_code == 201
        trip_id = created.json()["summary"]["id"]

        prog = client.get(f"/api/trips/{trip_id}/plan-progress")
        assert prog.status_code == 200
        assert prog.json()["active"] is False

        # 创建存在 3 天空档的多城市行程，验证 date_warnings 与 anchor=None（未规划前绝不编造坐标）
        j_res = client.post(
            "/api/journeys",
            json={
                "title": "川渝双城",
                "stops": [
                    {
                        "destination": "成都",
                        "start_date": "2026-11-01",
                        "duration_days": 2,
                        "interests": ["food"],
                    },
                    {
                        "destination": "重庆",
                        "start_date": "2026-11-06",
                        "duration_days": 2,
                        "interests": ["food"],
                    },
                ],
            },
        )
        assert j_res.status_code == 200, j_res.text
        body = j_res.json()
        assert len(body["date_warnings"]) == 1
        assert "空档" in body["date_warnings"][0]
        assert body["stops"][0]["anchor"] is None
        assert client.delete(f"/api/journeys/{body['id']}").status_code == 200
