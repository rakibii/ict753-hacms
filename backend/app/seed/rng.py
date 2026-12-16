"""Seeded random numbers, bit for bit the same as frontend/src/lib/mock/rng.ts."""
from __future__ import annotations

import math
from typing import Callable, Sequence, TypeVar

RANDOM_SEED = 20261026
MASK = 0xFFFFFFFF

Rng = Callable[[], float]
T = TypeVar("T")


def _imul(a: int, b: int) -> int:
    return (a * b) & MASK


def make_rng(seed: int) -> Rng:
    """mulberry32: small, fast and good enough for synthetic data."""
    state = seed & MASK

    def rng() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & MASK
        t = state
        t = _imul(t ^ (t >> 15), t | 1)
        t = (t ^ ((t + _imul(t ^ (t >> 7), t | 61)) & MASK)) & MASK
        return ((t ^ (t >> 14)) & MASK) / 4294967296

    return rng


def hash_string(text: str) -> int:
    """FNV-1a, as hashString() in the web interface."""
    h = 2166136261
    for ch in text:
        h = (h ^ ord(ch)) & MASK
        h = _imul(h, 16777619)
    return h


def seeded(label: str) -> Rng:
    return make_rng((RANDOM_SEED ^ hash_string(label)) & MASK)


def pick(rng: Rng, items: Sequence[T]) -> T:
    return items[math.floor(rng() * len(items))]


def int_between(rng: Rng, lo: int, hi: int) -> int:
    return lo + math.floor(rng() * (hi - lo + 1))


def gamma2(rng: Rng, scale: float) -> float:
    """Gamma(shape 2, scale) as the sum of two exponentials. Mean = 2 * scale."""
    a = math.log(1 - rng())
    b = math.log(1 - rng())
    return -scale * (a + b)


def poisson(rng: Rng, mean: float) -> int:
    """Knuth's sampler, fine for small means."""
    limit = math.exp(-mean)
    k, p = 0, 1.0
    while True:
        k += 1
        p *= rng()
        if p <= limit:
            break
    return k - 1
