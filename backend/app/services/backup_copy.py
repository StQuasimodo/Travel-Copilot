"""导入副本降级外部声明，保留计划与手工历史，不执行文件中的操作。"""
from dataclasses import replace
from uuid import uuid4

from app.schemas.backup import BackupData
from app.schemas.enums import Confidence, CostSource, DataSource
from app.schemas.plan import DegradedFeature, Itinerary, UsageSummary, ValidationIssue
from app.schemas.travel import TravelRequest
from app.services.planner.editor import _recompute_summaries
from app.services.planner.normalize import normalize_request
from app.services.planner.pipeline import PlanResult
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.validators import PlanValidator

NOTICE = DegradedFeature(feature='backup_imported', reason='此行程从备份文件导入，文件内的外部数据声明尚未重新核实。',
    hint='安排及手工记录保留；地点、路线、营业和报价需重新核实，人工核对与完成需重新确认。')


def sanitize_itinerary(itinerary: Itinerary, trip_id: str, currency: str) -> Itinerary:
    itinerary = itinerary.model_copy(deep=True)
    itinerary.trip_id = trip_id
    for day in itinerary.days:
        for activity in day.activities:
            activity.reason_source = DataSource.BACKUP
            if activity.cost.amount is not None:
                activity.cost.source = CostSource.BACKUP
            if activity.place:
                place = activity.place
                if place.source is not DataSource.FIXTURE:
                    place.source = DataSource.BACKUP
                place.confidence = Confidence.UNKNOWN
                place.photo_urls = []
                if place.ticket.amount is not None:
                    place.ticket.source = CostSource.BACKUP
                if place.opening_hours:
                    place.opening_hours.verified = False
                    place.opening_hours.source = DataSource.BACKUP
            if activity.transit_from_previous:
                leg = activity.transit_from_previous
                leg.verified = False
                leg.confidence, leg.source = Confidence.UNKNOWN, DataSource.BACKUP
                leg.duration_minutes = leg.distance_meters = None
                leg.polyline = []
                leg.error_code = 'BACKUP_UNVERIFIED'
            for evidence in activity.evidence:
                evidence.source = DataSource.FIXTURE if evidence.is_sample_data else DataSource.BACKUP
                evidence.evidence_count = 0
                evidence.source_label = '备份文件 · 未重新核实'
    return _recompute_summaries(itinerary, currency)


def validate_plan(itinerary: Itinerary, request: TravelRequest) -> list[ValidationIssue]:
    constraints = normalize_request(itinerary.trip_id, request)
    places = [activity.place for day in itinerary.days for activity in day.activities if activity.place]
    constraints = replace(constraints, must_visit_poi_ids=tuple(
        place.provider_place_id if (place := resolve_named_place(name, places)) else '' for name in constraints.must_visit_names))
    return PlanValidator(constraints=constraints).run(days=[(day.day_index, day.activities,
        [activity.transit_from_previous for activity in day.activities if activity.transit_from_previous]) for day in itinerary.days])


def prepare_copy(original: BackupData, trip_id: str) -> tuple[BackupData, PlanResult, dict[str, str]]:
    data = original.model_copy(deep=True)
    data.itinerary = sanitize_itinerary(data.itinerary, trip_id, data.request.currency)
    for version in data.versions:
        snapshot = version.snapshot
        snapshot.itinerary = sanitize_itinerary(snapshot.itinerary, trip_id, snapshot.request.currency)
        snapshot.issues = validate_plan(snapshot.itinerary, snapshot.request)
        snapshot.degraded = [NOTICE.model_copy(deep=True)]
        # 保留历史分项计数，但不把文件中的统计当成本机本次导入的调用。
        snapshot.usage.cost_note = '历史用量来自备份文件、未独立核验；本次导入未调用外部服务。'
        version.issue_count = len(snapshot.issues)
    id_map: dict[str, str] = {}
    for records in (data.expenses, data.reservations):
        for entry in records:
            identity = uuid4().hex
            id_map[entry.id], entry.id = identity, identity
    result = PlanResult(itinerary=data.itinerary, issues=validate_plan(data.itinerary, data.request),
        degraded=[NOTICE.model_copy(deep=True)], usage=UsageSummary(cost_note='备份导入仅做本地校验，未调用外部服务。'),
        planning_budget=data.versions[-1].snapshot.planning_budget if data.versions else None,
        is_sample_notes=any(evidence.is_sample_data for day in data.itinerary.days for activity in day.activities for evidence in activity.evidence))
    return data, result, id_map
