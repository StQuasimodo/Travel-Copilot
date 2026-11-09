"""新增功能边界集成测试；隔离数据库与厂商mock，不调用付费接口。"""

import base64
import copy
import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import get_planner_map_tools
from app.core.config import get_settings, Settings
from app.db.models import PlannerJob
from app.db.session import get_session_factory
from app.repositories import workspace, agent
from app.services import travel_data
from app.services.backup_validation import checksum
from app.schemas.backup import BackupArchive
from tests.conftest import make_place
from tests.test_scoped_schedule import scheduled_trip
from tests.test_replan_requirements import planned


def read(client, identity):
    response = client.get(f"/api/trips/{identity}/workspace")
    assert response.status_code == 200, response.text
    return response.json()


def save(client, identity, section, value, current=None, **extra):
    return client.post(
        f"/api/trips/{identity}/workspace",
        json={
            "state_token": (current or read(client, identity))["state_token"],
            "section": section,
            "value": value,
            **extra,
        },
    )


def test_workspace_tokens_fx_inverse_and_independent_ics(client, scheduled_trip):
    identity = scheduled_trip
    original = client.get(f"/api/trips/{identity}").json()
    initial = read(client, identity)
    saved = save(
        client,
        identity,
        "rates",
        {
            "base": "USD",
            "quote": "CNY",
            "rate": 7.2,
            "as_of": "2026-10-29",
            "source_label": "手工汇率",
        },
        initial,
    )
    assert saved.status_code == 200, saved.text
    assert (
        save(
            client,
            identity,
            "rates",
            {
                "base": "EUR",
                "quote": "CNY",
                "rate": 8.0,
                "as_of": "2026-10-29",
                "source_label": "旧窗口",
            },
            initial,
        ).status_code
        == 409
    )
    response = client.post(
        f"/api/trips/{identity}/workspace/convert",
        json={"amount": 72.0, "base": "CNY", "quote": "USD"},
    )
    assert (
        response.status_code == 200
        and response.json()["amount"] == 10
        and response.json()["inverse"]
    )
    assert (
        client.post(
            f"/api/trips/{identity}/workspace/convert",
            json={"amount": 1.0, "base": "GBP", "quote": "JPY"},
        ).status_code
        == 422
    )
    reminder = {
        "title": "测试,提醒;换行\n私有",
        "starts_at": "2026-11-01T09:30",
        "timezone": "Asia/Shanghai",
        "lead_minutes": 30,
        "note": "说明\n第二行",
    }
    response = save(client, identity, "reminders", reminder)
    assert response.status_code == 200, response.text
    entry = response.json()["sections"]["reminders"][0]
    assert entry["due_at_utc"].startswith("2026-11-01T01:00")
    ics = client.get(f"/api/trips/{identity}/workspace/calendar.ics").text
    assert (
        "DTSTART:20261101T013000Z" in ics
        and "TRIGGER:-PT30M" in ics
        and r"测试\,提醒\;换行\n私有" in ics
    )
    assert all(len(line.encode()) <= 75 for line in ics.split("\r\n"))
    assert client.get(f"/api/trips/{identity}").json() == original


@pytest.mark.parametrize(
    "section,value",
    [
        (
            "reminders",
            {"title": "DST", "starts_at": "2026-11-01T01:30", "timezone": "America/New_York"},
        ),
        (
            "rates",
            {
                "base": "USD",
                "quote": "CNY",
                "rate": 0,
                "as_of": "2026-10-29",
                "source_label": "错误",
            },
        ),
        (
            "facts",
            {
                "provider": "amap",
                "provider_place_id": "A",
                "indoor": True,
                "source_label": "手工",
                "verified": True,
            },
        ),
        (
            "quotes",
            {
                "title": "票",
                "category": "activities",
                "amount": 1.001,
                "currency": "CNY",
                "quantity": 1.0,
                "unit": "person",
                "valid_from": "2026-11-03",
                "valid_until": "2026-11-01",
                "source_label": "错误",
            },
        ),
    ],
)
def test_workspace_rejects_invalid_inputs(client, scheduled_trip, section, value):
    before = read(client, scheduled_trip)
    assert save(client, scheduled_trip, section, value).status_code == 422
    assert read(client, scheduled_trip) == before


