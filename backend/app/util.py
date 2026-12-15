"""Rounding shared by the rules and the seed."""
from __future__ import annotations

import math


def js_round(x: float) -> int:
    """Round half up, as JavaScript's Math.round does (Python's round() rounds half to even)."""
    return math.floor(x + 0.5)
