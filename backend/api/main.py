"""FastAPI app entrypoint. v1 surface = events ingest only."""
from __future__ import annotations

from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .db import close_pool, conn, open_pool
from .events import router as events_router


logger = logging.getLogger(__name__)

_DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:8099",
    "http://localhost:8099",
]


def _cors_origins() -> list[str]:
    raw = os.environ.get("XINGJU_CORS_ORIGINS", "")
    parsed = [o.strip() for o in raw.split(",") if o.strip()]
    return parsed or _DEFAULT_CORS_ORIGINS


CORS_ORIGINS = _cors_origins()


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        await open_pool(timeout=2.0)
    except Exception as exc:  # healthz must stay reachable when Postgres is down.
        detail = str(exc).split("\n", 1)[0]
        logger.warning("Postgres pool unavailable at startup: %s", detail)
        await close_pool()

    try:
        yield
    finally:
        await close_pool()


app = FastAPI(
    title="Xingju Annotation Platform",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(events_router)


async def _db_health_detail() -> str | None:
    try:
        async with conn(timeout=0.5) as c:
            async with c.cursor() as cur:
                await cur.execute("SELECT 1")
                await cur.fetchone()
    except Exception as exc:
        await close_pool()
        return str(exc).split("\n", 1)[0]
    return None


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    db_error = await _db_health_detail()
    if db_error:
        return {"status": "ok", "db": "unavailable", "detail": db_error}
    return {"status": "ok", "db": "connected"}