def test_conversation_multiturn_tools_stale_and_revision(client, scheduled_trip):
    base = f"/api/trips/{scheduled_trip}/agent"
    response = client.post(base + "/conversations")
    assert response.status_code == 200, response.text
    conversation = response.json()
    identity = conversation["id"]
    first_revision = conversation["revision"]
    assert conversation["next_question"] is not None
    question = conversation["next_question"]
    response = client.post(
        base + f"/conversations/{identity}/turn",
        json={"revision": first_revision, "question_key": question["key"], "option_key": "keep"},
    )
    assert response.status_code == 200, response.text
    conversation = response.json()
    assert (
        conversation["revision"] == first_revision + 1
        and question["key"] in conversation["answers"]
    )
    assert (
        client.post(
            base + f"/conversations/{identity}/turn",
            json={"revision": first_revision, "tool": "inspect_request"},
        ).status_code
        == 409
    )
    response = client.post(
        base + f"/conversations/{identity}/turn",
        json={"revision": conversation["revision"], "tool": "inspect_budget"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["messages"][-1]["output"]["currency"] == "CNY"
    assert (
        client.post(
            base + f"/conversations/{identity}/turn",
            json={"revision": response.json()["revision"], "tool": "execute_shell"},
        ).status_code
        == 422
    )


def test_durable_job_atomic_success_idempotent_and_old_baseline(client, planned):
    identity, _ = planned
    base = f"/api/trips/{identity}"
    response = client.post(base + "/runs", json={})
    assert response.status_code == 200, response.text
    job = response.json()
    response = client.post(base + f"/runs/{job['id']}/execute")
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "completed" and response.json()["result_version"] == 2
    assert client.post(base + f"/runs/{job['id']}/execute").json()["result_version"] == 2
    assert (
        client.post(base + f"/runs/{job['id']}/action", json={"action": "cancel"}).status_code
        == 409
    )
    assert client.get(base).json()["plan_version"] == 2


def test_durable_job_failure_cancel_and_expired_lease(client, scheduled_trip):
    base = f"/api/trips/{scheduled_trip}"
    job = client.post(base + "/runs", json={}).json()
    response = client.post(base + f"/runs/{job['id']}/execute")
    assert response.status_code == 409, response.text
    view = client.get(base + "/agent").json()["jobs"][0]
    assert (
        view["state"] == "failed"
        and view["attempts"] == 1
        and view["error_code"] == "MAP_PROVIDER_NOT_CONFIGURED"
    )
    assert (
        client.post(base + f"/runs/{job['id']}/action", json={"action": "retry"}).json()["state"]
        == "queued"
    )
    with get_session_factory()() as session:
        assert agent.claim(
            session, job["id"], "expired", datetime.now(timezone.utc) - timedelta(seconds=1)
        )
        session.commit()
    assert client.get(base + "/agent").json()["jobs"][0]["state"] == "interrupted"
    assert (
        client.post(base + f"/runs/{job['id']}/action", json={"action": "cancel"}).json()["state"]
        == "cancelled"
    )
    assert client.post(base + f"/runs/{job['id']}/execute").status_code == 409
    assert client.get(base).json()["plan_version"] == 1


def test_share_projection_expiry_revocation_no_internal_fields(client, scheduled_trip):
    base = f"/api/trips/{scheduled_trip}"
    response = client.post(
        base + "/shares", json={"day_indices": [1], "include_places": True, "expires_in_days": 1}
    )
    assert response.status_code == 200, response.text
    created = response.json()
    token = created["path"].split("/")[-1]
    public = client.get("/api/shares/public/" + token)
    assert public.status_code == 200, public.text
    view = public.json()
    raw = public.text
    assert len(view["days"]) == 1 and view["days"][0]["day_index"] == 1
    assert "景点C" in raw and "景点A" not in raw
    for name in [
        "state_token",
        "provider_place_id",
        "activity_key",
        "total_budget",
        "request",
        "reflection",
    ]:
        assert name not in raw
    assert scheduled_trip not in raw and view["readonly"]
    assert client.delete(base + "/shares/" + created["id"]).status_code == 200
    assert client.get("/api/shares/public/" + token).status_code == 404


def patch(client, identity, operations):
    source = client.get(f"/api/trips/{identity}/offline").json()
    return {
        "format": "travel-copilot-offline-patch",
        "schema_version": 1,
        "trip_id": identity,
        "key": source["key"],
        "baseline": source["baseline"],
        "operations": operations,
    }


def apply_patch(client, identity, value):
    preview = client.post(f"/api/trips/{identity}/offline/preview", json=value)
    assert preview.status_code == 200, preview.text
    return client.post(
        f"/api/trips/{identity}/offline/apply",
        json=value,
        headers={"X-Offline-Preview": preview.json()["preview_token"]},
    )


def test_offline_atomic_apply_idempotency_conflicts_and_failure_rollback(client, scheduled_trip):
    identity = scheduled_trip
    base = f"/api/trips/{identity}"
    value = patch(
        client,
        identity,
        [
            {"kind": "completion", "day_index": 0, "activity_key": "A", "completed": True},
            {"kind": "reflection", "reflection": "离线复盘"},
        ],
    )
    assert apply_patch(client, identity, value).json()["applied"]
    assert apply_patch(client, identity, value).json()["reused"]
    assert client.get(base + "/recap").json()["reflection"] == "离线复盘"
    assert client.get(base + "/execution").json()["items"][0]["completed"]
    assert client.get(base).json()["plan_version"] == 1
    conflict = patch(client, identity, [{"kind": "reflection", "reflection": "过时"}])
    save(
        client,
        identity,
        "reminders",
        {"title": "新在线提醒", "starts_at": "2026-11-01T10:00", "timezone": "Asia/Shanghai"},
    )
    assert not client.post(base + "/offline/preview", json=conflict).json()["can_apply"]
    assert apply_patch(client, identity, conflict).status_code == 409
    failed = patch(
        client,
        identity,
        [
            {"kind": "reflection", "reflection": "应回滚"},
            {"kind": "completion", "day_index": 0, "activity_key": "missing", "completed": True},
        ],
    )
    assert apply_patch(client, identity, failed).status_code == 422
    assert client.get(base + "/recap").json()["reflection"] == "离线复盘"


def test_replacement_real_candidate_guards_and_local_rebuild(client, scheduled_trip):
    identity = scheduled_trip
    base = f"/api/trips/{identity}"
    tools = type(
        "Tools",
        (),
        {
            "configured": True,
            "search_places": AsyncMock(return_value=[make_place(poi_id="NEW", name="新真实候选")]),
        },
    )()
    client.app.dependency_overrides[get_planner_map_tools] = lambda: tools
    try:
        before = client.get(base).json()
        token = client.get(base + "/schedule").json()["state_token"]
        payload = {
            "query": "新地点",
            "day_index": 0,
            "activity_key": "B",
            "indoor_only": True,
            "state_token": token,
        }
        response = client.post(base + "/replacement/search", json=payload)
        assert response.status_code == 200, response.text
        assert response.json()["candidates"] == []
        save(
            client,
            identity,
            "facts",
            {
                "provider": "amap",
                "provider_place_id": "NEW",
                "indoor": True,
                "valid_on": "2026-11-01",
                "source_label": "手工",
            },
        )
        assert client.post(base + "/replacement/search", json=payload).json()["candidates"] == []
        payload["indoor_only"] = False
        response = client.post(base + "/replacement/search", json=payload)
        assert response.status_code == 200, response.text
        candidate = response.json()["candidates"][0]
        response = client.post(base + "/replacement/commit", json={"candidate_id": candidate["id"]})
        assert response.status_code == 200, response.text
        after = response.json()
        assert after["plan_version"] == 2
        assert after["itinerary"]["days"][1:] == before["itinerary"]["days"][1:]
        assert any(
            item["title"] == "新真实候选" for item in after["itinerary"]["days"][0]["activities"]
        )
        assert (
            client.post(
                base + "/replacement/commit", json={"candidate_id": candidate["id"]}
            ).status_code
            == 409
        )
    finally:
        client.app.dependency_overrides.pop(get_planner_map_tools, None)


def test_new_backup_extensions_v1_compatibility_and_static_history(client, scheduled_trip):
    identity = scheduled_trip
    save(
        client,
        identity,
        "reminders",
        {"title": "备份提醒", "starts_at": "2026-11-01T10:00", "timezone": "Asia/Shanghai"},
    )
    archive = client.get(f"/api/trips/{identity}/backup").json()
    assert (
        archive["schema_version"] == 2 and archive["data"]["extensions"]["workspace"]["reminders"]
    )
    headers = {"X-Import-Key": uuid4().hex, "X-Backup-Preview": archive["checksum"]}
    response = client.post("/api/trips/backups/import", json=archive, headers=headers)
    assert response.status_code == 200, response.text
    imported = read(client, response.json()["trip_id"])
    assert (
        imported["sections"]["reminders"][0]["title"] == "备份提醒"
        and imported["sections"]["reminders"][0]["source"] == "backup"
    )
    old = copy.deepcopy(archive)
    old["schema_version"] = 1
    old["data"].pop("extensions")
    model = BackupArchive.model_validate(old)
    model.checksum = checksum(model)
    old = model.model_dump(mode="json")
    old["data"].pop("extensions")
    assert client.post("/api/trips/backups/preview", json=old).status_code == 200


def test_file_extraction_never_saves_and_rejects_mismatch(client):
    response = client.post(
        "/api/imports/extract",
        json={
            "file_name": "notes.txt",
            "content_base64": base64.b64encode("测试原文\n第二行".encode()).decode(),
        },
    )
    assert response.status_code == 200 and response.json()["content"] == "测试原文\n第二行"
    for payload in [
        {"file_name": "../notes.txt", "content_base64": "YWJj"},
        {"file_name": "fake.pdf", "content_base64": "YWJj"},
        {"url": "http://127.0.0.1/private"},
        {"url": "https://example.com/not-allowed"},
    ]:
        assert client.post("/api/imports/extract", json=payload).status_code == 422


@pytest.mark.asyncio
async def test_weather_and_authorized_observations_typed_bounded_and_fresh():
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "daily": {
                        "time": ["2026-11-01"],
                        "weather_code": [61],
                        "temperature_2m_max": [25],
                        "temperature_2m_min": [18],
                        "precipitation_probability_max": [70],
                    }
                },
            )
        ),
        timeout=10,
    ) as client:
        result = await travel_data.weather(
            travel_data.WeatherInput(
                latitude=30.0, longitude=120.0, location_label="杭州坐标", timezone="Asia/Shanghai"
            ),
            client,
        )
        assert result["confidence"] == "forecast" and result["daily"]["weather_code"] == [61]
    now = datetime.now(timezone.utc)
    entry = {
        "kind": "fact",
        "observed_at": now.isoformat(),
        "expires_at": (now + timedelta(hours=1)).isoformat(),
        "source_label": "授权源",
        "value": {
            "provider": "amap",
            "provider_place_id": "P",
            "indoor": True,
            "valid_on": "2026-11-01",
            "source_label": "官方说明",
        },
    }
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json={"observations": [entry]})
        )
    ) as client:
        rows = await travel_data.observations(
            Settings(travel_data_base_url="https://operator.example"), "杭州", client
        )
        assert travel_data.fresh_fact({"observations": rows}, "amap", "P", "2026-11-01")["indoor"]
        assert travel_data.fresh_fact({"observations": rows}, "amap", "P", None) is None
        entry["expires_at"] = (now - timedelta(seconds=1)).isoformat()
        with pytest.raises(Exception):
            await travel_data.observations(
                Settings(travel_data_base_url="https://operator.example"), "杭州", client
            )


