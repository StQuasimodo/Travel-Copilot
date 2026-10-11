"""演示数据种子脚本（开发工具，不属于应用运行时）。

存在的理由：没有配置 DeepSeek 与地图 Key 时，行程工作台只能看到空状态，
无法验证地图渲染、时间轴、地点卡片这些界面是否真的工作。
本脚本用**明确标注为示例数据**的地点生成一份行程，让 UI 可以在零凭证下被验证。

⚠ 诚实性约束（见 AGENTS.md §3.5）：
- 这里的地点**不是**地图服务检索结果，因此 provider 标为 NONE、confidence 标为 UNKNOWN、
  category 标为「演示数据」；
- 路线耗时**不是**真实路径规划结果，因此 verified=False 且不带任何耗时，
  由前端画明确标注的示意连线；
- 这些标记会一路带到界面上，用户不会把它们误认为真实检索数据。

用法：
    python seed_demo.py            # 创建一份 3 天演示行程并打印 trip id
    python seed_demo.py --days 2
"""

from __future__ import annotations

import argparse
from datetime import date, timedelta

from app.core.logging import configure_logging
from app.db.session import init_db, session_scope
from app.repositories import trips as trips_repository
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    CostSource,
    DataSource,
    Interest,
    Pace,
    PlanTrigger,
    WalkingTolerance,
)
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import Activity, CostEstimate, DayPlan, DaySummary, GeoPoint, Place, RouteLeg
from app.schemas.plan import Itinerary, UsageSummary
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import PlanResult

# 杭州的真实坐标（GCJ-02，与高德坐标系一致），便于验证坐标转换是否正确工作
DEMO_PLACES: tuple[tuple[str, str, ActivityKind, float, float, int], ...] = (
    ("demo-westlake", "西湖（演示数据）", ActivityKind.SIGHTSEEING, 120.1490, 30.2460, 120),
    ("demo-lingyin", "灵隐寺（演示数据）", ActivityKind.SIGHTSEEING, 120.1010, 30.2410, 120),
    ("demo-hefang", "河坊街（演示数据）", ActivityKind.SHOPPING, 120.1720, 30.2420, 90),
    ("demo-longjing", "龙井茶园（演示数据）", ActivityKind.SIGHTSEEING, 120.1180, 30.2210, 90),
    ("demo-leifeng", "雷峰塔（演示数据）", ActivityKind.SIGHTSEEING, 120.1490, 30.2320, 75),
    ("demo-xixi", "西溪湿地（演示数据）", ActivityKind.NATURE if hasattr(ActivityKind, "NATURE") else ActivityKind.SIGHTSEEING, 120.0680, 30.2680, 150),
)

DEMO_MEALS: tuple[tuple[str, str, float, float], ...] = (
    ("demo-lunch-1", "楼外楼（演示数据）", 120.1470, 30.2500),
    ("demo-lunch-2", "知味观（演示数据）", 120.1700, 30.2450),
)


