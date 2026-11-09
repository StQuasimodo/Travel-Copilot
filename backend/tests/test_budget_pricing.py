"""明确计价口径与整趟适用日期；所有 API 用隔离数据库和外部服务替身。"""
from datetime import date, datetime, timezone
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.routes import trips as routes
from app.schemas.budget_evidence import BudgetEvidenceRecord, BudgetPricing
from app.schemas.travel import TravelRequest
from app.services.planner.budget_evidence import applicability, planning_blockers
from tests.test_budget_provenance import SOURCE, evidence, read, save
from tests.test_replan_requirements import PlannedTrip, planned, snapshot

RATE = {'unit': 'person', 'unit_price': 100, 'quantity': 2}
PRICED_SOURCE = {**SOURCE, 'pricing': RATE, 'valid_from': '2026-11-01', 'valid_until': '2026-11-03'}


@pytest.mark.parametrize(('price', 'quantity', 'expected'), [(0.01, 0.5, '0.01'), (100.01, 1.5, '150.02'), (0, 3, '0.00'), (100, 10000, '1000000.00')])
def test_decimal_product_rounds_half_up_once(price: float, quantity: float, expected: str) -> None:
    assert str(BudgetPricing(unit='item', unit_price=price, quantity=quantity).total()) == expected


@pytest.mark.parametrize('changes', [
    {'unit': 'unknown'}, {'unit_price': -1}, {'unit_price': True}, {'unit_price': '10'},
    {'quantity': 0}, {'quantity': True}, {'quantity': 10000.01}, {'quantity': 1.001},
    {'unit_price': 1000000, 'quantity': 2}, {'total': 200},
])
def test_invalid_or_unbounded_pricing_is_rejected(changes: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        BudgetPricing.model_validate({**RATE, **changes})


@pytest.mark.parametrize(('valid_from', 'valid_until', 'start', 'status'), [
    (None, None, '2026-11-01', 'unknown'),
    ('2026-11-01', '2026-11-03', None, 'travel_dates_unknown'),
    ('2026-11-01', '2026-11-03', '2026-11-01', 'within_range'),
    ('2026-11-02', '2026-11-03', '2026-11-01', 'outside_range'),
    ('2026-11-01', '2026-11-02', '2026-11-01', 'outside_range'),
    (None, '2026-11-03', '2026-11-01', 'partial_range'),
    ('2026-11-01', None, '2026-11-01', 'partial_range'),
    (None, '2026-10-31', '2026-11-01', 'outside_range'),
])
def test_applicability_uses_whole_trip_inclusive_boundaries(
    valid_from: str | None, valid_until: str | None, start: str | None, status: str,
) -> None:
    request = TravelRequest(destination='杭州', interests=['food'], start_date=date.fromisoformat(start) if start else None, duration_days=3)
    source = BudgetEvidenceRecord(**{**SOURCE, 'valid_from': valid_from, 'valid_until': valid_until}, recorded_at=datetime.now(timezone.utc))
    assert applicability(source, request) == status


def test_pricing_and_dates_round_trip_noop_and_snapshot(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    saved = save(client, trip_id, read(client, trip_id), evidence={'activities': PRICED_SOURCE}).json()
    assert evidence(saved)['pricing'] == RATE
    assert saved['categories'][0]['applicability'] == 'travel_dates_unknown'
    assert saved['planning_blockers'] == []
    repeated = save(client, trip_id, saved, evidence={'activities': PRICED_SOURCE})
    assert repeated.json() == saved
    response = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': saved['state_token']})
    assert response.status_code == 200, response.text
    context = response.json()['detail']['planning_budget']
    assert context['evidence']['activities']['pricing'] == RATE
    save(client, trip_id, read(client, trip_id), evidence={}).raise_for_status()
    assert client.get(f'/api/trips/{trip_id}/versions/2').json()['planning_budget'] == context


@pytest.mark.parametrize('source', [
    {**PRICED_SOURCE, 'pricing': {**RATE, 'quantity': 3}},
    {**PRICED_SOURCE, 'valid_from': '2026-11-04'},
    {**PRICED_SOURCE, 'valid_from': '2026-02-30'},
    {**PRICED_SOURCE, 'valid_until': '2026-11-03T00:00:00Z'},
])
def test_mismatched_total_and_invalid_dates_leave_state_unchanged(client: TestClient, planned: PlannedTrip, source: dict[str, Any]) -> None:
    trip_id, _ = planned
    before = read(client, trip_id)
    response = save(client, trip_id, before, evidence={'activities': source})
    assert response.status_code == 422, response.text
    assert read(client, trip_id) == before


def test_changed_dates_block_only_explicit_budget_planning_before_model_calls(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, _ = planned
    save(client, trip_id, read(client, trip_id), evidence={'activities': PRICED_SOURCE}).raise_for_status()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    covered = read(client, trip_id)
    assert covered['categories'][0]['applicability'] == 'within_range' and not covered['planning_blockers']
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-04'}).raise_for_status()
    outside = read(client, trip_id)
    assert outside['categories'][0]['applicability'] == 'outside_range' and outside['planning_blockers']
    assert outside['state_token'] != covered['state_token']
    before = snapshot(client, trip_id)
    actual_planner = routes.plan_trip
    planner = AsyncMock()
    monkeypatch.setattr(routes, 'plan_trip', planner)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'use_budget_estimates': True, 'budget_state_token': outside['state_token']})
    assert response.status_code == 422 and response.json()['error']['details']['planning_blockers']
    planner.assert_not_awaited()
    assert snapshot(client, trip_id) == before
    monkeypatch.setattr(routes, 'plan_trip', actual_planner)
    ordinary = client.post(f'/api/trips/{trip_id}/plan', json={})
    assert ordinary.status_code == 200, ordinary.text


def test_excluded_categories_do_not_block_and_check_date_is_not_validity() -> None:
    request = TravelRequest(destination='杭州', interests=['food'], start_date=date(2026, 11, 4), duration_days=1, budget_includes_lodging=False)
    source = BudgetEvidenceRecord(**PRICED_SOURCE, recorded_at=datetime.now(timezone.utc))
    assert planning_blockers({'lodging': source}, request) == []
    assert len(planning_blockers({'activities': source}, request)) == 1
    no_range = BudgetEvidenceRecord(**SOURCE, recorded_at=datetime.now(timezone.utc))
    assert applicability(no_range, request) == 'unknown'


def test_zero_total_can_have_explicit_zero_price(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    response = save(client, trip_id, read(client, trip_id), amounts={'activities': 0},
        evidence={'activities': {**SOURCE, 'pricing': {**RATE, 'unit_price': 0}}})
    assert response.status_code == 200, response.text
    assert evidence(response.json())['pricing']['unit_price'] == 0