@pytest.fixture
def accounts_enabled(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "accounts_enabled", True)
    monkeypatch.setattr(settings, "accounts_bootstrap_token", "bootstrap-test-only")
    from app.services.accounts import _attempts

    _attempts.clear()


def register(client):
    name = "user_" + uuid4().hex[:12]
    response = client.post(
        "/api/accounts/register",
        json={
            "username": name,
            "password": "test-password-only-123",
            "bootstrap_token": "bootstrap-test-only",
        },
    )
    assert response.status_code == 200, response.text
    return name


def test_accounts_isolation_roles_csrf_logout_and_owned_imports(client, accounts_enabled):
    assert client.get("/api/trips").status_code == 401
    owner = register(client)
    payload = {"request": {"destination": "杭州", "duration_days": 2, "interests": ["food"]}}
    response = client.post("/api/trips", json=payload)
    assert response.status_code == 201, response.text
    identity = response.json()["summary"]["id"]
    owner_cookie = client.cookies.get("travel_session")
    note = {"city": "杭州", "place_name": "西湖", "title": "私有", "content": "只有所有者能读"}
    imported = client.post("/api/experiences", json=note).json()["record"]["id"]
    assert (
        client.post(
            "/api/trips", json=payload, headers={"Origin": "https://evil.example"}
        ).status_code
        == 403
    )
    other = register(client)
    assert client.get(f"/api/trips/{identity}").status_code == 404
    assert client.get(f"/api/experiences/{imported}").status_code == 404
    assert client.get("/api/experiences").json()["total"] == 0
    own = client.post("/api/experiences", json=note).json()["record"]["id"]
    assert own != imported
    other_cookie = client.cookies.get("travel_session")
    client.cookies.set("travel_session", owner_cookie)
    assert (
        client.post(
            f"/api/trips/{identity}/members", json={"username": other, "role": "viewer"}
        ).status_code
        == 200
    )
    client.cookies.set("travel_session", other_cookie)
    assert client.get(f"/api/trips/{identity}").status_code == 200
    assert client.get(f"/api/trips/{identity}/members").json()["current_role"] == "viewer"
    assert client.post(f"/api/trips/{identity}/runs", json={}).status_code == 403
    assert (
        client.post(
            f"/api/trips/{identity}/members", json={"username": owner, "role": None}
        ).status_code
        == 403
    )
    assert client.post("/api/accounts/logout").status_code == 200
    assert client.get("/api/trips").status_code == 401