def _demo_place(
    poi_id: str, name: str, kind: ActivityKind, lng: float, lat: float, cost: float | None = None
) -> Place:
    return Place(
        provider=MapProviderId.NONE,
        coordinate_system=CoordSystem.GCJ02,
        provider_place_id=poi_id,
        name=name,
        kind=kind,
        category="演示数据（非地图检索结果）",
        location=GeoPoint(lng=lng, lat=lat),
        address="演示地址，非真实门牌",
        city="杭州市",
        rating=None,
        ticket=CostEstimate(
            amount=cost,
            source=CostSource.RULE if cost is not None else CostSource.UNKNOWN,
            note="演示用的规则估算金额" if cost is not None else None,
        ),
        source=DataSource.FIXTURE,
        confidence=Confidence.UNKNOWN,
        fetched_at=__import__("datetime").datetime.now(__import__("datetime").timezone.utc),
        raw_tags=["demo"],
    )


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def build_demo_itinerary(trip_id: str, request: TravelRequest, days_count: int) -> PlanResult:
    days: list[DayPlan] = []
    cursor_by_day: list[int] = []
    place_index = 0

    for day_index in range(days_count):
        activities: list[Activity] = []
        cursor = 9 * 60
        cursor_by_day.append(cursor)

        # 每天 2 个地点 + 一顿午餐，保证地图上有多个点、能看到示意连线
        for _ in range(2):
            if place_index >= len(DEMO_PLACES):
                break
            poi_id, name, kind, lng, lat, duration = DEMO_PLACES[place_index]
            place = _demo_place(poi_id, name, kind, lng, lat)
            activities.append(
                Activity(
                    key=poi_id,
                    day_index=day_index,
                    order_index=len(activities),
                    kind=kind,
                    title=name,
                    place=place,
                    start_time=_clock(cursor),
                    end_time=_clock(cursor + duration),
                    duration_minutes=duration,
                    reason="演示数据：用于在没有 API Key 的情况下验证界面与地图渲染。",
                    reason_source=DataSource.FIXTURE,
                    tips=["这是演示数据，不是地图检索结果。"],
                    cost=place.ticket,
                )
            )
            cursor += duration
            place_index += 1

        lunch_id, lunch_name, lunch_lng, lunch_lat = DEMO_MEALS[day_index % len(DEMO_MEALS)]
        lunch_place = _demo_place(lunch_id, lunch_name, ActivityKind.MEAL, lunch_lng, lunch_lat, 80)
        activities.append(
            Activity(
                key=f"{lunch_id}-{day_index}",
                day_index=day_index,
                order_index=len(activities),
                kind=ActivityKind.MEAL,
                title=lunch_name,
                place=lunch_place,
                start_time=_clock(cursor),
                end_time=_clock(cursor + 60),
                duration_minutes=60,
                reason="演示数据：午餐安排。",
                reason_source=DataSource.FIXTURE,
                cost=lunch_place.ticket,
            )
        )
        cursor += 60

        days.append(
            DayPlan(
                day_index=day_index,
                date=(request.start_date + timedelta(days=day_index)).isoformat(),
                title=f"第 {day_index + 1} 天 · {request.destination}（演示数据）",
                theme="演示行程",
                activities=activities,
                summary=DaySummary(
                    total_activity_minutes=sum(a.duration_minutes for a in activities),
                    total_transit_minutes=0,
                    estimated_cost=sum(
                        a.cost.amount for a in activities if a.cost.amount is not None
                    )
                    or None,
                    estimated_walking_meters=None,
                    activity_count=len(activities),
                    start_time=activities[0].start_time if activities else None,
                    end_time=activities[-1].end_time if activities else None,
                ),
            )
        )

    itinerary = Itinerary(
        trip_id=trip_id,
        destination=request.destination,
        start_date=request.start_date.isoformat(),
        end_date=(request.start_date + timedelta(days=days_count - 1)).isoformat(),
        duration_days=days_count,
        days=days,
        overall_advice=(
            "这是**演示行程**：地点、时间与费用均为示例数据，不是地图服务检索结果，"
            "也没有真实路径规划耗时。配置地图与模型 API Key 后可生成真实行程。"
        ),
    )

    # 不产生任何外部调用，因此用量为空，并明确说明原因
    return PlanResult(
        itinerary=itinerary,
        issues=[],
        usage=UsageSummary(
            records=[],
            total_tokens=0,
            total_llm_calls=0,
            total_map_calls=0,
            total_duration_ms=0.0,
            cost_note="演示数据：未调用任何外部接口，因此没有 Token 与地图调用消耗。",
        ),
        degraded=[],
        model=None,
        duration_ms=0.0,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="生成一份明确标注的演示行程")
    parser.add_argument("--days", type=int, default=3, help="行程天数（1-14）")
    parser.add_argument("--destination", default="杭州", help="目的地名称")
    args = parser.parse_args()

    configure_logging()
    init_db()

    request = TravelRequest(
        destination=args.destination,
        start_date=date.today() + timedelta(days=1),
        duration_days=max(1, min(args.days, 14)),
        adults=2,
        interests=[Interest.HISTORY_CULTURE, Interest.NATURE, Interest.FOOD],
        pace=Pace.MODERATE,
        walking_tolerance=WalkingTolerance.MEDIUM,
        wake_up_time=__import__("datetime").time(9, 0),
        notes="演示数据，用于在无 API Key 时验证界面。",
    )

    with session_scope() as session:
        trip = trips_repository.create_trip(session, request)
        result = build_demo_itinerary(trip.id, request, request.resolved_days)
        trips_repository.save_plan(
            session, trip=trip, result=result, trigger=PlanTrigger.INITIAL
        )
        trip_id = trip.id

    print(f"演示行程已创建：{trip_id}")
    print(f"访问地址：http://localhost:3000/trips/{trip_id}")
    print("提示：行程中的地点为演示数据，界面上会明确标注。")


if __name__ == "__main__":
    main()
