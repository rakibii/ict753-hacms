"""HACMS API entry point.

    cd backend && uvicorn app.main:app --reload          interactive documentation at /docs

Healthcare Appointment and Capacity Management System, ICT753 Project 03. Synthetic data only:
no real patient data, no live integrations, and no message ever reaches a real person.
"""
from __future__ import annotations

import logging
import threading
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import clock, reminders
from .config import get_settings
from .db import dispose, engine, row
from .errors import ApiError
from .routers import admin, analytics, auth, demo, desk, manage, people, schedule
from .schemas import Health

log = logging.getLogger("hacms")


def _reminder_ticker(stop: threading.Event, every: int) -> None:
    """The simulated dispatcher: marks due reminders sent or failed, about once a minute."""
    while not stop.wait(every):
        try:
            with engine().begin() as conn:
                reminders.process_due(conn, clock.now())
        except Exception:  # pragma: no cover - keep ticking; the next request retries too
            log.exception("reminder tick failed")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    clock.configure(settings.demo_now, settings.timezone)
    if settings.migrate_on_start:
        from .migrate import upgrade

        upgrade()
    if settings.seed_on_start or settings.reseed_if_stale:
        from .cli import seed

        counts = seed(if_empty=True, if_stale=settings.reseed_if_stale)
        if counts:
            log.warning("Synthetic data loaded: %s", counts)
    stop = threading.Event()
    ticker = None
    if settings.reminder_tick_seconds > 0:
        ticker = threading.Thread(target=_reminder_ticker, args=(stop, settings.reminder_tick_seconds), daemon=True)
        ticker.start()
    yield
    stop.set()
    if ticker:
        ticker.join(timeout=2)
    dispose()


app = FastAPI(
    title="HACMS API",
    version="1.0.0",
    description=(
        "Healthcare Appointment and Capacity Management System, ICT753 Industry Project 03.\n\n"
        "Sign in with `POST /auth/login`, then send the token as `Authorization: Bearer <token>`. "
        "Every request is authorised on the server by role and clinic, and every refusal is audited.\n\n"
        "**Synthetic data only.** No real patient data, no live integrations, no real email or SMS."),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Server-Timing"],
)


@app.middleware("http")
async def timing(request: Request, call_next):
    """Server-Timing lets the browser's developer tools show how long each request took (NFR-2)."""
    started = time.perf_counter()
    response = await call_next(request)
    response.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - started) * 1000:.1f}"
    return response


@app.exception_handler(ApiError)
async def api_error(_request: Request, exc: ApiError) -> JSONResponse:
    headers = {"WWW-Authenticate": "Bearer"} if exc.status == 401 else None
    return JSONResponse(exc.body, status_code=exc.status, headers=headers)


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    first = errors[0] if errors else {}
    loc = [str(p) for p in first.get("loc", [])]
    if loc and loc[0] == "path":
        return JSONResponse({"detail": "not found"}, status_code=404)
    field = loc[-1] if len(loc) > 1 else None
    message = first.get("msg", "The request is not valid.")
    body: dict[str, Any] = {"detail": f"{field}: {message}" if field else message}
    if field:
        body["field"] = field
    return JSONResponse(body, status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
    detail = exc.detail if isinstance(exc.detail, str) else "The request failed."
    if exc.status_code == 404:
        detail = "not found"
    elif exc.status_code == 405:
        detail = "method not allowed"
    return JSONResponse({"detail": detail}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def unexpected(_request: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error", exc_info=exc)
    return JSONResponse({"detail": "The server could not complete the request."}, status_code=500)


for module in (auth, desk, people, schedule, manage, analytics, admin, demo):
    app.include_router(module.router)


@app.get("/health", response_model=Health, tags=["meta"], summary="Liveness, the server clock and the data's date")
def health() -> dict[str, Any]:
    settings = get_settings()
    database, seeded = "ok", None
    try:
        with engine().connect() as conn:
            conn.execute(text("SELECT 1"))
            found = row(conn, "SELECT value FROM app_meta WHERE key = 'seededFor'")
            seeded = found["value"] if found else None
    except Exception:
        database = "unavailable"
    return {"status": "ok" if database == "ok" else "degraded", "now": clock.iso(clock.now()), "database": database,
            "demoTools": settings.demo_tools, "seededFor": seeded}