def test_journeys_and_workspace_archive_newcopies_atomic_idempotent(client, accounts_enabled):
    register(client)
    stops = [
        {"destination": name, "duration_days": 2, "interests": ["food"], "start_date": day}
        for name, day in [("杭州", "2026-11-01"), ("苏州", "2026-11-03")]
    ]
    response = client.post("/api/journeys", json={"title": "江南之旅", "stops": stops})
    assert response.status_code == 200, response.text
    journey = response.json()
    assert len(journey["stops"]) == 2
    transfer = {
        "from_index": 0,
        "title": "自报火车",
        "starts_at": "2026-11-03T09:00",
        "ends_at": "2026-11-03T10:00",
        "timezone": "Asia/Shanghai",
        "note": "接驳未核实",
        "revision": journey["revision"],
    }
    response = client.put(f"/api/journeys/{journey['id']}/transfer", json=transfer)
    assert response.status_code == 200, response.text
    assert client.put(f"/api/journeys/{journey['id']}/transfer", json=transfer).status_code == 409
    note = {"city": "杭州", "place_name": "西湖", "title": "资料备份", "content": "工作区资料"}
    client.post("/api/experiences", json=note).raise_for_status()
    response = client.get("/api/workspace-backups")
    assert response.status_code == 200, response.text
    archive = response.json()
    assert len(archive["trips"]) == 2 and len(archive["experiences"]) == 1
    preview = client.post("/api/workspace-backups/preview", json=archive)
    assert preview.status_code == 200, preview.text
    headers = {"X-Import-Key": uuid4().hex, "X-Backup-Preview": archive["checksum"]}
    response = client.post("/api/workspace-backups/import", json=archive, headers=headers)
    assert response.status_code == 200, response.text
    result = response.json()
    assert (
        len(result["trip_ids"]) == 2
        and result["experience_count"] == 0
        and result["journey_count"] == 1
    )
    assert not set(result["trip_ids"]).intersection(stop["id"] for stop in journey["stops"])
    repeated = client.post("/api/workspace-backups/import", json=archive, headers=headers)
    assert repeated.status_code == 200, repeated.text
    assert repeated.json()["reused"]
    assert len(client.get("/api/journeys").json()) == 2


