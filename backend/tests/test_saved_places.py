"""独立 POI 收藏夹接口回归测试。"""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def test_saved_places_crud_and_idempotency() -> None:
    with TestClient(app) as client:
        payload = {
            "provider": "amap",
            "provider_place_id": "B023B04E4E_TEST",
            "name": "西湖风景名胜区",
            "city": "杭州",
            "address": "龙井路1号",
            "kind": "sightseeing",
            "coordinate_system": "gcj02",
            "lng": 120.148,
            "lat": 30.242,
            "source": "amap",
        }
        first = client.post("/api/saved-places", json=payload)
        assert first.status_code == 201
        created = first.json()
        assert created["name"] == "西湖风景名胜区"

        # 重复收藏保持幂等，不产生第二条记录
        second = client.post("/api/saved-places", json={**payload, "note": "想看日落"})
        assert second.status_code == 201
        assert second.json()["id"] == created["id"]
        assert second.json()["note"] == "想看日落"

        listed = client.get("/api/saved-places", params={"city": "杭州"})
        assert listed.status_code == 200
        assert any(item["id"] == created["id"] for item in listed.json())

        deleted = client.delete(f"/api/saved-places/{created['id']}")
        assert deleted.status_code == 204
        missing = client.delete(f"/api/saved-places/{created['id']}")
        assert missing.status_code == 404
