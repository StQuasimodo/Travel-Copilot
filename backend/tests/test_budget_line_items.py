"""混合费用、未知保留、分位加总、明细使用日期与原子历史记录。"""
from datetime import date, datetime, timezone
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.api.routes import trips as routes
from app.core.errors import AppError, ErrorCode
from app.repositories import budgets
from app.schemas.budget_evidence import BudgetEvidenceRecord
from app.schemas.travel import TravelRequest
from app.services.planner.budget_evidence import applicability, planning_blockers
from tests.test_budget_provenance import SOURCE, evidence, read, save
from tests.test_replan_requirements import PlannedTrip, planned, snapshot


def line(label: str, price: float | None, quantity: float = 1, **changes: Any) -> dict[str, Any]:
    return {'label': label, 'source_label': f'{label}用户询价',
        'pricing': {'unit': 'person', 'unit_price': price, 'quantity': quantity} if price is not None else None, **changes}


def source(items: list[dict[str, Any]]) -> dict[str, Any]:
    return {**SOURCE, 'line_items': items}


def save_items(client: TestClient, trip_id: str, items: list[dict[str, Any]], total: float | None) -> Any:
    return save(client, trip_id, read(client, trip_id), amounts={'activities': total, 'meals': 100}, evidence={'activities': source(items)})