def test_agent_model_tool_loop_only_proposes_and_is_bounded(client, scheduled_trip):
    from app.api.dependencies import get_llm_service
    from app.schemas.agent import AgentDecision

    tools = type(
        "Model",
        (),
        {
            "decide_agent_tool": AsyncMock(
                side_effect=[
                    AgentDecision(action="inspect_request", summary="读取需求"),
                    AgentDecision(
                        action="propose", summary="放慢节奏", overrides={"pace": "relaxed"}
                    ),
                ]
            )
        },
    )()
    client.app.dependency_overrides[get_llm_service] = lambda: tools
    base = f"/api/trips/{scheduled_trip}"
    before = client.get(base).json()
    conversation = client.post(base + "/agent/conversations").json()
    try:
        response = client.post(
            base + f"/agent/conversations/{conversation['id']}/assist",
            json={"revision": conversation["revision"], "message": "希望更轻松"},
        )
        assert response.status_code == 200, response.text
        assert (
            response.json()["draft"] == {"pace": "relaxed"}
            and tools.decide_agent_tool.await_count == 2
        )
        assert client.get(base).json() == before
        tools.decide_agent_tool = AsyncMock(
            return_value=AgentDecision(action="inspect_issues", summary="只读取")
        )
        response = client.post(
            base + f"/agent/conversations/{conversation['id']}/assist",
            json={"revision": response.json()["revision"], "message": "再看一下"},
        )
        assert response.status_code == 422 and tools.decide_agent_tool.await_count == 3
        assert client.get(base).json() == before
    finally:
        client.app.dependency_overrides.pop(get_llm_service, None)


