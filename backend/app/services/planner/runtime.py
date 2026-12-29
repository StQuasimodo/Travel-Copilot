"""请求内运行上下文：总期限、真实请求预算、跨请求在途互斥和完整计量。"""
from __future__ import annotations

import asyncio
import threading
import time
from collections.abc import AsyncIterator, Awaitable
from contextlib import asynccontextmanager, contextmanager
from collections.abc import Iterator
from contextvars import ContextVar
from dataclasses import dataclass, field
from uuid import uuid4
from typing import TypeVar

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.core.logging import get_logger
from app.services.llm.usage import UsageTracker

logger = get_logger(__name__)
CONTROL_ERRORS = {ErrorCode.PLAN_BUDGET_EXCEEDED, ErrorCode.PLAN_DEADLINE_EXCEEDED}
_active: set[str] = set()
_lock = threading.Lock()
_progress_by_trip: dict[str, dict[str, object]] = {}

_PHASE_META: dict[str, tuple[int, str]] = {
    'starting': (1, '正在校验需求与准备规划环境…'),
    'instruction': (1, '正在解析你的自然语言修改要求…'),
    'parse_instruction': (1, '正在解析你的自然语言修改要求…'),
    'retrieval': (2, '正在从地图服务商检索真实候选地点…'),
    'candidates': (2, '正在从地图服务商检索真实候选地点…'),
    'notes': (2, '正在收集公开游客经验与避坑参考…'),
    'selection': (3, 'DeepSeek 正在从真实候选中挑选最佳组合…'),
    'llm_select': (3, 'DeepSeek 正在从真实候选中挑选最佳组合…'),
    'details': (4, '正在补全选中地点的营业时间与详情…'),
    'scheduling': (5, '正在调用地图路径规划计算真实通勤并排程…'),
    'schedule': (5, '正在调用地图路径规划计算真实通勤并排程…'),
    'validation': (6, '正在执行 12 类确定性约束校验…'),
    'validate': (6, '正在执行 12 类确定性约束校验…'),
    'repair': (6, '发现可优化冲突，正在尝试受控自动修复…'),
    'saving': (6, '规划完成，正在保存新方案…'),
    'completed': (6, '规划完成，正在保存新方案…'),
    'failed': (0, '本次规划未能完成，已保留原有行程。'),
    'timed_out': (0, '本次规划超时，已保留原有行程。'),
    'cancelled': (0, '规划已取消。'),
}
_TOTAL_PROGRESS_STEPS = 6


def _update_progress(run: PlanningRun, *, active: bool, phase: str | None = None) -> None:
    resolved_phase = phase or run.phase
    step_index, label = _PHASE_META.get(resolved_phase, (3, f'正在处理阶段：{resolved_phase}…'))
    with _lock:
        _progress_by_trip[run.trip_id] = {
            'active': active,
            'run_id': run.run_id,
            'phase': resolved_phase,
            'step_index': step_index,
            'total_steps': _TOTAL_PROGRESS_STEPS,
            'label': label,
            'map_requests': run.map_requests,
            'llm_requests': run.llm_requests,
            'elapsed_ms': round((time.monotonic() - run.started) * 1000),
        }


def get_plan_progress(trip_id: str) -> dict[str, object]:
    with _lock:
        snapshot = _progress_by_trip.get(trip_id)
        if snapshot is not None:
            return dict(snapshot)
    return {
        'active': False,
        'run_id': None,
        'phase': 'idle',
        'step_index': 0,
        'total_steps': _TOTAL_PROGRESS_STEPS,
        'label': '当前没有正在运行的规划。',
        'map_requests': 0,
        'llm_requests': 0,
        'elapsed_ms': 0,
    }


