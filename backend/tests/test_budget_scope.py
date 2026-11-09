"""预算口径验收：输入、持久化、提示词和超支判定使用相同总金额。"""
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine

from app.db.session import _ensure_trip_preference_columns
from app.schemas.enums import ActivityKind, CostSource
from app.schemas.place import CostEstimate
from app.schemas.travel import TravelRequest
from app.services.llm.prompts import _constraints_payload
from app.services.planner.normalize import normalize_request
from app.services.planner.validators import PlanValidator
from tests.conftest import make_activity


def spec(**updates: Any) -> TravelRequest:
    return TravelRequest(destination='杭州', start_date=date(2026, 11, 1),
                         duration_days=1, interests=['food'], **updates)


@pytest.mark.parametrize('adults,children,total', [(1, 0, 500), (2, 0, 1000), (2, 1, 1500)])
def test_per_person_total_tracks_all_travelers(adults: int, children: int, total: int) -> None:
    request = spec(adults=adults, children=children, budget_scope='per_person', budget_per_person=500)
    assert request.total_budget == total
    assert request.budget_mode.value == 'specified'
    assert TravelRequest.model_validate(request.model_dump()).total_budget == total
    payload = _constraints_payload(request)
    assert payload['total_budget'] == total
    assert payload['budget_per_person'] == 500
    assert payload['budget_traveler_count'] == adults + children


def test_total_budget_is_not_multiplied() -> None:
    request = spec(adults=3, total_budget=500)
    assert request.total_budget == 500
    assert request.budget_scope.value == 'total'


@pytest.mark.parametrize('mode', ['unknown', 'unlimited'])
def test_no_amount_stays_unknown_or_unlimited(mode: str) -> None:
    request = spec(budget_scope='per_person', budget_mode=mode)
    assert request.budget_per_person is None and request.total_budget is None
    assert request.budget_mode.value == mode


@pytest.mark.parametrize('values', [
    {'budget_scope': 'per_person', 'budget_mode': 'specified'},
    {'budget_scope': 'per_person', 'total_budget': 500},
    {'budget_scope': 'per_person', 'budget_per_person': 500, 'total_budget': 999, 'adults': 2},
    {'budget_scope': 'total', 'budget_per_person': 500},
    {'budget_scope': 'per_person', 'budget_per_person': 500_001, 'adults': 2},
    {'budget_scope': 'per_person', 'budget_per_person': 0.001},
])
def test_ambiguous_or_invalid_amounts_are_rejected(values: dict) -> None:
    with pytest.raises(ValidationError):
        spec(**values)


def test_cents_are_not_lost_when_converting() -> None:
    assert spec(adults=3, budget_scope='per_person', budget_per_person=0.1).total_budget == 0.3


def test_budget_validator_compares_group_cost_to_converted_total() -> None:
    activity = make_activity(key='meal', title='餐饮合计', kind=ActivityKind.MEAL,
                             cost=CostEstimate(amount=800, source=CostSource.RULE))
    request = spec(adults=2, budget_scope='per_person', budget_per_person=500)
    issues = PlanValidator(constraints=normalize_request('budget', request)).run(days=[(0, [activity], [])])
    assert not any(issue.code.value == 'BUDGET_EXCEEDED' for issue in issues)
    total_request = spec(adults=2, total_budget=500)
    issues = PlanValidator(constraints=normalize_request('budget', total_request)).run(days=[(0, [activity], [])])
    assert any(issue.code.value == 'BUDGET_EXCEEDED' for issue in issues)


def test_api_readback_and_summary_keep_budget_basis(client: TestClient) -> None:
    request = spec(adults=2, children=1, budget_scope='per_person', budget_per_person=500)
    created = client.post('/api/trips', json={'request': request.model_dump(mode='json')})
    assert created.status_code == 201, created.text
    trip_id = created.json()['summary']['id']
    restored = client.get(f'/api/trips/{trip_id}').json()
    assert restored['request']['budget_scope'] == 'per_person'
    assert restored['request']['budget_per_person'] == 500
    assert restored['summary']['total_budget'] == 1500


def test_old_database_gets_total_default_without_changing_existing_data(tmp_path: Path) -> None:
    engine = create_engine(f'sqlite:///{tmp_path / "old.db"}')
    with engine.begin() as connection:
        connection.exec_driver_sql('CREATE TABLE trip_preferences (id INTEGER PRIMARY KEY, notes TEXT)')
        connection.exec_driver_sql("INSERT INTO trip_preferences (id, notes) VALUES (1, '保留旧需求')")
    _ensure_trip_preference_columns(engine)
    _ensure_trip_preference_columns(engine)
    with engine.connect() as connection:
        row = connection.exec_driver_sql('SELECT notes, budget_scope, budget_per_person FROM trip_preferences').one()
        assert tuple(row) == ('保留旧需求', 'total', None)
    engine.dispose()


def test_total_budget_override_explicitly_switches_basis(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import AsyncMock
    from app.api.dependencies import get_planner_map_tools
    from tests.test_pipeline import StubAmap, _catalog
    from app.api.routes import trips as routes
    from app.core.config import Settings
    from app.schemas.plan import Itinerary, UsageSummary
    from app.services.planner.pipeline import PlanResult
    request = spec(adults=2, budget_scope='per_person', budget_per_person=500)
    created = client.post('/api/trips', json={'request': request.model_dump(mode='json')}).json()
    trip_id = created['summary']['id']
    result = PlanResult(itinerary=Itinerary(trip_id=trip_id, destination='杭州', start_date='2026-11-01',
                                           end_date='2026-11-01', duration_days=1),
                        issues=[], usage=UsageSummary())
    client.app.dependency_overrides[get_planner_map_tools] = lambda: StubAmap(places=_catalog())
    planning = AsyncMock(return_value=result)
    monkeypatch.setattr(routes, 'plan_trip', planning)
    monkeypatch.setattr(routes, 'get_settings', lambda: Settings(
        deepseek_api_key='test', amap_web_service_key='test', plan_rate_limit_seconds=0))
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'total_budget': 300}})
    assert response.status_code == 200, response.text
    passed = planning.call_args.kwargs['request']
    assert passed.total_budget == 300 and passed.budget_per_person is None
    assert passed.budget_scope.value == 'total'
    restored = client.get(f'/api/trips/{trip_id}').json()['request']
    assert restored['budget_scope'] == 'total' and restored['total_budget'] == 300