def test_quote_alternatives_need_whole_category_and_write_guarded_budget(client, scheduled_trip):
    identity = scheduled_trip
    base = f"/api/trips/{identity}"
    partial = {
        "category": "meals",
        "title": "单顿餐",
        "amount": 25.0,
        "currency": "CNY",
        "quantity": 1.0,
        "unit": "item",
        "valid_from": "2026-11-01",
        "valid_until": "2026-11-03",
        "source_label": "用户资料",
    }
    save(client, identity, "quotes", partial).raise_for_status()
    report = client.get(base + "/workspace/alternatives").json()
    assert (
        all(plan["known_subtotal"] == 0 for plan in report["plans"])
        and len(report["partial_quotes"]) == 1
    )
    whole = {
        **partial,
        "title": "覆盖整趟餐饮",
        "amount": 123.45,
        "quantity": 2.33,
        "coverage": "whole_category",
    }
    save(client, identity, "quotes", whole).raise_for_status()
    alternatives = client.get(base + "/workspace/alternatives").json()
    assert alternatives["plans"][0]["known_subtotal"] == 287.64
    desk = read(client, identity)
    budget = client.get(base + "/budget").json()
    payload = {
        "state_token": desk["state_token"],
        "budget_state_token": budget["state_token"],
        "alternative_token": alternatives["alternative_token"],
        "plan_index": 0,
    }
    response = client.post(base + "/workspace/alternative", json=payload)
    assert response.status_code == 200, response.text
    assert response.json()["saved_amounts"]["meals"] == 287.64
    assert response.json()["categories"][1]["evidence"]["verification"] == "user_reported"
    assert client.post(base + "/workspace/alternative", json=payload).status_code == 409
    assert client.get(base + "/recap").json()["entries"] == []


