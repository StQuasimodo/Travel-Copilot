"""从已保存契约生成核对项，不查询外部服务、不解析自由文本作预约事实。"""
import hashlib
import json

from app.schemas.budget import BudgetReport
from app.schemas.enums import ActivityKind, IssueSeverity
from app.schemas.place import Activity, DayPlan, Place
from app.schemas.plan import TripDetail
from app.schemas.preflight import Category, PreflightItem


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def item(category: Category, identity: str, title: str, message: str, *,
         day_index: int | None = None, activity_key: str | None = None,
         conflict: bool = False, known: bool = False, severity: IssueSeverity = IssueSeverity.WARNING) -> PreflightItem:
    return PreflightItem(key=digest([category, day_index, identity]), category=category, title=title,
        message=message, day_index=day_index, activity_key=activity_key, severity=severity,
        factual_status='conflict' if conflict else 'reference' if known else 'unknown')


def place_items(activity: Activity, day: DayPlan) -> list[PreflightItem]:
    place = activity.place
    if place is None:
        return []
    identity = activity.key
    common = {'day_index': day.day_index, 'activity_key': activity.key}
    result: list[PreflightItem] = []
    if place.provider.value == 'none' or place.source.value == 'fixture' or place.confidence.value != 'verified':
        result.append(item('places', identity, f'核对地点来源 · {activity.title}',
            '地点为示例或来源未核实，不能据此确认真实地点可到达；请核实名称、地址与入口。', **common))
    hours = place.opening_hours
    known = bool(place.provider.value != 'none' and place.source.value != 'fixture'
        and hours and hours.verified and hours.open_time and hours.close_time)
    result.append(item('opening', identity, f'核对营业与入场时段 · {activity.title}',
        '来源有已核实的营业时段记录，仍需按实际出行日确认临时调整和最晚入场。' if known else
        '缺少已核实的完整营业时段，请按出行日确认开放日、营业时间和最晚入场。', known=known, **common))
    if activity.kind is ActivityKind.SIGHTSEEING:
        result.append(item('reservation', identity, f'核对预约与入场要求 · {activity.title}',
            '系统未接入场所预约核验，不推断需要预约或已经预约；手工记录只表示用户自报，请向场所核实是否预约、证件及入场要求。', **common))
    return result


def route_item(activity: Activity, previous: Place | None, day: DayPlan) -> PreflightItem | None:
    leg = activity.transit_from_previous
    changed_place = previous and activity.place and previous.ref != activity.place.ref
    if leg is None and not changed_place:
        return None
    known = bool(leg and leg.provider.value != 'none' and leg.source.value != 'fixture'
        and leg.verified and leg.duration_minutes is not None and leg.distance_meters is not None)
    return item('routes', activity.key, f'核对到达路段 · {activity.title}',
        '已保存可核实的路径耗时和距离，仍需确认出行日运营、换乘与临时调整。' if known else
        '路径未保存或耗时、距离未完整核实；请确认实际路线，不将未知当作零通勤。',
        day_index=day.day_index, activity_key=activity.key, known=known)


def budget_items(budget: BudgetReport) -> list[PreflightItem]:
    result = []
    for category in budget.categories:
        if not category.included:
            continue
        known = category.amount is not None
        message = '已填报该类别总额，仍需核对计价单位、人数和适用期；用户填写不代表独立核价。' if known else (
            '存在未报价明细，分类总额未知；已知小计不代表全部支出。' if category.line_items_complete is False else
            '尚未填报同币种的分类总额，缺项不能当作零支出。')
        if category.applicability == 'outside_range':
            message += ' 当前填报的适用日期不覆盖行程，请处理日期冲突。'
        result.append(item('budget', category.category, f'核对分类费用 · {category.label}', message,
            known=known, conflict=category.applicability == 'outside_range'))
    if budget.saved_currency and budget.saved_currency.upper() != budget.currency:
        result.append(item('budget', 'currency', '核对费用币种', '已保存费用与当前预算币种不同，尚未换汇。', conflict=True))
    if budget.excess is not None and budget.excess > 0:
        result.append(item('budget', 'excess', '处理已知费用超预算', '当前已知费用已超出总预算，勾选不解除预算冲突。', conflict=True))
    for index, message in enumerate(budget.planning_blockers):
        result.append(item('budget', f'blocker:{index}', '处理费用适用日期冲突', message, conflict=True))
    return result


def build_items(detail: TripDetail, budget: BudgetReport) -> list[PreflightItem]:
    if detail.plan_version == 0 or not any(day.activities for day in detail.itinerary.days):
        return []
    dated = detail.request.start_date is not None and all(day.date for day in detail.itinerary.days)
    result = [item('dates', 'dates', '核对出行日期',
        '已保存具体日期，请确认日期与个人安排一致；节假日及临时调整仍需核实。' if dated else
        '具体日期尚未确定，无法核实当日开放、预约和运营限制。', known=dated),
        item('routes', 'arrival-return', '核对往返与住宿衔接',
        '清单只读取已保存的活动间及已有住宿路段，不代表已核实跨城往返、车票或住宿订单，请另外确认。')]
    for day in detail.itinerary.days:
        previous: Place | None = None
        for activity in day.activities:
            result.extend(place_items(activity, day))
            route = route_item(activity, previous, day)
            if route:
                result.append(route)
            if activity.place:
                previous = activity.place
    result.extend(budget_items(budget))
    for index, issue in enumerate(detail.issues):
        result.append(item('issues', str(index), '处理行程规则提示', issue.message + (f' 建议：{issue.suggestion}' if issue.suggestion else ''),
            day_index=issue.day_index, activity_key=issue.activity_key, conflict=issue.severity is not IssueSeverity.INFO,
            known=issue.severity is IssueSeverity.INFO, severity=issue.severity))
    return result
