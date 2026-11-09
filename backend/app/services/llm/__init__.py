from typing import TYPE_CHECKING

from app.services.llm.usage import UsageTracker

if TYPE_CHECKING:
    from app.services.llm.service import LLMService, validate_selection_against_candidates


def __getattr__(name: str) -> object:
    # runtime 读取 usage 时不能反过来提前导入依赖 runtime 的模型客户端。
    if name in {'LLMService', 'validate_selection_against_candidates'}:
        from app.services.llm import service
        return getattr(service, name)
    raise AttributeError(f'module {__name__!r} has no attribute {name!r}')

__all__ = ["LLMService", "UsageTracker", "validate_selection_against_candidates"]
