"""外部调用用量与成本统计。

按 provider / operation 分开统计，便于回答"这次规划花了多少、花在哪"。
估算成本只在配置了单价时给出，否则明确标注为未知，不编造金额。
"""

from __future__ import annotations

from dataclasses import dataclass, field

from app.schemas.plan import UsageRecord, UsageSummary


@dataclass
class UsageTracker:
    """一次规划请求内的用量累加器（非线程安全，按请求创建）。"""

    _records: dict[tuple[str, str], UsageRecord] = field(default_factory=dict)
    _llm_call_count: int = 0
    _map_call_count: int = 0

    def record(
        self,
        *,
        provider: str,
        operation: str,
        calls: int = 0,
        cache_hits: int = 0,
        duration_ms: float = 0.0,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        errors: int = 0,
    ) -> None:
        key = (provider, operation)
        record = self._records.get(key)
        if record is None:
            record = UsageRecord(provider=provider, operation=operation)
            self._records[key] = record
        record.calls += calls
        record.cache_hits += cache_hits
        record.duration_ms = round(record.duration_ms + duration_ms, 1)
        record.prompt_tokens += prompt_tokens
        record.completion_tokens += completion_tokens
        record.total_tokens += prompt_tokens + completion_tokens
        record.errors += errors
        if provider == "deepseek":
            self._llm_call_count += calls
        elif provider in {"amap", "baidu"}:
            self._map_call_count += calls

    @property
    def llm_calls(self) -> int:
        return self._llm_call_count

    @property
    def map_calls(self) -> int:
        return self._map_call_count

    def summary(self, *, cost_note: str | None = None) -> UsageSummary:
        records = sorted(self._records.values(), key=lambda r: (r.provider, r.operation))
        return UsageSummary(
            records=records,
            total_tokens=sum(r.total_tokens for r in records),
            total_llm_calls=self._llm_call_count,
            total_map_calls=self._map_call_count,
            total_duration_ms=round(sum(r.duration_ms for r in records), 1),
            estimated_cost=None,
            cost_note=cost_note
            or "未内置任何模型单价（价格会变动）。Token 用量为 API 实际返回，费用请按当前官方定价自行换算。",
        )
