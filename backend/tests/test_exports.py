"""导出保持只读一致快照，不请求地图/模型或改写版本。"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.session import get_session_factory
from app.repositories import budgets, trips
from app.schemas.budget import BudgetAmounts
from app.services import exports as service
from tests.test_budget_line_items import line, save_items
from tests.test_budget_provenance import read
from tests.test_replan_requirements import PlannedTrip, planned, snapshot


def test_export_reads_saved_trip_and_optional_current_costs(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = save_items(client, trip_id, [line('成人票', 100, 2), line('儿童票待询价', None)], None).json()
    before = snapshot(client, trip_id)
    response = client.get(f'/api/trips/{trip_id}/export')
    assert response.status_code == 200, response.text
    exported = response.json()
    assert response.headers['cache-control'] == 'no-store'
    assert exported['schema_version'] == 1 and exported['exported_at'].endswith('Z')
    assert exported['detail']['plan_version'] == before['plan_version']
    assert exported['detail']['itinerary'] == before['itinerary']
    assert exported['budget'] == current
    assert exported['budget']['categories'][0]['amount'] is None
    without = client.get(f'/api/trips/{trip_id}/export?include_budget=false')
    assert without.status_code == 200 and without.json()['budget'] is None
    assert snapshot(client, trip_id) == before and read(client, trip_id) == current
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1


def test_export_ignores_pending_client_drafts(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    result = client.get(f'/api/trips/{trip_id}/export?include_budget=false&notes=not-saved')
    assert result.status_code == 200
    assert result.json()['detail']['request']['notes'] == '保留说明'


def test_export_nonexistent_draft_and_invalid_option_are_explicit(client: TestClient) -> None:
    assert client.get('/api/trips/missing/export').status_code == 404
    response = client.post('/api/trips', json={'request': {'destination': '杭州', 'duration_days': 1, 'interests': ['food']}})
    trip_id = response.json()['summary']['id']
    exported = client.get(f'/api/trips/{trip_id}/export')
    assert exported.status_code == 422 and exported.json()['error']['code'] == 'VALIDATION_FAILED'
    assert client.get(f'/api/trips/{trip_id}/export?include_budget=anything').status_code == 422


def test_excluding_budget_does_not_read_it(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    def unexpected(*args: Any, **kwargs: Any) -> None:
        raise AssertionError('不应读取未选择的分类费用')
    monkeypatch.setattr(service, 'budget_report', unexpected)
    assert client.get(f'/api/trips/{trip_id}/export?include_budget=false').status_code == 200


def test_sqlite_export_keeps_one_snapshot_during_concurrent_commit(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    original = save_items(client, trip_id, [line('原票价', 100)], 100).json()
    actual_report = service.budget_report
    def update_after_trip_read(session: Any, trip: Any) -> Any:
        with get_session_factory()() as writer:
            budgets.save(writer, trip_id, 'CNY', BudgetAmounts(activities=250, meals=100))
            writer.commit()
        return actual_report(session, trip)
    monkeypatch.setattr(service, 'budget_report', update_after_trip_read)
    response = client.get(f'/api/trips/{trip_id}/export')
    assert response.status_code == 200, response.text
    assert response.json()['budget']['saved_amounts']['activities'] == 100
    assert response.json()['budget']['revision'] == original['revision']
    monkeypatch.setattr(service, 'budget_report', actual_report)
    assert read(client, trip_id)['saved_amounts']['activities'] == 250


def test_export_preserves_historical_and_current_cost_distinction(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    old = save_items(client, trip_id, [line('旧报价', 100)], 100).json()
    result = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': old['state_token']})
    assert result.status_code == 200, result.text
    save_items(client, trip_id, [line('新报价', 250)], 250).raise_for_status()
    exported = client.get(f'/api/trips/{trip_id}/export').json()
    assert exported['detail']['planning_budget']['amounts']['activities'] == 100
    assert exported['budget']['saved_amounts']['activities'] == 250


def test_preflight_attachment_is_explicit_and_strips_write_metadata(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_preflight import read as read_preflight, mark
    trip_id, _ = planned
    current = read_preflight(client, trip_id)
    entry = next(entry for entry in current['items'] if entry['category'] == 'reservation')
    saved = mark(client, trip_id, current, entry).json()
    before, fees = snapshot(client, trip_id), read(client, trip_id)
    assert client.get(f'/api/trips/{trip_id}/export').json()['preflight'] is None
    response = client.get(f'/api/trips/{trip_id}/export?include_preflight=true')
    assert response.status_code == 200, response.text
    attachment = response.json()['preflight']
    assert attachment['plan_version'] == saved['plan_version'] == response.json()['detail']['plan_version']
    assert len(attachment['items']) == len(saved['items'])
    checked = next(item for item in attachment['items'] if item['title'] == entry['title'])
    assert checked['checked'] and checked['checked_at'] and checked['factual_status'] == 'unknown'
    assert all(not {'state_token', 'key', 'activity_key', 'message', 'fingerprint'} & item.keys() for item in attachment['items'])
    assert 'state_token' not in attachment
    assert read_preflight(client, trip_id) == saved
    assert snapshot(client, trip_id) == before and read(client, trip_id) == fees


def test_preflight_without_budget_attachment_uses_same_saved_fee_state(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    save_items(client, trip_id, [line('成人票', 100)], 100).raise_for_status()
    response = client.get(f'/api/trips/{trip_id}/export?include_budget=false&include_preflight=true')
    assert response.status_code == 200, response.text
    assert response.json()['budget'] is None
    fee = next(item for item in response.json()['preflight']['items'] if item['category'] == 'budget' and '游玩' in item['title'])
    assert fee['factual_status'] == 'reference' and not fee['checked']
    assert client.get(f'/api/trips/{trip_id}/export?include_preflight=not-a-boolean').status_code == 422


def test_unselected_preflight_does_not_read_manual_records(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    def unexpected(*args: Any, **kwargs: Any) -> None:
        raise AssertionError('不应读取未勾选的核对记录')
    monkeypatch.setattr(service, 'report_from_snapshot', unexpected)
    response = client.get(f'/api/trips/{trip_id}/export?include_budget=false')
    assert response.status_code == 200 and response.json()['preflight'] is None


def test_export_preflight_preserves_recheck_after_plan_change(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_preflight import read as read_preflight, mark
    trip_id, _ = planned
    current = read_preflight(client, trip_id); entry = current['items'][0]
    mark(client, trip_id, current, entry).raise_for_status()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    exported = client.get(f'/api/trips/{trip_id}/export?include_preflight=true').json()
    saved = next(item for item in exported['preflight']['items'] if item['category'] == 'dates')
    assert not saved['checked'] and saved['needs_recheck'] and saved['checked_at']
    assert exported['preflight']['plan_version'] == exported['detail']['plan_version'] == 2


def test_export_preflight_and_fees_share_snapshot_during_writer_commit(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.repositories import preflight as repository
    from tests.test_preflight import read as read_preflight, mark
    trip_id, _ = planned
    current = read_preflight(client, trip_id); entry = current['items'][0]
    mark(client, trip_id, current, entry).raise_for_status()
    saved = read_preflight(client, trip_id)
    actual = service.report_from_snapshot
    def concurrent_clear(session: Any, detail: Any, budget: Any) -> Any:
        with get_session_factory()() as writer:
            repository.save(writer, trip_id, {})
            writer.commit()
        return actual(session, detail, budget)
    monkeypatch.setattr(service, 'report_from_snapshot', concurrent_clear)
    exported = client.get(f'/api/trips/{trip_id}/export?include_preflight=true').json()
    attached = next(item for item in exported['preflight']['items'] if item['category'] == 'dates')
    assert attached['checked'] and attached['checked_at'] == saved['items'][0]['checked_at']
    assert read_preflight(client, trip_id)['checked_count'] == 0


def test_export_reads_details_and_fees_once_for_both_attachments(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import Mock
    trip_id, _ = planned
    detail = Mock(wraps=trips.build_trip_detail); budget = Mock(wraps=service.budget_report)
    monkeypatch.setattr(trips, 'build_trip_detail', detail); monkeypatch.setattr(service, 'budget_report', budget)
    result = client.get(f'/api/trips/{trip_id}/export?include_preflight=true')
    assert result.status_code == 200, result.text
    assert detail.call_count == budget.call_count == 1


def test_execution_export_is_opt_in_readonly_and_strips_write_metadata(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_execution import read as execution_report, mark
    from tests.test_preflight import read as preflight_report
    trip_id, llm = planned
    current = execution_report(client, trip_id)
    saved = mark(client, trip_id, current, current['items'][0]).json()
    before, fees, preflight, calls = snapshot(client, trip_id), read(client, trip_id), preflight_report(client, trip_id), llm.calls
    assert client.get(f'/api/trips/{trip_id}/export').json()['execution'] is None
    response = client.get(f'/api/trips/{trip_id}/export?include_budget=false&include_execution=true')
    assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
    value = response.json(); attachment = value['execution']
    assert value['budget'] is None and value['preflight'] is None
    assert attachment['plan_version'] == before['plan_version'] and len(attachment['items']) == len(saved['items'])
    assert attachment['items'][0]['completed'] and attachment['items'][0]['completed_at']
    assert attachment['items'][0]['title'] == before['itinerary']['days'][0]['activities'][0]['title']
    allowed = {'day_index', 'title', 'start_time', 'end_time', 'completed', 'completed_at', 'needs_recheck'}
    assert set(attachment) == {'plan_version', 'items'} and all(set(item) == allowed for item in attachment['items'])
    assert execution_report(client, trip_id) == saved and snapshot(client, trip_id) == before
    assert read(client, trip_id) == fees and preflight_report(client, trip_id) == preflight and llm.calls == calls


def test_unselected_execution_does_not_read_progress_and_execution_does_not_read_fees(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    def unexpected(*args: Any, **kwargs: Any) -> None:
        raise AssertionError('未选择的数据不应读取')
    with monkeypatch.context() as patch:
        patch.setattr(service, 'execution_from_snapshot', unexpected)
        assert client.get(f'/api/trips/{trip_id}/export?include_preflight=true').json()['execution'] is None
    monkeypatch.setattr(service, 'budget_report', unexpected)
    response = client.get(f'/api/trips/{trip_id}/export?include_budget=false&include_execution=true')
    assert response.status_code == 200 and response.json()['execution']['items']
    assert not any(item['completed'] for item in response.json()['execution']['items'])
    assert client.get(f'/api/trips/{trip_id}/export?include_execution=invalid').status_code == 422


def test_execution_export_retains_stale_record_after_date_change(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_execution import read as execution_report, mark
    trip_id, _ = planned
    current = execution_report(client, trip_id)
    mark(client, trip_id, current, current['items'][0]).raise_for_status()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    exported = client.get(f'/api/trips/{trip_id}/export?include_execution=true').json()
    entry = exported['execution']['items'][0]
    assert not entry['completed'] and entry['needs_recheck'] and entry['completed_at']
    assert exported['execution']['plan_version'] == exported['detail']['plan_version'] == 2


def test_execution_export_uses_same_read_snapshot_during_writer_commit(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.repositories import execution as repository
    from tests.test_execution import read as execution_report, mark
    trip_id, _ = planned
    current = execution_report(client, trip_id); saved = mark(client, trip_id, current, current['items'][0]).json()
    actual = service.execution_from_snapshot
    def concurrent_clear(session: Any, detail: Any) -> Any:
        with get_session_factory()() as writer:
            repository.save(writer, trip_id, {}); writer.commit()
        return actual(session, detail)
    monkeypatch.setattr(service, 'execution_from_snapshot', concurrent_clear)
    exported = client.get(f'/api/trips/{trip_id}/export?include_budget=false&include_execution=true').json()
    assert exported['execution']['items'][0]['completed']
    assert exported['execution']['items'][0]['completed_at'] == saved['items'][0]['completed_at']
    assert not execution_report(client, trip_id)['items'][0]['completed']


def test_all_three_attachments_read_detail_and_fees_once(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import Mock
    trip_id, _ = planned
    detail = Mock(wraps=trips.build_trip_detail); budget = Mock(wraps=service.budget_report)
    monkeypatch.setattr(trips, 'build_trip_detail', detail); monkeypatch.setattr(service, 'budget_report', budget)
    response = client.get(f'/api/trips/{trip_id}/export?include_preflight=true&include_execution=true')
    assert response.status_code == 200, response.text
    value = response.json()
    assert value['budget'] and value['preflight'] and value['execution']
    assert value['preflight']['plan_version'] == value['execution']['plan_version'] == value['detail']['plan_version']
    assert detail.call_count == budget.call_count == 1


def test_financial_attachments_are_explicit_readonly_and_exclude_write_metadata(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_expenses import read as recap, create
    from tests.test_execution import read as execution
    trip_id, llm = planned
    saved = create(client, trip_id, recap(client, trip_id), amount=12.34, note='财务原文').json()
    saved = client.put(f'/api/trips/{trip_id}/recap', json={'state_token': saved['state_token'], 'reflection': '个人复盘'}).json()
    before, fees, progress, calls = snapshot(client, trip_id), read(client, trip_id), execution(client, trip_id), llm.calls
    default = client.get(f'/api/trips/{trip_id}/export').json()
    assert default['expenses'] is None and default['reflection'] is None
    response = client.get(f'/api/trips/{trip_id}/export?include_budget=false&include_expenses=true&include_reflection=true')
    assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
    value = response.json(); financial = value['expenses']
    assert value['budget'] is None and financial['plan_version'] == value['reflection']['plan_version'] == value['detail']['plan_version']
    assert value['reflection']['text'] == '个人复盘'
    assert set(financial) == {'plan_version', 'entries'}
    assert set(financial['entries'][0]) == {'category', 'title', 'kind', 'amount', 'currency', 'occurred_on', 'note'}
    assert financial['entries'][0]['amount'] == 12.34 and financial['entries'][0]['note'] == '财务原文'
    assert recap(client, trip_id) == saved and execution(client, trip_id) == progress
    assert snapshot(client, trip_id) == before and read(client, trip_id) == fees and llm.calls == calls


def test_unselected_finance_is_not_read_and_selected_flags_are_independent(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.repositories import expenses as repository
    trip_id, _ = planned
    def unexpected(*args: Any, **kwargs: Any) -> None:
        raise AssertionError('不应读取未选账本或无关估算')
    with monkeypatch.context() as patch:
        patch.setattr(repository, 'get', unexpected)
        assert client.get(f'/api/trips/{trip_id}/export?include_budget=false&include_execution=true').status_code == 200
    monkeypatch.setattr(service, 'budget_report', unexpected)
    base = f'/api/trips/{trip_id}/export?include_budget=false'
    reflection = client.get(base+'&include_reflection=true').json()
    assert reflection['reflection']['text'] == '' and reflection['expenses'] is None
    expenses = client.get(base+'&include_expenses=true').json()
    assert expenses['expenses']['entries'] == [] and expenses['reflection'] is None


def test_export_financial_snapshot_is_consistent_during_writer_commit(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.repositories import expenses as repository
    from tests.test_expenses import read as recap, create
    trip_id, _ = planned
    saved = create(client, trip_id, recap(client, trip_id), amount=50).json()
    saved = client.put(f'/api/trips/{trip_id}/recap', json={'state_token': saved['state_token'], 'reflection': '旧复盘'}).json()
    actual = repository.get
    def concurrent_change(session: Any, identity: str) -> Any:
        monkeypatch.setattr(repository, 'get', actual)
        with get_session_factory()() as writer:repository.save(writer, identity, [], '新复盘');writer.commit()
        return actual(session, identity)
    monkeypatch.setattr(repository, 'get', concurrent_change)
    exported = client.get(f'/api/trips/{trip_id}/export?include_expenses=true&include_reflection=true').json()
    assert exported['expenses']['entries'][0]['amount'] == 50 and exported['reflection']['text'] == '旧复盘'
    assert recap(client, trip_id)['reflection'] == '新复盘'


def test_all_attachments_share_one_detail_budget_and_ledger_read(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import Mock
    from app.repositories import expenses as repository
    trip_id, _ = planned
    detail = Mock(wraps=trips.build_trip_detail); budget = Mock(wraps=service.budget_report); ledger = Mock(wraps=repository.get)
    monkeypatch.setattr(trips, 'build_trip_detail', detail);monkeypatch.setattr(service, 'budget_report', budget);monkeypatch.setattr(repository, 'get', ledger)
    response = client.get(f'/api/trips/{trip_id}/export?include_preflight=true&include_execution=true&include_expenses=true&include_reflection=true')
    assert response.status_code == 200, response.text
    assert all(response.json()[key] is not None for key in ['budget', 'preflight', 'execution', 'expenses', 'reflection'])
    assert detail.call_count == budget.call_count == ledger.call_count == 1


def test_financial_export_keeps_unknown_dates_and_original_currency_after_replan(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_expenses import read as recap, create
    trip_id, _ = planned
    current = create(client, trip_id, recap(client, trip_id), currency='USD', amount=0).json()
    create(client, trip_id, current, kind='refund', currency='HKD', amount=1.2, occurred_on='2020-01-01').raise_for_status()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    exported = client.get(f'/api/trips/{trip_id}/export?include_expenses=true').json()
    entries = exported['expenses']['entries']
    assert entries[0]['amount'] == 0 and entries[0]['occurred_on'] is None and entries[0]['currency'] == 'USD'
    assert entries[1]['kind'] == 'refund' and entries[1]['occurred_on'] == '2020-01-01' and entries[1]['currency'] == 'HKD'
    assert exported['expenses']['plan_version'] == 2


@pytest.mark.parametrize('flag', ['include_expenses', 'include_reflection'])
def test_invalid_financial_export_flags_fail_before_read(client: TestClient, flag: str) -> None:
    assert client.get(f'/api/trips/missing/export?{flag}=invalid').status_code == 422
