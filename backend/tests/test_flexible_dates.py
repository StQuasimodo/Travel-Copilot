"""日期未定贯穿输入、排程、保存、编辑；迁移必须保留旧数据及外键。"""
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateTable

from app.core.config import Settings
from app.db.models import Base, Trip, Day, Activity
from app.db.session import _migrate_optional_dates, get_session_factory
from app.repositories import trips as repository
from app.schemas.enums import PlanTrigger
from app.schemas.travel import TravelRequest
from app.services.llm.prompts import _constraints_payload
from app.services.planner.pipeline import plan_trip
from tests.test_pipeline import StubLLM, StubAmap, _catalog, _draft


def request() -> TravelRequest:
    return TravelRequest(destination='杭州', duration_days=2, interests=['food'])


def test_duration_only_does_not_invent_dates() -> None:
    spec = request()
    assert spec.start_date is None and spec.resolved_end_date is None
    assert spec.resolved_days == 2
    assert _constraints_payload(spec)['start_date'] is None
    assert _constraints_payload(spec)['dates_confirmed'] is False


@pytest.mark.parametrize('fields', [{}, {'end_date': '2026-11-03'},
                                  {'duration_days': 0}, {'duration_days': 15}])
def test_incomplete_or_invalid_duration_rejected(fields: dict) -> None:
    with pytest.raises(ValidationError):
        TravelRequest(destination='杭州', interests=['food'], **fields)


@pytest.mark.asyncio
async def test_relative_planning_persistence_and_local_edit(client: TestClient) -> None:
    spec = request()
    created = client.post('/api/trips', json={'request': spec.model_dump(mode='json')})
    assert created.status_code == 201, created.text
    trip_id = created.json()['summary']['id']
    result = await plan_trip(trip_id=trip_id, request=spec,
                             llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 1)])),
                             amap=StubAmap(places=_catalog()), settings=Settings(plan_rate_limit_seconds=0))
    assert result.itinerary.start_date is None and result.itinerary.end_date is None
    assert [day.date for day in result.itinerary.days] == [None, None]
    assert any(item.feature == 'dates_unconfirmed' for item in result.degraded)
    with get_session_factory()() as session:
        trip = repository.get_trip(session, trip_id)
        repository.save_plan(session, trip=trip, result=result, trigger=PlanTrigger.INITIAL)
        session.commit()
    restored = client.get(f'/api/trips/{trip_id}').json()
    assert restored['summary']['start_date'] is None and restored['summary']['end_date'] is None
    assert restored['itinerary']['days'][1]['day_index'] == 1
    edited = client.post(f'/api/trips/{trip_id}/activities/P1/delete')
    assert edited.status_code == 200, edited.text
    assert all(day['date'] is None for day in edited.json()['detail']['itinerary']['days'])
    assert any(item['feature'] == 'dates_unconfirmed' for item in edited.json()['detail']['degraded'])
    assert client.get('/api/trips').status_code == 200


def old_engine(tmp_path: Path):
    engine = create_engine(f'sqlite:///{tmp_path / "old.db"}')
    with engine.begin() as connection:
        connection.exec_driver_sql('PRAGMA foreign_keys=ON')
        for table in Base.metadata.sorted_tables:
            ddl = str(CreateTable(table).compile(engine))
            if table.name == 'trips':
                ddl = ddl.replace('start_date DATE', 'start_date DATE NOT NULL').replace('end_date DATE', 'end_date DATE NOT NULL')
            if table.name == 'days':
                ddl = ddl.replace('date DATE', 'date DATE NOT NULL')
            connection.exec_driver_sql(ddl)
    with Session(engine) as session:
        trip = Trip(id='old', destination='杭州', start_date=date(2026, 11, 1),
                    end_date=date(2026, 11, 2), duration_days=2, total_budget=1234)
        session.add(trip)
        day = Day(trip_id='old', day_index=0, date=date(2026, 11, 1), title='旧行程')
        session.add(day)
        session.flush()
        session.add(Activity(day_id=day.id, activity_key='meal', order_index=0, kind='meal',
                             title='旧午餐', start_time='12:00', end_time='13:00', duration_minutes=60))
        session.commit()
    return engine


def test_nullable_migration_preserves_data_foreign_keys_and_is_repeatable(tmp_path: Path) -> None:
    engine = old_engine(tmp_path)
    _migrate_optional_dates(engine)
    _migrate_optional_dates(engine)
    with engine.begin() as connection:
        assert connection.exec_driver_sql('PRAGMA foreign_key_check').fetchall() == []
        assert connection.exec_driver_sql("SELECT destination, total_budget FROM trips WHERE id='old'").one() == ('杭州', 1234)
        assert connection.exec_driver_sql('SELECT date FROM days').scalar_one() == '2026-11-01'
        assert connection.exec_driver_sql('SELECT title FROM activities').scalar_one() == '旧午餐'
        assert connection.exec_driver_sql('PRAGMA foreign_keys').scalar_one() == 1
        connection.exec_driver_sql("UPDATE trips SET start_date=NULL, end_date=NULL WHERE id='old'")
        connection.exec_driver_sql('UPDATE days SET date=NULL')
        assert connection.exec_driver_sql('PRAGMA foreign_key_check').fetchall() == []
    engine.dispose()


def test_unknown_legacy_columns_block_migration_without_data_loss(tmp_path: Path) -> None:
    engine = old_engine(tmp_path)
    with engine.begin() as connection:
        connection.exec_driver_sql('ALTER TABLE trips ADD COLUMN user_note TEXT')
        connection.exec_driver_sql("UPDATE trips SET user_note='保留自定义数据'")
    with pytest.raises(RuntimeError, match='未知列'):
        _migrate_optional_dates(engine)
    with engine.connect() as connection:
        assert connection.exec_driver_sql('SELECT user_note FROM trips').scalar_one() == '保留自定义数据'
        assert connection.exec_driver_sql('SELECT title FROM activities').scalar_one() == '旧午餐'
    engine.dispose()


def test_interrupted_migration_preserves_data_and_can_resume(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.db import session as database
    engine = old_engine(tmp_path)
    rebuild = database._rebuild_table
    def interrupt(connection, table: str, model_table) -> None:
        if table == 'days':
            raise RuntimeError('模拟中断')
        rebuild(connection, table, model_table)
    with monkeypatch.context() as context:
        context.setattr(database, '_rebuild_table', interrupt)
        with pytest.raises(RuntimeError, match='模拟中断'):
            _migrate_optional_dates(engine)
    with engine.connect() as connection:
        assert connection.exec_driver_sql('PRAGMA foreign_keys').scalar_one() == 1
        assert connection.exec_driver_sql('SELECT title FROM activities').scalar_one() == '旧午餐'
        assert connection.exec_driver_sql('PRAGMA foreign_key_check').fetchall() == []
    _migrate_optional_dates(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql('UPDATE days SET date=NULL')
        assert connection.exec_driver_sql('SELECT total_budget FROM trips').scalar_one() == 1234
    engine.dispose()
