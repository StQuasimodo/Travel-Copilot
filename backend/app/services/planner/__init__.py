"""按需暴露规划入口，读取运行预算子模块时不加载整条流水线。"""
from importlib import import_module
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.services.planner.normalize import PlanningConstraints, normalize_request
    from app.services.planner.pipeline import PlanResult, plan_trip
    from app.services.planner.scheduler import ScheduledDay, build_days
    from app.services.planner.validators import PlanValidator, summarise_issues


def __getattr__(name: str) -> object:
    modules = {'PlanningConstraints': 'normalize', 'normalize_request': 'normalize',
        'PlanResult': 'pipeline', 'plan_trip': 'pipeline', 'ScheduledDay': 'scheduler',
        'build_days': 'scheduler', 'PlanValidator': 'validators', 'summarise_issues': 'validators'}
    if name in modules:
        return getattr(import_module(f'.{modules[name]}', __name__), name)
    raise AttributeError(f'module {__name__!r} has no attribute {name!r}')

__all__ = [
    "PlanResult",
    "PlanValidator",
    "PlanningConstraints",
    "ScheduledDay",
    "build_days",
    "normalize_request",
    "plan_trip",
    "summarise_issues",
]
