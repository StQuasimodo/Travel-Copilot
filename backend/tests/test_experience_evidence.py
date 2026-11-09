"""经验来源与保存/编辑闭环；全部使用测试适配器。"""
from datetime import datetime, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.session import get_session_factory
from app.repositories import trips as repository
from app.schemas.enums import DataSource, PlanTrigger
from app.schemas.map import MapProviderId
from app.schemas.place import ExperienceEvidence
from app.schemas.travel import TravelRequest
from app.services.planner.evidence import attach_evidence, note_payload, restore_evidence
from app.services.planner.pipeline import PlanResult, plan_trip
from app.services.travel_notes.base import ExperienceNote, NoteSearchFilters, TravelNoteProvider
from app.services.travel_notes.fixture_provider import DisabledNoteProvider, FixtureNoteProvider
from tests.conftest import make_activity
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft

NOW = datetime(2026, 10, 25, tzinfo=timezone.utc)


def note(**updates: object) -> ExperienceNote:
    return ExperienceNote.model_validate(dict(note_id='note-1', title='测试记录', summary='仅测试用途',
        source_label='测试来源', fetched_at=NOW, published_at=NOW, place_name='景点一',
        url='https://example.com/note/1', is_sample_data=False, evidence_count=1) | updates)


class TestNoteProvider(FixtureNoteProvider):
    __test__ = False
    provider_id = 'test-provider'
    is_sample_data = False

    async def search_notes(self, keyword: str, filters: NoteSearchFilters | None = None) -> list[ExperienceNote]:
        return [note(place_name=keyword)]


async def planned(provider: TravelNoteProvider) -> tuple[TravelRequest, PlanResult]:
    request = TravelRequest(destination='杭州', duration_days=1, interests=['history_culture'])
    result = await plan_trip(trip_id='notes', request=request,
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0)])), amap=StubAmap(places=_catalog()),
        notes_provider=provider, settings=Settings(plan_rate_limit_seconds=0))
    return request, result


@pytest.mark.asyncio
async def test_pipeline_attaches_only_provider_evidence() -> None:
    _, result = await planned(FixtureNoteProvider())
    visits = [a for d in result.itinerary.days for a in d.activities if a.place]
    assert visits and result.is_sample_notes
    for activity in visits:
        assert len(activity.evidence) == 2
        assert all(e.source is DataSource.FIXTURE and e.is_sample_data for e in activity.evidence)
        assert all(e.evidence_count == 0 and e.provider_id == 'fixture' and e.note_id for e in activity.evidence)
        assert all(e.url is None for e in activity.evidence)
    assert all(not a.evidence for d in result.itinerary.days for a in d.activities if not a.place)


@pytest.mark.asyncio
async def test_disabled_source_does_not_invent_evidence() -> None:
    _, result = await planned(DisabledNoteProvider())
    assert not result.is_sample_notes
    assert all(not a.evidence for d in result.itinerary.days for a in d.activities)


def test_provider_sample_flag_overrides_false_item_flag() -> None:
    place = _catalog()[0]
    payload = note_payload(note(evidence_count=42), place, FixtureNoteProvider())
    activity = make_activity(key='a', title=place.name, place=place)
    attach_evidence([activity], [payload])
    assert payload['is_sample_data'] is True and payload['evidence_count'] == 0
    assert activity.evidence[0].is_sample_data and activity.evidence[0].evidence_count == 0


def test_zero_source_note_retains_trace_and_deduplicates() -> None:
    place = _catalog()[0]
    payload = note_payload(note(evidence_count=0, contradictory=True), place, TestNoteProvider())
    activity = make_activity(key='a', title=place.name, place=place)
    attach_evidence([activity], [payload, payload])
    assert len(activity.evidence) == 1
    evidence = activity.evidence[0]
    assert evidence.source is DataSource.TRAVEL_NOTE and not evidence.is_sample_data
    assert evidence.note_id == 'note-1' and evidence.provider_id == 'test-provider'
    assert evidence.url == 'https://example.com/note/1'
    assert evidence.published_at == NOW and evidence.fetched_at == NOW
    assert evidence.contradictory and evidence.evidence_count == 0


@pytest.mark.parametrize('name', ['别的景点', None])
def test_ambiguous_search_results_are_not_attached(name: str | None) -> None:
    place = _catalog()[0]
    activity = make_activity(key='a', title=place.name, place=place)
    attach_evidence([activity], [note_payload(note(place_name=name), place, TestNoteProvider())])
    assert not activity.evidence


def test_map_namespace_and_activity_identity_prevent_cross_attachment() -> None:
    place = _catalog()[0]
    other = place.model_copy(update={'provider': MapProviderId.BAIDU})
    activities = [make_activity(key='a', title=place.name, place=place),
                  make_activity(key='b', title=other.name, place=other)]
    attach_evidence(activities, [note_payload(note(), place, TestNoteProvider())])
    assert activities[0].evidence and not activities[1].evidence
    snapshot = {'itinerary': {'days': [{'day_index': 0, 'activities': [activities[0].model_dump(mode='json')]}]}}
    changed = activities[0].model_copy(update={'place': other, 'evidence': []})
    restore_evidence([changed], snapshot)
    assert not changed.evidence


