"""规划流水线：把用户需求变成一份经过校验的结构化行程。

这是规划的唯一入口（见 docs/ARCHITECTURE.md §4）。刻意保持"单一工作流"，
不引入多 Agent：每一步都可单独测试、单独替换，出错时能定位到具体环节。

    用户需求 ──normalize──▶ 约束
    约束 + 目的地 ──amap──▶ 真实候选地点
    候选 + 约束 ──llm──▶ 选点与理由（严格校验，越界即拒）
    选点 + 路线 ──scheduler──▶ 时间轴（真实通勤耗时）
    时间轴 ──validators──▶ 约束校验结果
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone

from app.core.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode
from app.core.logging import get_logger, timed
from app.schemas.enums import ActivityKind, Interest, PlanTrigger
from app.schemas.place import Activity, DayPlan, Place
from app.schemas.plan import (
    DegradedFeature,
    Itinerary,
    LLMPlaceSelection,
    LLMPlanDraft,
    UsageSummary,
    ValidationIssue,
)
from app.schemas.travel import TravelRequest
from app.services.llm.prompts import INTEREST_LABELS, PACE_DAILY_ACTIVITY_TARGET
from app.services.llm.service import LLMService, validate_selection_against_candidates
from app.services.llm.usage import UsageTracker
from app.services.map.provider import PlaceSearcher
from app.services.planner.normalize import (
    DEFAULT_DURATION_MINUTES,
    PlanningConstraints,
    normalize_request,
)
from app.services.planner.scheduler import ScheduledDay, build_days
from app.services.planner.validators import PlanValidator, summarise_issues
from app.services.travel_notes.base import NoteSearchFilters, TravelNoteProvider

logger = get_logger(__name__)

# 每个兴趣最多取多少个候选，避免候选爆炸导致模型上下文与 Token 成本失控
CANDIDATES_PER_INTEREST = 8
# 目的地兜底检索关键词。兴趣关键词命中太少时使用，保证候选量足够。
FALLBACK_QUERIES: tuple[str, ...] = ("景点", "地标", "博物馆", "公园")
# 最多对多少个选中地点补全详情（每个详情都是一次 API 调用，需要设上限）
MAX_DETAIL_LOOKUPS = 20
DETAIL_CONCURRENCY = 4
# 每个地点最多取几条游客经验
NOTES_PER_PLACE = 2


@dataclass(slots=True)
class PlanResult:
    """一次规划的完整产出。"""

    itinerary: Itinerary
    issues: list[ValidationIssue]
    usage: UsageSummary
    degraded: list[DegradedFeature] = field(default_factory=list)
    rejected_selection_ids: list[str] = field(default_factory=list)
    candidate_count: int = 0
    is_sample_notes: bool = False
    model: str | None = None
    duration_ms: float = 0.0

    @property
    def issue_summary(self) -> dict[str, int]:
        return summarise_issues(self.issues)

    def snapshot(self) -> dict[str, object]:
        """供 plan_versions.snapshot_json 使用的完整快照。"""
        return {
            "itinerary": self.itinerary.model_dump(mode="json"),
            "issues": [issue.model_dump(mode="json") for issue in self.issues],
            "usage": self.usage.model_dump(mode="json"),
            "degraded": [item.model_dump(mode="json") for item in self.degraded],
            "candidate_count": self.candidate_count,
            "rejected_selection_ids": self.rejected_selection_ids,
            "is_sample_notes": self.is_sample_notes,
            "model": self.model,
        }


async def gather_candidates(
    *,
    constraints: PlanningConstraints,
    client: PlaceSearcher,
    usage: UsageTracker | None = None,
    notes_provider: TravelNoteProvider | None = None,
    max_candidates: int | None = None,
) -> tuple[list[Place], list[dict[str, object]], list[DegradedFeature]]:
    """按兴趣检索真实候选地点。

    client 只要求满足 PlaceSearcher 协议（search_places）。因此既可以传入地图注册表
    （走当前生效的 Provider），也可以传入某个厂商客户端或测试替身 ——
    规划逻辑不需要知道背后是哪一家厂商。

    用类型码 + 关键词组合批量检索，而不是逐个地点搜索，单次规划的调用量因此可控。
    """
    settings = get_settings()
    limit = max_candidates or settings.planner_max_candidates
    degraded: list[DegradedFeature] = []
    collected: dict[str, Place] = {}

    request = constraints.request
    # 每个兴趣产出两类查询：
    #   - 类型码查询（keywords 只给目的地，地域限定交给 city）
    #   - 关键词查询
    # 之所以分开而不是"关键词 + 类型码"一起传：高德/百度的关键字检索在同时给出
    # keywords 与 types 时按**交集**处理，而「杭州历史文化」这类拼接串几乎必然零结果
    # （其匹配是地名匹配而非分词）。分开查询再合并，覆盖面明显更好。
    queries: list[tuple[str | None, str]] = []
    for interest in request.interests:
        for type_code, keyword in _interest_queries(interest):
            if type_code:
                queries.append((type_code, constraints.destination))
            queries.append((None, keyword))

    async def run_query(type_code: str | None, keyword: str) -> list[Place]:
        try:
            return await client.search_places(
                keywords=keyword,
                city=constraints.destination,
                types=type_code,
                page_size=CANDIDATES_PER_INTEREST,
            )
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001 - 单个关键词失败不影响其他检索
            logger.warning(
                "planner.query_failed",
                extra={"keyword": keyword, "types": type_code, "error": str(exc)[:200]},
            )
            return []

    def merge(places: list[Place]) -> None:
        """按 (服务商, 服务商内 ID) 去重，并按实际返回的服务商记一次用量。

        只按 provider_place_id 去重是错的：高德 POI ID 与百度 uid 是两套命名空间，
        同一字符串可能指不同地点。用 composite_id 才能正确区分。

        用量归因同样以**地点自带的 provider** 为准，而不是去猜客户端类型：
        数据本身带着来源，这是最可靠的口径，也避免把别家的调用算到某一家头上。
        """
        if not places:
            return
        if usage is not None:
            providers = {place.provider.value for place in places}
            for provider in providers:
                usage.record(provider=provider, operation="place_search", calls=1)
        for place in places:
            collected.setdefault(place.ref.composite_id, place)

    if queries:
        results = await asyncio.gather(*(run_query(code, kw) for code, kw in queries))
        for places in results:
            merge(places)

    # 候选不足时用通用关键词兜底，避免"因为兴趣太窄导致无行程"
    if len(collected) < max(6, limit // 3):
        fallback_results = await asyncio.gather(
            *(run_query(None, keyword) for keyword in FALLBACK_QUERIES)
        )
        for places in fallback_results:
            merge(places)

    # ── 必去地点：单独精确检索，确保进入候选集 ──────────────
    # 用户明确要求的地点是硬约束，不能因为兴趣分类没覆盖到就消失。
    # 这里逐个用名称检索（量很小，最多 10 个），取名称最接近的一个。
    must_visit_resolved: dict[str, str] = {}
    for name in constraints.must_visit_names:
        try:
            found = await client.search_places(
                keywords=name, city=constraints.destination, page_size=3
            )
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001 - 单个必去地点检索失败不应中断整次规划
            logger.warning(
                "planner.must_visit_query_failed",
                extra={"name": name, "error": str(exc)[:200]},
            )
            continue
        if not found:
            continue
        # 名称完全一致优先，其次取长度最接近的（"西湖"优先于"西湖文化广场"）
        exact = [place for place in found if place.name == name]
        best = exact[0] if exact else min(found, key=lambda place: abs(len(place.name) - len(name)))
        collected.setdefault(best.ref.composite_id, best)
        must_visit_resolved[name] = best.provider_place_id

    candidates = list(collected.values())[:limit]

    # 游客经验：数据源不可用时不阻塞规划，但要在响应中说明
    experience_notes: list[dict[str, object]] = []
    if notes_provider is not None and notes_provider.supports_search:
        try:
            for place in candidates[:12]:
                notes = await notes_provider.search_notes(
                    place.name, NoteSearchFilters(city=constraints.destination, limit=NOTES_PER_PLACE)
                )
                for note in notes:
                    experience_notes.append(_note_payload(note, place))
        except Exception as exc:  # noqa: BLE001 - 经验数据是增强项，不能拖垮主流程
            logger.warning("planner.notes_failed", extra={"error": str(exc)[:200]})
            degraded.append(
                DegradedFeature(
                    feature="travel_notes",
                    reason=f"游客经验数据获取失败：{exc}",
                    hint="该数据源为增强项，行程仍按真实地图数据生成。",
                )
            )

    if not candidates:
        raise AppError(
            ErrorCode.NO_CANDIDATE_PLACES,
            f"未能在地图中检索到「{constraints.destination}」的地点候选。",
            status_code=422,
            details={
                "hint": "请确认目的地名称是否为高德可识别的城市或地区名（例如「杭州」而不是「杭州西湖附近」）。"
            },
        )

    return candidates, experience_notes, degraded


async def enrich_selected_places(
    *,
    selected_ids: list[str],
    candidates: list[Place],
    client: PlaceSearcher,
    usage: UsageTracker | None = None,
) -> dict[str, Place]:
    """对选中的地点补全详情（营业时间、电话等）。

    只对真正要进入行程的地点调用详情接口，控制 API 用量。
    """
    by_id = {place.provider_place_id: place for place in candidates}
    targets = [poi_id for poi_id in selected_ids if poi_id in by_id][:MAX_DETAIL_LOOKUPS]
    if not targets:
        return by_id

    semaphore = asyncio.Semaphore(DETAIL_CONCURRENCY)

    async def fetch(poi_id: str) -> None:
        async with semaphore:
            try:
                detail = await client.get_place_detail(poi_id)
            except AppError:
                raise
            except Exception as exc:  # noqa: BLE001 - 详情失败时保留列表数据即可
                logger.warning(
                    "planner.detail_failed", extra={"poi_id": poi_id, "error": str(exc)[:200]}
                )
                return
            if usage is not None:
                usage.record(provider="amap", operation="place_detail", calls=1)
            if detail is not None:
                by_id[poi_id] = detail

    results = await asyncio.gather(*(fetch(poi_id) for poi_id in targets), return_exceptions=True)
    for result in results:
        if isinstance(result, AppError):
            # 配额/鉴权类错误需要上抛，让用户看到明确原因
            if result.code in (
                ErrorCode.UPSTREAM_QUOTA_EXCEEDED,
                ErrorCode.UPSTREAM_AUTH_FAILED,
                ErrorCode.AMAP_NOT_CONFIGURED,
            ):
                raise result
    return by_id


async def plan_trip(
    *,
    trip_id: str,
    request: TravelRequest,
    trigger: PlanTrigger = PlanTrigger.INITIAL,
    llm: LLMService,
    amap: PlaceSearcher,
    notes_provider: TravelNoteProvider | None = None,
    existing_places: list[Place] | None = None,
    locked_place_days: dict[str, int] | None = None,
    excluded_poi_ids: set[str] | None = None,
    extra_keywords: list[str] | None = None,
    settings: Settings | None = None,
) -> PlanResult:
    """执行完整规划流水线。

    locked_place_days 形如 {provider_place_id: day_index}，表示用户在界面上锁定、
    本次重排必须保留的地点。
    """
    resolved_settings = settings or get_settings()
    started = datetime.now(timezone.utc)
    usage = UsageTracker()
    constraints = normalize_request(trip_id, request)
    excluded = excluded_poi_ids or set()
    locked_days = locked_place_days or {}

    with timed(logger, "planner.plan_trip", trip_id=trip_id, trigger=trigger.value) as context:
        # 1) 候选地点
        candidates, experience_notes, degraded = await gather_candidates(
            constraints=constraints,
            client=amap,
            usage=usage,
            notes_provider=notes_provider,
            max_candidates=resolved_settings.planner_max_candidates,
        )
        if excluded:
            candidates = [place for place in candidates if place.provider_place_id not in excluded]

        # ── 必去地点：反查候选中对应的 POI，回填到约束里供校验器使用 ──
        # 用 replace 而不是直接赋值：PlanningConstraints 是 frozen dataclass，
        # 就地改动会让"同样的输入得到同样的约束"这条性质失效。
        # 与 must_visit_names **按位置一一对应**：找不到时留空串占位，
        # 否则后面的名字会整体错位，校验器就会拿着 A 的 ID 去检查 B。
        resolved_must_visit: list[str] = []
        for name in constraints.must_visit_names:
            exact = [
                place
                for place in candidates
                if place.name == name and place.provider_place_id not in resolved_must_visit
            ]
            if exact:
                resolved_must_visit.append(exact[0].provider_place_id)
                continue
            near = [
                place
                for place in candidates
                if name in place.name and place.provider_place_id not in resolved_must_visit
            ]
            resolved_must_visit.append(
                min(near, key=lambda place: abs(len(place.name) - len(name))).provider_place_id
                if near
                else ""
            )
        constraints = replace(constraints, must_visit_poi_ids=tuple(resolved_must_visit))

        # 复用上一次已经取到的地点数据，避免重复检索与重复计费
        reused_ids: set[str] = set()
        if existing_places:
            merged = {place.provider_place_id: place for place in candidates}
            for place in existing_places:
                if place.provider_place_id in merged:
                    merged[place.provider_place_id] = place
                    reused_ids.add(place.provider_place_id)
            candidates = list(merged.values())

        # 2) 模型选点
        if extra_keywords:
            constrained_request = request.model_copy(
                update={
                    "notes": _merge_notes(request.notes, "补充要求：" + "、".join(extra_keywords))
                }
            )
            constraints = normalize_request(trip_id, constrained_request)
        else:
            constrained_request = request

        draft = await llm.select_places(
            request=constrained_request,
            candidates=candidates,
            experience_notes=experience_notes or None,
            usage=usage,
        )

        # 3) 严格校验：模型不得发明候选集之外的地点
        draft, rejected = validate_selection_against_candidates(
            draft, candidates, duration_days=constraints.duration_days
        )
        if rejected:
            degraded.append(
                DegradedFeature(
                    feature="llm_output_filtered",
                    reason=(
                        f"模型给出的 {len(rejected)} 个地点不在真实检索结果中，已被拒绝："
                        + "、".join(rejected[:5])
                    ),
                    hint="这些地点不会被写入行程。行程中的地点全部来自高德地图检索。",
                )
            )

        # 用户锁定的地点必须保留：锁定的意义就是"这次重排不要动它"
        if locked_place_days:
            draft, unpreserved = _preserve_locked_places(
                draft=draft,
                constraints=constraints,
                locked_place_days=locked_place_days,
                available_poi_ids={place.provider_place_id for place in candidates},
            )
            if unpreserved:
                degraded.append(
                    DegradedFeature(
                        feature="locked_place_dropped",
                        reason=(
                            "以下已锁定的地点在本次检索结果中不存在，无法保留："
                            + "、".join(sorted(unpreserved))
                        ),
                        hint="它们已被从行程中移除；如需保留请重新搜索添加。",
                    )
                )

        draft, rule_filled_ids = _ensure_minimum_selection(
            draft=draft,
            constraints=constraints,
            candidates=candidates,
        )

        # 4) 补全详情
        selected_ids = [selection.provider_place_id for selection in draft.selections]
        places_by_id = await enrich_selected_places(
            selected_ids=selected_ids,
            candidates=candidates,
            client=amap,
            usage=usage,
        )

        # 5) 确定性排程
        scheduled_days = await build_days(
            constraints=constraints,
            draft=draft,
            places_by_id=places_by_id,
            client=amap,
            usage=usage,
            rule_filled_poi_ids=rule_filled_ids,
        )

        # 6) 约束校验
        validator = PlanValidator(constraints=constraints)
        issues = validator.run(
            days=[
                (day.day_index, day.activities, day.route_legs) for day in scheduled_days
            ]
        )

        itinerary = _assemble_itinerary(
            constraints=constraints,
            scheduled_days=scheduled_days,
            overall_advice=draft.overall_advice,
        )

        if reused_ids:
            degraded.append(
                DegradedFeature(
                    feature="place_data_reused",
                    reason=f"复用了 {len(reused_ids)} 个已获取的地点数据，未重复调用地图接口。",
                )
            )

        duration_ms = (datetime.now(timezone.utc) - started).total_seconds() * 1000
        context["candidates"] = len(candidates)
        context["issues"] = len(issues)

    return PlanResult(
        itinerary=itinerary,
        issues=issues,
        usage=usage.summary(),
        degraded=degraded,
        rejected_selection_ids=rejected,
        candidate_count=len(candidates),
        is_sample_notes=bool(experience_notes) and bool(notes_provider and notes_provider.is_sample_data),
        model=llm.model_name,
        duration_ms=round(duration_ms, 1),
    )


# ─────────────────────────────────────────────────────────────
# 内部工具
# ─────────────────────────────────────────────────────────────


def _interest_queries(interest: Interest) -> list[tuple[str, str]]:
    from app.services.amap.client import INTEREST_QUERIES

    return [(code, keyword) for code, keyword in INTEREST_QUERIES.get(interest.value, [])][:2]


def _note_payload(note, place: Place) -> dict[str, object]:  # noqa: ANN001 - 避免引入循环类型依赖
    """把经验数据压缩成提示词可用的小对象。"""
    return {
        "place_name": place.name,
        "provider_place_id": place.provider_place_id,
        "summary": note.summary[:300],
        "suggested_time_slot": note.suggested_time_slot,
        "cautions": note.cautions[:3],
        "suitable_for": note.suitable_for[:3],
        "seasonal_hint": note.seasonal_hint,
        "evidence_count": note.evidence_count,
        "contradictory": note.contradictory,
        "source_label": note.source_label,
        # 明确告诉模型这不是事实，避免它把示例数据当成真实依据
        "is_sample_data": note.is_sample_data,
    }


def _ensure_minimum_selection(
    *,
    draft: LLMPlanDraft,
    constraints: PlanningConstraints,
    candidates: list[Place],
) -> tuple[LLMPlanDraft, set[str]]:
    """模型给出的选点过少时，用地理聚类的规则补足。

    为什么需要：模型偶尔只给 1–2 个地点，会导致行程几乎空白。这里用确定性
    规则补齐到"每天至少 1 个"。

    返回值第二项是"由规则补选"的 POI ID 集合 —— 下游据此把 reason_source 标为
    rule，避免把规则产生的内容伪装成模型输出。
    """
    minimum_total = constraints.duration_days
    if len(draft.selections) >= minimum_total:
        return draft, set()

    used = {selection.provider_place_id for selection in draft.selections}
    by_day: dict[int, int] = {}
    for selection in draft.selections:
        by_day[selection.day_index] = by_day.get(selection.day_index, 0) + 1

    extra: list[LLMPlaceSelection] = []
    # 优先补充给活动最少的那一天
    for place in candidates:
        if len(draft.selections) + len(extra) >= minimum_total:
            break
        if place.provider_place_id in used:
            continue
        target_day = min(
            range(constraints.duration_days),
            key=lambda index: by_day.get(index, 0),
        )
        if by_day.get(target_day, 0) >= constraints.daily_activity_max:
            continue
        used.add(place.provider_place_id)
        by_day[target_day] = by_day.get(target_day, 0) + 1
        extra.append(
            LLMPlaceSelection(
                provider_place_id=place.provider_place_id,
                day_index=target_day,
                reason="按地理邻近与类型补足当天行程（规则补选）",
                suggested_duration_minutes=DEFAULT_DURATION_MINUTES.get(place.kind, 90),
                tips=[],
            )
        )

    if not extra:
        return draft, set()

    merged = LLMPlanDraft(
        day_themes=draft.day_themes,
        selections=[*draft.selections, *extra],
        meals=draft.meals,
        overall_advice=draft.overall_advice,
    )
    return merged, {selection.provider_place_id for selection in extra}


def _preserve_locked_places(
    *,
    draft: LLMPlanDraft,
    constraints: PlanningConstraints,
    locked_place_days: dict[str, int],
    available_poi_ids: set[str],
) -> tuple[LLMPlanDraft, set[str]]:
    """把用户锁定的地点重新并入本次规划结果。

    锁定的语义是"这次重排不要动它"，因此这里直接覆盖模型的安排：
    - 已锁定但模型没选中的地点会被加回它原来所在的那一天；
    - 已锁定且模型选中了、但被放到别的日期的，拉回原来的日期。

    返回 (新草稿, 无法保留的 POI ID 集合)。
    """
    locked_ids = set(locked_place_days)
    unpreservable = {poi_id for poi_id in locked_ids if poi_id not in available_poi_ids}
    preservable = locked_ids - unpreservable
    if not preservable:
        return draft, unpreservable

    by_day: dict[int, list[LLMPlaceSelection]] = {}
    for selection in draft.selections:
        if selection.provider_place_id in preservable:
            continue
        by_day.setdefault(selection.day_index, []).append(selection)

    for poi_id in sorted(preservable):
        day_index = locked_place_days[poi_id]
        if not 0 <= day_index < constraints.duration_days:
            unpreservable.add(poi_id)
            continue
        by_day.setdefault(day_index, []).append(
            LLMPlaceSelection(
                provider_place_id=poi_id,
                day_index=day_index,
                reason="你已锁定该地点，本次重新规划保留了它",
                suggested_duration_minutes=DEFAULT_DURATION_MINUTES.get(
                    ActivityKind.SIGHTSEEING, 90
                ),
                tips=[],
            )
        )

    merged: list[LLMPlaceSelection] = []
    for day_index in sorted(by_day):
        merged.extend(by_day[day_index])

    # 锁定可能让某天超出节奏上限，这一点由校验器如实报告，而不是偷偷丢掉锁定项
    return (
        LLMPlanDraft(
            day_themes=draft.day_themes,
            selections=merged,
            meals=draft.meals,
            overall_advice=draft.overall_advice,
        ),
        unpreservable,
    )


def _assemble_itinerary(
    *,
    constraints: PlanningConstraints,
    scheduled_days: list[ScheduledDay],
    overall_advice: str | None,
) -> Itinerary:
    days: list[DayPlan] = []
    for day in scheduled_days:
        days.append(
            DayPlan(
                day_index=day.day_index,
                date=day.date.isoformat(),
                title=day.title,
                theme=day.theme,
                activities=day.activities,
                summary=day.summary,
            )
        )
    return Itinerary(
        trip_id=constraints.trip_id,
        destination=constraints.destination,
        start_date=constraints.start_date.isoformat(),
        end_date=constraints.date_for_day(constraints.duration_days - 1).isoformat(),
        duration_days=constraints.duration_days,
        days=days,
        overall_advice=overall_advice,
    )


def _merge_notes(existing: str | None, addition: str) -> str:
    merged = f"{existing}；{addition}" if existing else addition
    return merged[:500]


def activity_signature(activity: Activity) -> str:
    """活动的稳定标识，用于版本比对。"""
    place_id = activity.place.provider_place_id if activity.place else activity.kind.value
    return f"{activity.day_index}:{place_id}:{activity.start_time}"


__all__ = [
    "PlanResult",
    "build_days",
    "enrich_selected_places",
    "gather_candidates",
    "plan_trip",
]
