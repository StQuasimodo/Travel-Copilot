"""结构化日志与请求级计时。

设计约束（见 AGENTS.md §3.6）：
- 绝不记录密钥、Authorization 头、完整请求体。
- 外部调用的耗时与用量按 provider 分开统计，便于成本归因。
"""

from __future__ import annotations

import json
import logging
import re
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from app.core.config import get_settings

_CONFIGURED = False

# 这些键一旦出现在日志 extra 中会被替换，避免误把密钥写进日志
_REDACTED_KEYS = frozenset(
    {
        "api_key",
        "apikey",
        "authorization",
        "key",
        "password",
        "secret",
        "security_code",
        "securityjscode",
        "token",
        "access_token",
    }
)

_REDACTED = "[redacted]"
_QUERY_SECRET_RE = re.compile(
    r"([?&])(key|ak|sig|api_key|apikey|token|access_token|secret|securityjscode)=([^&\s\"']+)",
    re.IGNORECASE,
)


def redact_secrets(text: str) -> str:
    """兜底脱敏日志/异常字符串中可能出现的 URL 查询参数密钥。"""
    return _QUERY_SECRET_RE.sub(rf"\1\2={_REDACTED}", text)


def _sanitize(value: Any, depth: int = 0) -> Any:
    if depth > 4:
        return "[truncated]"
    if isinstance(value, str):
        return redact_secrets(value)
    if isinstance(value, dict):
        return {
            str(k): (_REDACTED if str(k).lower() in _REDACTED_KEYS else _sanitize(v, depth + 1))
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_sanitize(item, depth + 1) for item in value[:50]]
    return value


class JsonFormatter(logging.Formatter):
    """输出 JSON 行，便于后续接入日志采集。"""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key.startswith("_") or key in _RESERVED_LOG_KEYS:
                continue
            payload[key] = _sanitize(value)
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


class TextFormatter(logging.Formatter):
    """开发期可读格式，附带关键结构化字段。"""

    _EXTRA_KEYS = (
        "request_id",
        "run_id",
        "phase",
        "map_requests",
        "llm_requests",
        "provider",
        "endpoint",
        "duration_ms",
        "status",
        "attempt",
        "cache_hit",
        "prompt_tokens",
        "completion_tokens",
        "total_tokens",
        "trip_id",
        "plan_version",
    )

    def format(self, record: logging.LogRecord) -> str:
        base = super().format(record)
        extras = []
        for key in self._EXTRA_KEYS:
            value = getattr(record, key, None)
            if value is not None:
                extras.append(f"{key}={value}")
        if extras:
            return f"{base} | {' '.join(extras)}"
        return base


_RESERVED_LOG_KEYS = frozenset(
    {
        "args",
        "asctime",
        "created",
        "exc_info",
        "exc_text",
        "filename",
        "funcName",
        "levelname",
        "levelno",
        "lineno",
        "message",
        "module",
        "msecs",
        "msg",
        "name",
        "pathname",
        "process",
        "processName",
        "relativeCreated",
        "stack_info",
        "taskName",
        "thread",
        "threadName",
    }
)


def configure_logging() -> None:
    global _CONFIGURED
    if _CONFIGURED:
        return

    settings = get_settings()
    handler = logging.StreamHandler(sys.stdout)
    if settings.log_json:
        handler.setFormatter(JsonFormatter())
    else:
        handler.setFormatter(TextFormatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s"))

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(settings.log_level.upper())

    # httpx 会把每个请求打成 INFO，噪音过大
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)

    _CONFIGURED = True


def get_logger(name: str) -> logging.Logger:
    configure_logging()
    return logging.getLogger(name)


@contextmanager
def timed(logger: logging.Logger, message: str, **fields: Any) -> Iterator[dict[str, Any]]:
    """记录一段代码的耗时；异常时记录失败原因后继续抛出。

    用法::

        with timed(logger, "amap.place_text", provider="amap") as ctx:
            ctx["result_count"] = len(items)
    """
    started = time.perf_counter()
    context: dict[str, Any] = dict(fields)
    try:
        yield context
    except Exception as exc:
        duration_ms = round((time.perf_counter() - started) * 1000, 1)
        logger.warning(
            f"{message} failed",
            extra={**context, "duration_ms": duration_ms, "status": "error", "error": str(exc)},
        )
        raise
    else:
        duration_ms = round((time.perf_counter() - started) * 1000, 1)
        logger.info(message, extra={**context, "duration_ms": duration_ms, "status": "ok"})
