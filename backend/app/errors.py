"""Error responses.

Every error body is {"detail": "..."}, plus "field" when one form field should be marked,
and extra keys where a screen needs them (the 409 booking conflict, leave decisions).
"""
from __future__ import annotations

from typing import Any, NoReturn


class ApiError(Exception):
    def __init__(self, status: int, detail: str, **extra: Any) -> None:
        super().__init__(detail)
        self.status = status
        self.body: dict[str, Any] = {"detail": detail, **extra}


def fail(status: int, detail: str, **extra: Any) -> NoReturn:
    raise ApiError(status, detail, **extra)


SESSION_ENDED = "Your session ended. Sign in again to continue."
