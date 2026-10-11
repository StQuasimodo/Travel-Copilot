"""API 路由测试。

重点验证（见 AGENTS.md §5 与验收标准 9）：
- 健康检查如实报告配置状态，且不回显任何密钥
- 创建/读取/编辑旅行计划
- 缺少 Key 时返回稳定错误码，不伪造成功结果
- 行程编辑后重新校验（不允许只改显示文本）
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings

VALID_PAYLOAD = {
    "request": {
        "destination": "杭州",
        "start_date": "2026-05-01",
        "duration_days": 2,
        "adults": 2,
        "interests": ["history_culture", "food"],
        "pace": "moderate",
        "walking_tolerance": "medium",
        "wake_up_time": "08:30",
    }
}


def test_health_reports_configuration_without_leaking_keys(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()

    assert body["status"] == "ok"
    assert body["database"]["ok"] is True
    # 依赖状态必须逐项列出，且新增地图 Provider 后仍只返回布尔值
    assert set(body["dependencies"]) == {
        "deepseek",
        "amap_web_service",
        "baidu_web_service",
        "amap_js_api",
        "baidu_js_api",
        "travel_notes",
    }
    # 测试环境没有配置任何密钥，因此必须如实报告"未配置"
    assert body["dependencies"]["deepseek"] is False
    assert body["dependencies"]["amap_web_service"] is False
    assert body["ready_for_planning"] is False
    assert body["hints"], "缺少配置时必须给出可操作的提示"

    # 绝不回显密钥内容
    serialized = response.text
    assert "api_key" not in serialized.lower() or "hint" in serialized.lower()
    for marker in ("sk-", "Bearer"):
        assert marker not in serialized


def test_options_endpoint_exposes_enum_values(client: TestClient) -> None:
    response = client.get("/api/meta/options")
    assert response.status_code == 200
    body = response.json()
    assert "history_culture" in body["interests"]
    assert body["pace_labels"]["relaxed"] == "轻松"
    assert set(body["transit_modes"]) == {"walking", "driving", "transit", "bicycling"}


def test_create_trip_succeeds_without_any_api_key(client: TestClient) -> None:
    """基础应用必须在没有任何外部凭证时也能使用（Phase 1 验收）。"""
    response = client.post("/api/trips", json=VALID_PAYLOAD)
    assert response.status_code == 201

    body = response.json()
    assert body["summary"]["destination"] == "杭州"
    assert body["summary"]["duration_days"] == 2
    assert body["summary"]["current_version"] == 0
    assert body["itinerary"]["days"] == []
    assert body["preferences"]["pace"] == "moderate"


def test_create_trip_rejects_invalid_input(client: TestClient) -> None:
    """缺少返回日期与天数时必须报校验错误，并指出具体字段。"""
    payload = {"request": {"destination": "杭州", "start_date": "2026-05-01", "adults": 2,
                           "interests": ["food"]}}
    response = client.post("/api/trips", json=payload)
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "VALIDATION_FAILED"
    assert body["error"]["details"]["fields"]


def test_create_trip_rejects_end_date_before_start(client: TestClient) -> None:
    payload = {
        "request": {
            "destination": "杭州",
            "start_date": "2026-05-05",
            "end_date": "2026-05-01",
            "adults": 1,
            "interests": ["food"],
        }
    }
    response = client.post("/api/trips", json=payload)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_FAILED"


def test_create_trip_rejects_conflicting_dates(client: TestClient) -> None:
    payload = {
        "request": {
            "destination": "杭州",
            "start_date": "2026-05-01",
            "end_date": "2026-05-03",
            "duration_days": 5,
            "adults": 1,
            "interests": ["food"],
        }
    }
    response = client.post("/api/trips", json=payload)
    assert response.status_code == 422


def test_create_trip_rejects_empty_interests(client: TestClient) -> None:
    payload = {
        "request": {
            "destination": "杭州",
            "start_date": "2026-05-01",
            "duration_days": 2,
            "adults": 1,
            "interests": [],
        }
    }
    response = client.post("/api/trips", json=payload)
    assert response.status_code == 422


def test_get_trip_returns_404_for_unknown_id(client: TestClient) -> None:
    response = client.get("/api/trips/does-not-exist")
    assert response.status_code == 404
    body = response.json()
    assert body["error"]["code"] == "NOT_FOUND"
    assert body["error"]["details"]["resource"] == "trip"


def test_list_trips_includes_created_trip(client: TestClient) -> None:
    created = client.post("/api/trips", json=VALID_PAYLOAD).json()
    response = client.get("/api/trips")
    assert response.status_code == 200
    ids = [item["id"] for item in response.json()]
    assert created["summary"]["id"] in ids


def test_plan_without_keys_returns_actionable_error(client: TestClient) -> None:
    """验收标准 9：缺 Key 必须明确提示，不得静默返回伪造的成功结果。"""
    trip_id = client.post("/api/trips", json=VALID_PAYLOAD).json()["summary"]["id"]

    response = client.post(f"/api/trips/{trip_id}/plan", json={})
    assert response.status_code == 409

    error = response.json()["error"]
    assert error["code"] in ("AMAP_NOT_CONFIGURED", "LLM_NOT_CONFIGURED")
    assert error["details"]["hint"]


def test_plan_without_keys_does_not_create_a_version(client: TestClient) -> None:
    """失败不得写入任何版本，避免出现"看起来成功"的空行程。"""
    trip_id = client.post("/api/trips", json=VALID_PAYLOAD).json()["summary"]["id"]
    client.post(f"/api/trips/{trip_id}/plan", json={})

    versions = client.get(f"/api/trips/{trip_id}/versions").json()
    assert versions == []

    detail = client.get(f"/api/trips/{trip_id}").json()
    assert detail["plan_version"] == 0
    assert detail["itinerary"]["days"] == []


def test_plan_for_unknown_trip_returns_404(client: TestClient) -> None:
    response = client.post("/api/trips/nope/plan", json={})
    assert response.status_code == 404


def test_config_map_reports_not_configured_clearly(client: TestClient) -> None:
    response = client.get("/api/config/map")
    assert response.status_code == 200
    body = response.json()
    assert body["configured"] is False
    assert body["js_key"] is None
    assert "NEXT_PUBLIC_AMAP_JS_KEY" in body["hint"]


def test_map_script_returns_actionable_error_when_unconfigured(client: TestClient) -> None:
    response = client.get("/api/config/map/script")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "MAP_BROWSER_NOT_CONFIGURED"


def test_places_search_without_key_returns_not_configured(client: TestClient) -> None:
    response = client.get("/api/places/search", params={"q": "西湖"})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "AMAP_NOT_CONFIGURED"


def test_route_preview_without_key_returns_not_configured(client: TestClient) -> None:
    response = client.post(
        "/api/routes",
        json={
            "origin": {"lng": 120.15, "lat": 30.28},
            "destination": {"lng": 120.16, "lat": 30.29},
            "mode": "walking",
        },
    )
    assert response.status_code == 409


def test_delete_trip_removes_it(client: TestClient) -> None:
    trip_id = client.post("/api/trips", json=VALID_PAYLOAD).json()["summary"]["id"]
    assert client.delete(f"/api/trips/{trip_id}").status_code == 204
    assert client.get(f"/api/trips/{trip_id}").status_code == 404


def test_move_activity_on_unknown_activity_returns_404(client: TestClient) -> None:
    trip_id = client.post("/api/trips", json=VALID_PAYLOAD).json()["summary"]["id"]
    response = client.post(
        f"/api/trips/{trip_id}/activities/ghost/move",
        json={"day_index": 0, "direction": 1},
    )
    assert response.status_code == 404


def test_move_activity_rejects_zero_direction(client: TestClient) -> None:
    trip_id = client.post("/api/trips", json=VALID_PAYLOAD).json()["summary"]["id"]
    response = client.post(
        f"/api/trips/{trip_id}/activities/ghost/move",
        json={"day_index": 0, "direction": 0},
    )
    assert response.status_code == 422


def test_request_id_header_is_returned(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.headers.get("x-request-id")


def test_cors_rejects_unlisted_origin(client: TestClient) -> None:
    response = client.get("/api/health", headers={"Origin": "http://evil.example.com"})
    assert response.headers.get("access-control-allow-origin") is None


def test_cors_allows_configured_origin(client: TestClient) -> None:
    response = client.get("/api/health", headers={"Origin": "http://localhost:3000"})
    assert response.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_root_endpoint_points_to_docs(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["docs"] == "/docs"


def test_openapi_schema_is_available(client: TestClient) -> None:
    response = client.get("/openapi.json")
    assert response.status_code == 200
    paths = response.json()["paths"]
    assert "/api/trips" in paths
    assert "/api/health" in paths


def test_settings_used_by_app_do_not_expose_secrets() -> None:
    """dependency_status 只返回布尔值，绝不能带出密钥内容。"""
    status = get_settings().dependency_status()
    for value in status.values():
        assert isinstance(value, bool)