@pytest.mark.parametrize('url', ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd',
    '//example.com/x', 'https://user:secret@example.com/x', 'https://[invalid'])
def test_unsafe_source_urls_are_removed(url: str) -> None:
    assert note_payload(note(url=url), _catalog()[0], TestNoteProvider())['evidence']['url'] is None


def test_restore_skips_corrupt_records() -> None:
    place = _catalog()[0]
    activity = make_activity(key='a', title=place.name, place=place)
    raw = activity.model_dump(mode='json')
    raw['evidence'] = [note_payload(note(), place, TestNoteProvider())['evidence'], {'summary': '损坏'}, None]
    restore_evidence([activity], {'itinerary': {'days': [{'day_index': 0, 'activities': [raw, None]}]}})
    assert len(activity.evidence) == 1 and activity.evidence[0].note_id == 'note-1'


def test_old_fixture_cannot_claim_real_support() -> None:
    value = ExperienceEvidence(summary='示例', source='fixture', source_label='旧记录', fetched_at=NOW,
                               is_sample_data=False, evidence_count=9)
    assert value.is_sample_data and value.evidence_count == 0


@pytest.fixture
async def evidence_trip(client: TestClient) -> str:
    request, result = await planned(FixtureNoteProvider())
    with get_session_factory()() as session:
        trip = repository.create_trip(session, request)
        result.itinerary.trip_id = trip.id
        repository.save_plan(session, trip=trip, result=result, trigger=PlanTrigger.INITIAL)
        session.commit()
        return trip.id


def evidence_by_key(body: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    return {a['key']: a['evidence'] for d in body['itinerary']['days'] for a in d['activities'] if a['place']}


def test_refresh_lock_move_dates_delete_preserve_evidence(client: TestClient, evidence_trip: str) -> None:
    url = f'/api/trips/{evidence_trip}'
    original = client.get(url).json()
    expected = evidence_by_key(original)
    assert expected and all(expected.values()) and original['is_sample_notes']
    actions = [('/activities/P1/lock', {'locked': True}, 1),
               ('/activities/P2/move', {'day_index': 0, 'direction': -1}, 2),
               ('/dates', {'start_date': '2026-11-10'}, 3)]
    for suffix, payload, version_delta in actions:
        response = client.post(url + suffix, json=payload)
        assert response.status_code == 200, response.text
        saved = client.get(url).json()
        assert evidence_by_key(saved) == expected and saved['is_sample_notes']
        assert saved['plan_version'] == original['plan_version'] + version_delta
        assert next(a for d in saved['itinerary']['days'] for a in d['activities'] if a['key'] == 'P1')['locked']
    response = client.post(url + '/activities/P1/delete')
    assert response.status_code == 200, response.text
    saved = client.get(url).json()
    assert evidence_by_key(saved) == {key: value for key, value in expected.items() if key != 'P1'}
    assert saved['is_sample_notes'] and saved['plan_version'] == original['plan_version'] + 4
    with get_session_factory()() as session:
        trip = repository.get_trip(session, evidence_trip)
        latest = max(trip.versions, key=lambda row: row.version)
        assert latest.snapshot_json['is_sample_notes']
        assert 'P1' not in evidence_by_key({'itinerary': latest.snapshot_json['itinerary']})


@pytest.mark.asyncio
async def test_regeneration_without_notes_clears_old_evidence(client: TestClient, evidence_trip: str) -> None:
    _, result = await planned(DisabledNoteProvider())
    with get_session_factory()() as session:
        trip = repository.get_trip(session, evidence_trip)
        result.itinerary.trip_id = trip.id
        repository.save_plan(session, trip=trip, result=result, trigger=PlanTrigger.REGENERATE)
        session.commit()
    body = client.get(f'/api/trips/{evidence_trip}').json()
    assert not body['is_sample_notes'] and not any(evidence_by_key(body).values())


@pytest.mark.asyncio
async def test_partial_source_failure_keeps_prior_evidence_and_reports_degradation() -> None:
    class PartiallyFailingProvider(TestNoteProvider):
        async def search_notes(self, keyword: str, filters: NoteSearchFilters | None = None) -> list[ExperienceNote]:
            if keyword == '景点二':
                raise RuntimeError('测试来源暂不可用')
            return await super().search_notes(keyword, filters)
    _, result = await planned(PartiallyFailingProvider())
    visits = {a.place.name: a for d in result.itinerary.days for a in d.activities if a.place}
    assert visits['景点一'].evidence and not visits['景点二'].evidence
    assert any(item.feature == 'travel_notes' for item in result.degraded)
    assert not result.is_sample_notes


@pytest.mark.asyncio
async def test_adapter_return_limit_is_enforced_before_prompt_and_display() -> None:
    class OversizedProvider(TestNoteProvider):
        async def search_notes(self, keyword: str, filters: NoteSearchFilters | None = None) -> list[ExperienceNote]:
            return [note(note_id=f'n-{i}', place_name=keyword) for i in range(10)]
    _, result = await planned(OversizedProvider())
    assert all(len(a.evidence) == 2 for d in result.itinerary.days for a in d.activities if a.place)
