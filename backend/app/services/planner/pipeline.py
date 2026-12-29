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
from app.schemas.enums import ActivityKind, DataSource, Interest, PlanTrigger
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
from app.schemas.budget import PlanningBudgetContext
from app.services.planner.budget_allocation import rank_budget_candidates
from app.services.llm.prompts import INTEREST_LABELS, PACE_DAILY_ACTIVITY_TARGET
from app.services.llm.service import LLMService, validate_selection_against_candidates
from app.services.llm.usage import UsageTracker
from app.services.map.provider import PlaceSearcher, PlannerMapTools
from app.services.planner.normalize import (
    DEFAULT_DURATION_MINUTES,
    PlanningConstraints,
    normalize_request,
)
from app.services.planner.scheduler import ScheduledDay, build_days
from app.services.planner.evidence import attach_evidence, contains_sample_evidence, note_payload
from app.services.planner.policies import is_excluded, preference_queries, unconfirmed_dates_notice
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.map_tools import RouteMemoTools
from app.services.planner.repair import repair_once, validate_days
from app.services.planner.runtime import current_run, CONTROL_ERRORS, gather_tools, set_phase
from app.services.planner.validators import summarise_issues
from app.services.travel_notes.base import ExperienceNote, NoteSearchFilters, TravelNoteProvider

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
    planning_budget: PlanningBudgetContext | None = None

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
            "planning_budget": self.planning_budget.model_dump(mode='json') if self.planning_budget else None,
        }