def test_authorized_rates_expiry_and_closures_use_exact_dates():
    from app.services.workspace import convert
    from app.schemas.workspace import ConvertInput
    from app.schemas.travel import TravelRequest

    now = datetime.now(timezone.utc)
    rate = {
        "kind": "rate",
        "source": "authorized_provider",
        "observed_at": now.isoformat(),
        "expires_at": (now + timedelta(hours=1)).isoformat(),
        "value": {
            "base": "USD",
            "quote": "CNY",
            "rate": 7.5,
            "as_of": now.date().isoformat(),
            "source_label": "授权汇率",
        },
    }
    sections = {"observations": [rate]}
    result = convert(sections, ConvertInput(amount=10.0, base="USD", quote="CNY"))
    assert result["amount"] == 75 and result["source"] == "authorized_provider"
    rate["expires_at"] = (now - timedelta(seconds=1)).isoformat()
    with pytest.raises(Exception):
        convert(sections, ConvertInput(amount=10.0, base="USD", quote="CNY"))
    fact = {
        **rate,
        "kind": "fact",
        "expires_at": (now + timedelta(hours=1)).isoformat(),
        "value": {
            "provider": "amap",
            "provider_place_id": "CLOSED",
            "closed": True,
            "valid_on": "2026-11-02",
        },
    }
    request = TravelRequest(
        destination="杭州", start_date="2026-11-01", duration_days=3, interests=["food"]
    )
    assert travel_data.closed_ids({"observations": [fact]}, "amap", request) == {"CLOSED"}
    assert not travel_data.closed_ids({"observations": [fact]}, "baidu", request)
    fact["value"]["valid_on"] = "2026-12-01"
    assert not travel_data.closed_ids({"observations": [fact]}, "amap", request)


def test_cancelled_job_cannot_commit_plan_in_same_transaction(client, planned, monkeypatch):
    from app.api.routes import trips as trip_routes

    identity, _ = planned
    base = f"/api/trips/{identity}"
    job = client.post(base + "/runs", json={}).json()
    original = trip_routes.plan_trip

    async def cancel_before_return(**kwargs):
        result = await original(**kwargs)
        with get_session_factory()() as session:
            assert agent.change_state(session, job["id"], "cancel")
            session.commit()
        return result

    monkeypatch.setattr(trip_routes, "plan_trip", cancel_before_return)
    response = client.post(base + f"/runs/{job['id']}/execute")
    assert response.status_code == 409, response.text
    assert client.get(base).json()["plan_version"] == 1
    assert client.get(base + "/agent").json()["jobs"][0]["state"] == "cancelled"


def test_authorized_closure_actually_excludes_candidate_from_full_plan(client, planned):
    from tests.test_pipeline import StubAmap, _catalog

    identity, _ = planned
    tools = StubAmap(places=_catalog())
    tools.provider_id = "amap"
    client.app.dependency_overrides[get_planner_map_tools] = lambda: tools
    now = datetime.now(timezone.utc)
    # 该夹具原先没有日期，先明确设置，再让授权资料准确匹配。
    client.post(
        f"/api/trips/{identity}/dates", json={"start_date": "2026-11-01"}
    ).raise_for_status()
    observation = {
        "kind": "fact",
        "source": "authorized_provider",
        "observed_at": now.isoformat(),
        "expires_at": (now + timedelta(hours=1)).isoformat(),
        "source_label": "测试授权资料",
        "value": {
            "provider": "amap",
            "provider_place_id": "P1",
            "closed": True,
            "indoor": None,
            "valid_on": "2026-11-01",
            "source_label": "测试来源",
            "source_url": None,
            "note": "",
        },
    }
    with get_session_factory()() as session:
        workspace.save(session, identity, {"observations": [observation]})
        session.commit()
    response = client.post(f"/api/trips/{identity}/plan", json={})
    assert response.status_code == 200, response.text
    activities = [
        activity
        for day in response.json()["detail"]["itinerary"]["days"]
        for activity in day["activities"]
    ]
    assert not any(
        item["place"] and item["place"]["provider_place_id"] == "P1" for item in activities
    )
    assert any(
        item["feature"] == "authorized_closures" for item in response.json()["detail"]["degraded"]
    )


