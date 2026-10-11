"""进程内 TTL + LRU 缓存。

为什么不用 Redis：MVP 是单机单进程部署，引入额外中间件只会增加运维成本
（见 AGENTS.md §3.10）。缓存接口被收敛在这里，未来替换成 Redis 时只需改这一处。

缓存纪律：遵守服务商规则，路线结果 TTL 短（默认 30 分钟），POI 详情较长（默认 24 小时）。
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Generic, TypeVar

K = TypeVar("K")
V = TypeVar("V")


@dataclass(slots=True)
class _Entry(Generic[V]):
    value: V
    expires_at: float


class TtlCache(Generic[K, V]):
    """线程安全的 TTL + LRU 缓存。

    FastAPI 的同步路由在线程池中执行，因此必须加锁。
    """

    def __init__(self, *, maxsize: int = 512, ttl_seconds: float = 300.0, name: str = "cache") -> None:
        if maxsize <= 0:
            raise ValueError("maxsize must be positive")
        self._maxsize = maxsize
        self._ttl = ttl_seconds
        self._name = name
        self._entries: OrderedDict[K, _Entry[V]] = OrderedDict()
        self._lock = threading.Lock()
        self._hits = 0
        self._misses = 0

    def get(self, key: K) -> V | None:
        if self._ttl <= 0:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                self._misses += 1
                return None
            if entry.expires_at <= now:
                del self._entries[key]
                self._misses += 1
                return None
            self._entries.move_to_end(key)
            self._hits += 1
            return entry.value

    def set(self, key: K, value: V, *, ttl_seconds: float | None = None) -> None:
        ttl = self._ttl if ttl_seconds is None else ttl_seconds
        if ttl <= 0:
            return
        with self._lock:
            self._entries[key] = _Entry(value=value, expires_at=time.monotonic() + ttl)
            self._entries.move_to_end(key)
            while len(self._entries) > self._maxsize:
                self._entries.popitem(last=False)

    def get_or_set(self, key: K, factory, *, ttl_seconds: float | None = None) -> tuple[V, bool]:
        """返回 (值, 是否命中缓存)。

        注意：factory 在锁外执行，避免慢速网络调用阻塞其他缓存访问；
        代价是并发首次请求可能重复计算，对本项目可接受。
        """
        cached = self.get(key)
        if cached is not None:
            return cached, True
        value = factory()
        self.set(key, value, ttl_seconds=ttl_seconds)
        return value, False

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def stats(self) -> dict[str, int | float | str]:
        with self._lock:
            total = self._hits + self._misses
            return {
                "name": self._name,
                "size": len(self._entries),
                "maxsize": self._maxsize,
                "ttl_seconds": self._ttl,
                "hits": self._hits,
                "misses": self._misses,
                "hit_rate": round(self._hits / total, 3) if total else 0.0,
            }