async def gather_candidates(
    *,
    constraints: PlanningConstraints,
    client: PlaceSearcher,
    usage: UsageTracker | None = None,
    notes_provider: TravelNoteProvider | None = None,
    max_candidates: int | None = None,
    extra_keywords: list[str] | None = None,
    notes_timeout_seconds: float | None = None,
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
        if usage is not None and current_run() is None:
            providers = {place.provider.value for place in places}
            for provider in providers:
                usage.record(provider=provider, operation="place_search", calls=1)
        for place in places:
            collected.setdefault(place.ref.composite_id, place)

    queries.extend((None, keyword) for keyword in preference_queries(request.travel_preferences))
    queries.extend((None, keyword) for keyword in (extra_keywords or [])[:10])
    queries = list(dict.fromkeys(queries))
    if queries:
        results = await gather_tools(*(run_query(code, kw) for code, kw in queries))
        for places in results:
            merge(places)

    # 候选不足时用通用关键词兜底，避免"因为兴趣太窄导致无行程"
    if len(collected) < max(6, limit // 3):
        fallback_results = await gather_tools(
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
        best = resolve_named_place(name, found)
        if best is None:
            continue
        collected.setdefault(best.ref.composite_id, best)
        must_visit_resolved[name] = best.provider_place_id

    available = [place for place in collected.values() if not is_excluded(place.name, request.excluded_places)]
    mandatory = set(must_visit_resolved.values())
    required = [place for place in available if place.provider_place_id in mandatory]
    others = [place for place in available if place.provider_place_id not in mandatory]
    candidates = required + others[:max(0, limit - len(required))]

    # 游客经验：先对前 6 个高优/必去候选并发检索（不阻塞主流程），入选但未查过的地点在选点后再补查
    experience_notes: list[dict[str, object]] = []
    if notes_provider is not None and notes_provider.supports_search:
        experience_notes, notes_degraded = await _fetch_notes_concurrently(
            places=candidates[:6],
            city=constraints.destination,
            notes_provider=notes_provider,
            total_timeout=notes_timeout_seconds or settings.travel_notes_total_timeout_seconds,
        )
        degraded.extend(notes_degraded)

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


async def _fetch_notes_concurrently(
    *,
    places: list[Place],
    city: str,
    notes_provider: TravelNoteProvider,
    total_timeout: float,
    concurrency: int = 3,
) -> tuple[list[dict[str, object]], list[DegradedFeature]]:
    """按有界并发（默认 3）拉取地点经验，单点失败或超时不阻塞主规划。"""
    if not places:
        return [], []
    collected: list[dict[str, object]] = []
    degraded: list[DegradedFeature] = []
    semaphore = asyncio.Semaphore(max(1, concurrency))

    async def fetch_one(place: Place) -> list[dict[str, object]]:
        async with semaphore:
            notes = await notes_provider.search_notes(
                place.name, NoteSearchFilters(city=city, limit=NOTES_PER_PLACE)
            )
            return [note_payload(note, place, notes_provider) for note in notes[:NOTES_PER_PLACE]]

    first_error: Exception | None = None
    try:
        async with asyncio.timeout(total_timeout):
            results = await asyncio.gather(*(fetch_one(p) for p in places), return_exceptions=True)
            for item in results:
                if isinstance(item, list):
                    collected.extend(item)
                elif isinstance(item, Exception):
                    if first_error is None:
                        first_error = item
                elif isinstance(item, BaseException):
                    raise item
    except Exception as exc:
        first_error = exc

    if first_error is not None:
        code = first_error.code.value if isinstance(first_error, AppError) else (
            'UPSTREAM_TIMEOUT' if isinstance(first_error, TimeoutError) else 'UPSTREAM_UNAVAILABLE'
        )
        logger.warning('planner.notes_failed', extra={'code': code})
        degraded.append(
            DegradedFeature(
                feature='travel_notes',
                reason=f'部分游客经验获取未完成（{code}），已保留此前成功获取的记录。',
                hint='可在「本地设置」检查经验数据源与 API Key 配置；本次仍按地图数据完成规划。',
            )
        )
    return collected, degraded


async def enrich_selected_places(
    *,
    selected_ids: list[str],
    candidates: list[Place],
    client: PlannerMapTools,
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
            if usage is not None and current_run() is None:
                usage.record(provider=by_id[poi_id].provider.value, operation="place_detail", calls=1)
            if detail is not None:
                if detail.ref != by_id[poi_id].ref:
                    raise AppError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '地点详情身份与候选不一致。', status_code=502)
                by_id[poi_id] = detail

    results = await asyncio.gather(*(fetch(poi_id) for poi_id in targets), return_exceptions=True)
    for result in results:
        if isinstance(result, AppError):
            # 配额/鉴权类错误需要上抛，让用户看到明确原因
            if result.code in CONTROL_ERRORS or result.code in (
                ErrorCode.UPSTREAM_QUOTA_EXCEEDED,
                ErrorCode.UPSTREAM_AUTH_FAILED,
                ErrorCode.AMAP_NOT_CONFIGURED,
                ErrorCode.UPSTREAM_INVALID_RESPONSE,
            ):
                raise result
    return by_id


async def plan_trip(
    *,
    trip_id: str,
    request: TravelRequest,
    trigger: PlanTrigger = PlanTrigger.INITIAL,
    llm: LLMService,
    amap: PlannerMapTools,
    notes_provider: TravelNoteProvider | None = None,
    existing_places: list[Place] | None = None,
    imported_notes: list[ExperienceNote] | None = None,
    budget_context: PlanningBudgetContext | None = None,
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
    usage = current_run().usage if current_run() is not None else UsageTracker()
    constraints = normalize_request(trip_id, request)
    excluded = excluded_poi_ids or set()
    locked_days = locked_place_days or {}

    with timed(logger, "planner.plan_trip", trip_id=trip_id, trigger=trigger.value) as context:
        set_phase('retrieval')
        # 1) 候选地点
        candidates, experience_notes, degraded = await gather_candidates(
            constraints=constraints,
            client=amap,
            usage=usage,
            notes_provider=notes_provider,
            max_candidates=resolved_settings.planner_max_candidates,
            notes_timeout_seconds=resolved_settings.travel_notes_total_timeout_seconds,
            extra_keywords=extra_keywords,
        )
        # 自有资料独立于外部来源；只关联已有真实候选，不据此新建 POI 或改写票价/营业事实。
        from app.services.travel_notes.imported import imported_payloads
        local_payloads = imported_payloads(candidates, imported_notes or [])
        experience_notes.extend(local_payloads)
        if local_payloads:
            degraded.append(DegradedFeature(feature='user_imported_notes',
                reason='本次参考了用户导入资料，内容未经独立核实，不会据此改写营业时间、路线或票价。',
                hint='请核对原文出处与日期；删除导入记录只影响之后的规划，不抹除历史版本。'))
        candidates = [place for place in candidates
                      if place.provider_place_id not in excluded
                      and not is_excluded(place.name, request.excluded_places)]
        if not candidates:
            raise AppError(ErrorCode.NO_CANDIDATE_PLACES, "排除条件过滤后没有可用地点，请调整需求。", status_code=422)
        if len({place.provider for place in candidates}) > 1:
            raise AppError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '单次规划不能混合多个地图服务的地点。', status_code=502)
        active_provider = candidates[0].provider
        # 优先并入同地图服务商、非备份来源的已锁定既有地点，避免调整兴趣偏好后锁定地点因未在本次检索词命中而 422。
        if locked_days and existing_places:
            existing_ids = {place.provider_place_id for place in candidates}
            for place in existing_places:
                if (
                    place.provider_place_id in locked_days
                    and place.provider_place_id not in existing_ids
                    and place.provider_place_id not in excluded
                    and not is_excluded(place.name, request.excluded_places)
                    and place.provider == active_provider
                    and place.source != DataSource.BACKUP
                ):
                    candidates.append(place)
                    existing_ids.add(place.provider_place_id)
        candidate_ids = {place.provider_place_id for place in candidates}
        missing = [key for key, day in locked_days.items()
                   if key not in candidate_ids or not 0 <= day < constraints.duration_days]
        if missing:
            raise AppError(ErrorCode.VALIDATION_FAILED, '部分锁定地点无法在当前检索结果中保留，请先核实或解锁。',
                           status_code=422, details={'locked_place_ids': missing})

        # ── 必去地点：反查候选中对应的 POI，回填到约束里供校验器使用 ──
        # 用 replace 而不是直接赋值：PlanningConstraints 是 frozen dataclass，
        # 就地改动会让"同样的输入得到同样的约束"这条性质失效。
        # 与 must_visit_names **按位置一一对应**：找不到时留空串占位，
        # 否则后面的名字会整体错位，校验器就会拿着 A 的 ID 去检查 B。
        resolved_must_visit: list[str] = []
        for name in constraints.must_visit_names:
            place = resolve_named_place(name, candidates)
            resolved_must_visit.append(place.provider_place_id if place is not None else '')
        constraints = replace(constraints, must_visit_poi_ids=tuple(resolved_must_visit))

        # 复用上一次已经取到的地点数据，避免重复检索与重复计费
        reused_ids: set[str] = set()
        if existing_places:
            merged = {place.provider_place_id: place for place in candidates}
            for place in existing_places:
                if place.provider_place_id in merged and merged[place.provider_place_id].ref == place.ref:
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
            constraints = replace(constraints, request=constrained_request)
        else:
            constrained_request = request

        set_phase('selection')
        if budget_context is not None:
            candidates = rank_budget_candidates(candidates, budget_context)
            degraded.append(DegradedFeature(feature='budget_allocation_applied',
                reason=f'选点时按用户填报预留固定费用 {budget_context.fixed_known_total:.2f} {budget_context.currency}，'
                    f'游玩购物参考上限为 {budget_context.activity_limit:.2f} {budget_context.currency}。',
                hint='优先参考同币种低报价候选，必去与锁定仍优先。未填费用和报价口径仍需核实，不保证实际总支出。'))
        draft = await llm.select_places(
            request=constrained_request,
            candidates=candidates,
            experience_notes=experience_notes or None,
            usage=usage,
            **({'budget_context': budget_context} if budget_context is not None else {}),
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

        # 必去地点在模型遗漏时按负载补入；不能依赖模型自行遵守硬约束。
        selected_ids = {item.provider_place_id for item in draft.selections}
        required_added: set[str] = set()
        for poi_id in constraints.must_visit_poi_ids:
            if not poi_id or poi_id in selected_ids:
                continue
            day_index = min(range(constraints.duration_days), key=lambda day: sum(
                item.day_index == day for item in draft.selections))
            draft.selections.append(LLMPlaceSelection(
                provider_place_id=poi_id, day_index=day_index,
                reason="按你的必去要求纳入候选行程", suggested_duration_minutes=90))
            selected_ids.add(poi_id)
            required_added.add(poi_id)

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

        rule_filled_ids |= required_added | set(locked_days)
        protected_ids = set(constraints.must_visit_poi_ids) | set(locked_days)
        selections = []
        for day_index in range(constraints.duration_days):
            daily = [item for item in draft.selections if item.day_index == day_index]
            required = [item for item in daily if item.provider_place_id in protected_ids]
            optional = [item for item in daily if item.provider_place_id not in protected_ids]
            selections.extend(required + optional[:max(0, constraints.daily_activity_max - len(required))])
        draft = draft.model_copy(update={"selections": selections})

        set_phase('details')
        # 4) 补全详情，并补充入选但尚未查过经验的地点
        selected_ids = [selection.provider_place_id for selection in draft.selections]
        if notes_provider is not None and notes_provider.supports_search:
            already_noted = {
                str(item.get('provider_place_id'))
                for item in experience_notes
                if item.get('provider_place_id')
            }
            by_id_cand = {place.provider_place_id: place for place in candidates}
            missing_note_places = [
                by_id_cand[pid]
                for pid in dict.fromkeys(selected_ids)
                if pid in by_id_cand and pid not in already_noted
            ]
            if missing_note_places:
                set_phase('notes')
                extra_notes, extra_degraded = await _fetch_notes_concurrently(
                    places=missing_note_places,
                    city=constraints.destination,
                    notes_provider=notes_provider,
                    total_timeout=settings.travel_notes_total_timeout_seconds,
                )
                experience_notes.extend(extra_notes)
                degraded.extend(extra_degraded)
                set_phase('details')
        places_by_id = await enrich_selected_places(
            selected_ids=selected_ids,
            candidates=candidates,
            client=amap,
            usage=usage,
        )

        set_phase('scheduling')
        route_tools = RouteMemoTools(amap, usage)
        # 5) 确定性排程
        scheduled_days = await build_days(
            constraints=constraints,
            draft=draft,
            places_by_id=places_by_id,
            client=route_tools,
            usage=usage,
            rule_filled_poi_ids=rule_filled_ids,
            protected_poi_ids=protected_ids,
        )

        set_phase('validation')
        issues = validate_days(scheduled_days, constraints)
        repair = await repair_once(draft=draft, days=scheduled_days, issues=issues,
            constraints=constraints, places=places_by_id, client=route_tools, usage=usage,
            locked=locked_days, rule_ids=rule_filled_ids, protected=protected_ids)
        scheduled_days, issues = repair.days, repair.issues
        if repair.notice is not None:
            degraded.append(repair.notice)

        attach_evidence(
            (activity for day in scheduled_days for activity in day.activities), experience_notes,
        )

        # 锁定是最终行程的不变量；候选保护不能代替排程后的核实。
        retained = {(day.day_index, activity.place.provider_place_id)
                    for day in scheduled_days for activity in day.activities if activity.place}
        missing_locks = [poi_id for poi_id, day in locked_days.items() if (day, poi_id) not in retained]
        if missing_locks:
            raise AppError(ErrorCode.VALIDATION_FAILED,
                '当前条件无法保留全部锁定地点，请延长时间、调整排除条件或先解锁。',
                status_code=422, details={'locked_place_ids': missing_locks})
        for day in scheduled_days:
            for activity in day.activities:
                if activity.place and locked_days.get(activity.place.provider_place_id) == day.day_index:
                    activity.locked = True

        if request.start_date is None:
            degraded.append(unconfirmed_dates_notice())

        scheduled_ids = {activity.place.provider_place_id for day in scheduled_days
                         for activity in day.activities if activity.place}
        omitted = set(selected_ids) - scheduled_ids
        if omitted:
            degraded.append(DegradedFeature(
                feature="schedule_time_limited",
                reason="以下地点未能在每日可用时间内排入：" + "、".join(
                    places_by_id[poi_id].name for poi_id in sorted(omitted)),
                hint="请增加旅行天数、延长每日时间窗或减少必去地点。"))

        itinerary = _assemble_itinerary(
            constraints=constraints,
            scheduled_days=scheduled_days,
            overall_advice=None if repair.applied else draft.overall_advice,
        )

        if reused_ids:
            degraded.append(
                DegradedFeature(
                    feature="place_data_reused",
                    reason=f"合并了 {len(reused_ids)} 个同来源的既有地点记录；本次仍可能检索和补全详情。",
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
        is_sample_notes=contains_sample_evidence(activity for day in itinerary.days for activity in day.activities),
        model=llm.model_name,
        planning_budget=budget_context,
        duration_ms=round(duration_ms, 1),
    )


# ─────────────────────────────────────────────────────────────
# 内部工具
# ─────────────────────────────────────────────────────────────


def _interest_queries(interest: Interest) -> list[tuple[str, str]]:
    from app.services.amap.client import INTEREST_QUERIES

    return [(code, keyword) for code, keyword in INTEREST_QUERIES.get(interest.value, [])][:2]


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
                date=day.date.isoformat() if day.date else None,
                title=day.title,
                theme=day.theme,
                activities=day.activities,
                summary=day.summary,
            )
        )
    return Itinerary(
        trip_id=constraints.trip_id,
        destination=constraints.destination,
        start_date=constraints.start_date.isoformat() if constraints.start_date else None,
        end_date=constraints.date_for_day(constraints.duration_days - 1).isoformat() if constraints.start_date else None,
        duration_days=constraints.duration_days,
        days=days,
        overall_advice=overall_advice,
    )


def _merge_notes(existing: str | None, addition: str) -> str:
    if not existing:
        return addition[:500]
    if len(existing) + 1 + len(addition) <= 500:
        return f"{existing}；{addition}"
    keep = max(0, 500 - len(addition) - 1)
    return f"{existing[:keep]}；{addition}"[:500] if keep else addition[:500]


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