def test_quote_expiration_changes_comparison_token_before_budget_write(
    client, scheduled_trip, monkeypatch
):
    now = datetime.now(timezone.utc)
    identity = scheduled_trip
    base = f"/api/trips/{identity}"
    quote = {
        "category": "meals",
        "title": "短期整类报价",
        "amount": 200.0,
        "currency": "CNY",
        "quantity": 1.0,
        "unit": "item",
        "coverage": "whole_category",
        "valid_from": "2026-11-01",
        "valid_until": "2026-11-03",
        "source_label": "授权报价",
        "source_url": None,
        "provider": "",
        "provider_place_id": "",
    }
    observation = {
        "kind": "quote",
        "source": "authorized_provider",
        "observed_at": now.isoformat(),
        "expires_at": (now + timedelta(seconds=1)).isoformat(),
        "source_label": "测试来源",
        "value": quote,
    }
    with get_session_factory()() as session:
        workspace.save(session, identity, {"observations": [observation]})
        session.commit()
    desk = read(client, identity)
    options = client.get(base + "/workspace/alternatives").json()
    budget = client.get(base + "/budget").json()

    class Later(datetime):
        @classmethod
        def now(cls, tz=None):
            return now + timedelta(seconds=10)

    monkeypatch.setattr(travel_data, "datetime", Later)
    response = client.post(
        base + "/workspace/alternative",
        json={
            "state_token": desk["state_token"],
            "budget_state_token": budget["state_token"],
            "alternative_token": options["alternative_token"],
            "plan_index": 0,
        },
    )
    assert response.status_code == 409, response.text
    assert client.get(base + "/budget").json()["state_token"] == budget["state_token"]


@pytest.mark.parametrize("mutation", ["duplicate_id", "date_timestamp", "source_flag"])
def test_backup_extension_rejects_ambiguous_or_noncanonical_records(
    client, scheduled_trip, mutation
):
    save(
        client,
        scheduled_trip,
        "rates",
        {
            "base": "USD",
            "quote": "CNY",
            "rate": 7.2,
            "as_of": "2026-10-29",
            "source_label": "用户资料",
        },
    ).raise_for_status()
    archive = client.get(f"/api/trips/{scheduled_trip}/backup").json()
    rates = archive["data"]["extensions"]["workspace"]["rates"]
    if mutation == "duplicate_id":
        rates.append(copy.deepcopy(rates[0]))
    elif mutation == "date_timestamp":
        rates[0]["as_of"] = 1793232000
    else:
        rates[0]["source"] = "authorized_provider"
    model = BackupArchive.model_validate(archive)
    model.checksum = checksum(model)
    assert (
        client.post("/api/trips/backups/preview", json=model.model_dump(mode="json")).status_code
        == 422
    )


@pytest.mark.asyncio
async def test_public_url_extraction_preview_removes_scripts_and_never_follows_redirects(
    monkeypatch,
):
    from app.services import extraction

    monkeypatch.setattr(
        extraction.socket,
        "getaddrinfo",
        lambda *args, **kwargs: [(2, 1, 6, "", ("93.184.216.34", 443))],
    )
    response = httpx.Response(
        200,
        text="<html><script>private()</script><style>hidden</style><h1>旅行资料</h1><p>用户有权使用的正文</p></html>",
        headers={"Content-Type": "text/html; charset=utf-8"},
    )
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: response), follow_redirects=False
    ) as client:
        value = await extraction.url_text(
            "https://zh.wikipedia.org/wiki/Travel", Settings(), client
        )
        assert "旅行资料" in value["content"] and "正文" in value["content"]
        assert "private" not in value["content"] and "hidden" not in value["content"]
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(302, headers={"Location": "http://127.0.0.1/private"})
        ),
        follow_redirects=False,
    ) as client:
        with pytest.raises(Exception):
            await extraction.url_text("https://zh.wikipedia.org/wiki/Travel", Settings(), client)


@pytest.mark.parametrize(
    "url",
    [
        "https://zh.wikipedia.org/wiki/Test?token=private",
        "https://zh.wikipedia.org/wiki/Test#api_key=private",
        "https://user:password@zh.wikipedia.org/wiki/Test",
        "https://zh.wikipedia.org:invalid/wiki/Test",
    ],
)
def test_url_credentials_and_invalid_port_fail_before_fetch(client, url):
    response = client.post("/api/imports/extract", json={"url": url})
    assert response.status_code == 422, response.text