def test_mixed_tickets_round_trip_noop_and_clear_to_direct_total(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    items = [line('成人票', 100, 2), line('儿童票', 50)]
    response = save_items(client, trip_id, items, 250)
    assert response.status_code == 200, response.text
    current = response.json()
    category = current['categories'][0]
    assert category['amount'] == 250 and category['line_items_known_total'] == 250 and category['line_items_complete'] is True
    assert evidence(current)['line_items'][1]['pricing']['quantity'] == 1
    repeated = save_items(client, trip_id, items, 250)
    assert repeated.json() == current
    cleared = save(client, trip_id, current, amounts={'activities': 250, 'meals': 100}, evidence={'activities': SOURCE})
    assert cleared.status_code == 200 and evidence(cleared.json())['line_items'] == []
    assert cleared.json()['saved_amounts']['activities'] == 250


def test_unknown_item_keeps_category_unknown_and_older_client_preserves_it(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    items = [line('成人票', 100, 2), line('儿童票待询价', None)]
    response = save_items(client, trip_id, items, None)
    assert response.status_code == 200, response.text
    current = response.json();category = current['categories'][0]
    assert category['amount'] is None and category['line_items_known_total'] == 200 and category['line_items_complete'] is False
    assert '游玩与购物' in current['missing_categories'] and not current['complete']
    assert current['known_total'] == 300 and current['difference'] is None
    assert current['planning_budget']['requested_activity_limit'] is None
    assert current['planning_budget']['evidence']['activities']['line_items'][1]['pricing'] is None
    old_client = save(client, trip_id, current, amounts={'activities': None, 'meals': 100})
    assert old_client.status_code == 200 and old_client.json() == current
    assert save_items(client, trip_id, items, 200).status_code == 422
    assert read(client, trip_id) == current


def test_partial_fixed_items_are_reserved_once_and_remaining_unknown_is_visible(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    payload = source([line('已询价餐饮', 100, 2), line('待询价晚餐', None)])
    response = save(client, trip_id, read(client, trip_id), amounts={'activities': 300, 'meals': None}, evidence={'meals': payload})
    assert response.status_code == 200, response.text
    report = response.json();context = report['planning_budget']
    assert report['known_total'] == 500 and report['difference'] is None
    assert context['fixed_known_total'] == 200 and context['activity_limit'] == 300
    assert context['fixed_partial_categories'] == ['餐饮'] and '餐饮' in context['fixed_unknown_categories']
    over = source([line('已询价固定支出', 1000.01), line('待询价', None)])
    current = save(client, trip_id, report, amounts={'activities': 300, 'meals': None}, evidence={'meals': over}).json()
    assert current['excess'] == 300.01 and current['planning_budget']['fixed_excess'] == .01
    result = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': current['state_token']})
    assert result.status_code == 422


@pytest.mark.parametrize(('items', 'total', 'subtotal', 'complete'), [
    ([line('免票', 0)], 0, 0, True),
    ([line('全部待询价', None)], None, None, False),
    ([line('明确免票', 0)] * 20, 0, 0, True),
    ([line('项目 A', .01, .5), line('项目 B', .01, .5)], .02, .02, True),
])
def test_round_each_line_before_sum_and_distinguish_zero_from_unknown(
    client: TestClient, planned: PlannedTrip, items: list[dict[str, Any]], total: float | None, subtotal: float | None, complete: bool,
) -> None:
    trip_id, _ = planned
    response = save_items(client, trip_id, items, total)
    assert response.status_code == 200, response.text
    category = response.json()['categories'][0]
    assert category['amount'] == total and category['line_items_known_total'] == subtotal and category['line_items_complete'] is complete


@pytest.mark.parametrize(('items', 'amount'), [
    ([line('成人票', 100, 2), line('儿童票', 50)], 200),
    ([line('未知价格', None)], 0),
    ([line('成人票', 100)], None),
    ([line('项目 A', .01, .5), line('项目 B', .01, .5)], .01),
    ([line('大额 A', 600000), line('大额 B', 600000)], None),
    ([line('票', 0)] * 21, 0),
    ([line(' ', 1)], 1),
    ([line('票', 1, currency='USD')], 1),
    ([line('票', 1, verification='verified')], 1),
    ([line('票', 1, usage_start='2026-11-01')], 1),
    ([line('票', 1, usage_start='2026-11-02', usage_end='2026-11-01')], 1),
    ([line('票', 1, usage_start='2026-02-30', usage_end='2026-03-01')], 1),
    ([line('票', 1, source_url='https://example.com/?token=secret')], 1),
])
def test_invalid_or_inconsistent_items_leave_original_state(
    client: TestClient, planned: PlannedTrip, items: list[dict[str, Any]], amount: float | None,
) -> None:
    trip_id, _ = planned;before = read(client, trip_id);old_plan = snapshot(client, trip_id)
    result = save_items(client, trip_id, items, amount)
    assert result.status_code == 422, result.text
    assert read(client, trip_id) == before and snapshot(client, trip_id) == old_plan


def test_single_pricing_cannot_be_added_on_top_of_line_items(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    payload = {**source([line('票', 100)]), 'pricing': {'unit': 'person', 'unit_price': 100, 'quantity': 1}}
    result = save(client, trip_id, read(client, trip_id), amounts={'activities': 100}, evidence={'activities': payload})
    assert result.status_code == 422


def test_line_metadata_only_change_invalidates_budget_guard(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    before = save_items(client, trip_id, [line('成人票', 100)], 100).json()
    updated = save_items(client, trip_id, [line('成人票', 100, source_label='新的核对出处')], 100).json()
    assert updated['state_token'] != before['state_token'] and updated['revision'] == before['revision'] + 1
    planner = AsyncMock();monkeypatch.setattr(routes, 'plan_trip', planner)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': before['state_token']})
    assert response.status_code == 409
    planner.assert_not_awaited()


def test_item_save_failure_rolls_back_everything(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    before = save_items(client, trip_id, [line('原票', 100)], 100).json()
    actual = budgets.save_evidence
    def fail(*args: Any, **kwargs: Any) -> None:
        actual(*args, **kwargs)
        raise AppError(ErrorCode.PLANNING_FAILED, '模拟明细保存失败', status_code=502)
    monkeypatch.setattr(budgets, 'save_evidence', fail)
    result = save_items(client, trip_id, [line('成人票', 100, 2), line('儿童票', 50)], 250)
    assert result.status_code == 502 and read(client, trip_id) == before


def test_unknown_line_snapshots_and_restore_remain_independent_of_current_fill(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    before = save_items(client, trip_id, [line('成人票', 100, 2), line('儿童票待询价', None)], None).json()
    response = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': before['state_token']})
    assert response.status_code == 200, response.text
    context = response.json()['detail']['planning_budget']
    assert context['amounts']['activities'] is None and context['evidence']['activities']['line_items'][1]['pricing'] is None
    save_items(client, trip_id, [line('新儿童票', 50)], 50).raise_for_status()
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    preview = client.get(f'/api/trips/{trip_id}/versions/2').json()
    assert preview['planning_budget'] == context
    result = client.post(f'/api/trips/{trip_id}/versions/2/restore', json={'expected_current_version': preview['current_version'], 'state_token': preview['state_token']})
    assert result.status_code == 200 and result.json()['planning_budget'] == context
    assert evidence(read(client, trip_id))['line_items'][0]['label'] == '新儿童票'


@pytest.mark.parametrize(('changes', 'status'), [
    ({}, 'within_range'),
    ({'usage_start': '2026-10-31', 'usage_end': '2026-11-01'}, 'outside_range'),
    ({'usage_start': '2026-11-03', 'usage_end': '2026-11-04'}, 'outside_range'),
    ({'valid_from': '2026-11-02', 'valid_until': '2026-11-03'}, 'outside_range'),
    ({'valid_until': '2026-10-31', 'valid_from': None}, 'outside_range'),
    ({'valid_from': None, 'valid_until': None}, 'unknown'),
    ({'valid_from': None}, 'partial_range'),
])
def test_each_item_validity_compares_its_own_usage_not_other_trip_days(changes: dict[str, Any], status: str) -> None:
    request = TravelRequest(destination='杭州', interests=['food'], start_date=date(2026, 11, 1), duration_days=3)
    first = line('单日票', 100, usage_start='2026-11-01', usage_end='2026-11-01', valid_from='2026-11-01', valid_until='2026-11-01')
    first.update(changes)
    second = line('分段房型', 200, usage_start='2026-11-02', usage_end='2026-11-03', valid_from='2026-11-02', valid_until='2026-11-03')
    record = BudgetEvidenceRecord(**source([first, second]), recorded_at=datetime.now(timezone.utc))
    assert applicability(record, request) == status
    assert bool(planning_blockers({'activities': record}, request)) == (status == 'outside_range')


def test_item_usage_outside_changed_trip_is_rejected_before_model(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-02'}).raise_for_status()
    item = line('已改期的门票', 100, usage_start='2026-11-01', usage_end='2026-11-01')
    current = save_items(client, trip_id, [item], 100).json()
    assert current['planning_blockers'] and current['categories'][0]['applicability'] == 'outside_range'
    before = snapshot(client, trip_id)
    planner = AsyncMock();monkeypatch.setattr(routes, 'plan_trip', planner)
    result = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': current['state_token']})
    assert result.status_code == 422 and snapshot(client, trip_id) == before
    planner.assert_not_awaited()


@pytest.mark.asyncio
async def test_line_labels_citations_and_notes_are_not_sent_to_model(base_request: TravelRequest) -> None:
    import json
    import httpx
    from app.core.config import Settings
    from app.schemas.budget import BudgetAmounts
    from app.services.llm.service import LLMService
    from app.services.planner.budget_allocation import allocate_budget
    from tests.conftest import make_place
    from tests.test_llm_service import _completion, _valid_draft_payload
    record = BudgetEvidenceRecord(**source([line('private-line-label', 100, source_url='https://example.com/private-child-quote', note='private-item-note')]), recorded_at=datetime.now(timezone.utc))
    context = allocate_budget(base_request, BudgetAmounts(activities=100), currency='CNY', revision=1, evidence={'activities': record})
    captured: list[str] = []
    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request.content.decode())
        return httpx.Response(200, json=_completion(json.dumps(_valid_draft_payload())))
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as transport:
        service = LLMService(Settings(deepseek_api_key='test-only'), client=transport)
        await service.select_places(request=base_request, candidates=[make_place(poi_id='P1', name='测试')], budget_context=context)
    assert all(value not in captured[0] for value in ['private-line-label', 'private-child-quote', 'private-item-note'])
    assert 'activity_limit' in captured[0]
