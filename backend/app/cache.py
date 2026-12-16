"""A small cache for the 12-month calculations (KPIs, the scenario baseline).

Entries are keyed by the data version, which every committed write moves on, and also
expire after a short time as a safety net (several API processes each keep their own).
"""
from __future__ import annotations

import threading
import time
from typing import Any, Callable

_lock = threading.Lock()
_version = 0
_store: dict[tuple, tuple[float, Any]] = {}


def bump() -> None:
    global _version
    with _lock:
        _version += 1
        _store.clear()


def cached(key: tuple, fn: Callable[[], Any], ttl: float = 60.0) -> Any:
    now = time.monotonic()
    full = (key, _version)
    hit = _store.get(full)
    if hit is not None and hit[0] > now:
        return hit[1]
    value = fn()
    with _lock:
        if len(_store) > 256:
            _store.clear()
        _store[full] = (now + ttl, value)
    return value


def clear() -> None:
    with _lock:
        _store.clear()