@dataclass
class PlanningRun:
    trip_id: str
    settings: Settings
    run_id: str = field(default_factory=lambda: uuid4().hex)
    started: float = field(default_factory=time.monotonic)
    usage: UsageTracker = field(default_factory=UsageTracker)
    map_requests: int = 0
    llm_requests: int = 0
    phase: str = 'starting'

    def check_deadline(self) -> None:
        if time.monotonic() - self.started >= self.settings.planner_timeout_seconds:
            raise AppError(ErrorCode.PLAN_DEADLINE_EXCEEDED,
                '本次规划超时，原需求和行程未被替换。请缩小范围后重试。', status_code=504,
                details={'run_id': self.run_id})

    def reserve(self, kind: str, provider: str, operation: str) -> None:
        self.check_deadline()
        if kind == 'llm':
            if self.llm_requests >= self.settings.planner_max_llm_requests:
                self._exhausted()
            self.llm_requests += 1
        else:
            if self.map_requests >= self.settings.planner_max_map_requests:
                self._exhausted()
            self.map_requests += 1
            self.usage.record(provider=provider, operation=operation, calls=1)

    def _exhausted(self) -> None:
        raise AppError(ErrorCode.PLAN_BUDGET_EXCEEDED,
            '本次规划已达到外部请求上限，请减少范围后重试。', status_code=429,
            details={'run_id': self.run_id})


_current: ContextVar[PlanningRun | None] = ContextVar('planning_run', default=None)


def current_run() -> PlanningRun | None:
    return _current.get()


@contextmanager
def mutation_guard(trip_id: str) -> Iterator[None]:
    with _lock:
        if trip_id in _active:
            raise AppError(ErrorCode.PLAN_IN_PROGRESS, '该行程正在更新，请等待当前操作完成。', status_code=409)
        _active.add(trip_id)
    try:
        yield
    finally:
        with _lock:
            _active.discard(trip_id)


def set_phase(phase: str) -> None:
    run = current_run()
    if run is not None:
        run.check_deadline()
        run.phase = phase
        _update_progress(run, active=True, phase=phase)
        logger.info('planner.phase', extra={'run_id': run.run_id, 'trip_id': run.trip_id, 'phase': phase})


T = TypeVar('T')


async def gather_tools(*calls: Awaitable[T]) -> list[T]:
    tasks = [asyncio.ensure_future(call) for call in calls]
    try:
        return list(await asyncio.gather(*tasks))
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise


def record_cache_hit(provider: str, operation: str) -> None:
    run = current_run()
    if run is not None:
        run.usage.record(provider=provider, operation=operation, cache_hits=1)


def reserve_external_call(kind: str, provider: str, operation: str) -> None:
    run = current_run()
    if run is not None:
        run.reserve(kind, provider, operation)


@contextmanager
def external_map_attempt(provider: str, operation: str) -> Iterator[None]:
    reserve_external_call('map', provider, operation)
    started = time.monotonic()
    errors = 0
    try:
        yield
    except Exception:
        errors = 1
        raise
    finally:
        run = current_run()
        if run is not None:
            run.usage.record(provider=provider, operation=operation, errors=errors,
                duration_ms=(time.monotonic() - started) * 1000)


@asynccontextmanager
async def planning_run(trip_id: str, settings: Settings) -> AsyncIterator[PlanningRun]:
    with _lock:
        if trip_id in _active:
            raise AppError(ErrorCode.PLAN_IN_PROGRESS, '该行程正在规划，请等待当前请求完成。', status_code=409)
        _active.add(trip_id)
    run = PlanningRun(trip_id, settings)
    _update_progress(run, active=True, phase='starting')
    token = _current.set(run)
    timeout = asyncio.timeout(settings.planner_timeout_seconds)
    outcome = 'failed'
    try:
        async with timeout:
            yield run
            outcome = 'completed'
    except AppError as exc:
        if exc.code == ErrorCode.PLAN_DEADLINE_EXCEEDED:
            outcome = 'timed_out'
        exc.details.setdefault('run_id', run.run_id)
        raise
    except asyncio.CancelledError:
        outcome = 'cancelled'
        raise
    except TimeoutError:
        if not timeout.expired():
            raise
        outcome = 'timed_out'
        raise AppError(ErrorCode.PLAN_DEADLINE_EXCEEDED,
            '本次规划超时，原需求和行程未被替换。请缩小范围后重试。', status_code=504,
            details={'run_id': run.run_id}) from None
    finally:
        _update_progress(run, active=False, phase=outcome)
        logger.info('planner.run_finished', extra={
            'run_id': run.run_id, 'trip_id': trip_id, 'status': outcome, 'phase': run.phase,
            'duration_ms': round((time.monotonic() - run.started) * 1000),
            'map_requests': run.map_requests, 'llm_requests': run.llm_requests,
            'total_tokens': run.usage.summary().total_tokens})
        _current.reset(token)
        with _lock:
            _active.discard(trip_id)
