"""按厂商、凭据和缓存策略隔离的有界缓存；并发额度按事件循环共享。"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
import hashlib
import threading
from typing import Any
from weakref import WeakKeyDictionary

from app.core.cache import TtlCache
from app.core.config import Settings

# 外层按命名空间做有界 LRU（永不整桶过期），由各子 TtlCache 独立控制 POI/路线 TTL。
_POOL_MAXSIZE = 32
_pool: OrderedDict[str, dict[str, TtlCache[str, Any]]] = OrderedDict()
_lock = threading.Lock()
_semaphores: WeakKeyDictionary[Any, dict[str, asyncio.Semaphore]] = WeakKeyDictionary()


def _namespace(settings: Settings, provider: str, base_url: str) -> str:
    credential = (settings.amap_web_service_key + '\0' + settings.amap_web_service_secret
                  if provider == 'amap' else settings.baidu_map_ak)
    return hashlib.sha256(repr((provider, base_url, credential, settings.amap_sign_enabled,
        settings.cache_poi_ttl_seconds, settings.cache_route_ttl_seconds)).encode()).hexdigest()


def map_caches(settings: Settings, provider: str, base_url: str, *, shared: bool) -> dict[str, TtlCache[str, Any]]:
    namespace = _namespace(settings, provider, base_url)
    with _lock:
        cached = _pool.get(namespace) if shared else None
        if cached is not None:
            _pool.move_to_end(namespace)
        if cached is None:
            cached = {name: TtlCache(maxsize=1024 if name == 'place' else 512,
                ttl_seconds=settings.cache_route_ttl_seconds if name == 'route' else settings.cache_poi_ttl_seconds,
                name=f'{provider}_{name}') for name in ['place', 'route', 'geocode']}
            if shared:
                _pool[namespace] = cached
                if len(_pool) > _POOL_MAXSIZE:
                    _pool.popitem(last=False)
        return cached


def map_semaphore(settings: Settings, provider: str, base_url: str) -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    namespace = _namespace(settings, provider, base_url) + f':{settings.external_api_concurrency}'
    with _lock:
        semaphores = _semaphores.setdefault(loop, {})
        return semaphores.setdefault(namespace, asyncio.Semaphore(settings.external_api_concurrency))
