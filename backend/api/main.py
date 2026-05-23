"""FastAPI app entrypoint. v1 surface = events ingest only."""
from __future__ import annotations

from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .db import close_pool, conn, open_pool
from .events import router as events_router
from .embodied.routes import router as embodied_router


logger = logging.getLogger(__name__)
_db_startup_error: str | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _db_startup_error
    try:
        await open_pool(timeout=2.0)
        _db_startup_error = None
    except Exception as exc:  # healthz must stay reachable when Postgres is down.
        _db_startup_error = str(exc).split("\n", 1)[0]
        logger.warning("Postgres pool unavailable at startup: %s", _db_startup_error)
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
    allow_origins=[
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5500",
        "http://localhost:5500",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(events_router)
app.include_router(embodied_router)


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
    global _db_startup_error
    db_error = await _db_health_detail()
    if db_error:
        _db_startup_error = db_error
        return {"status": "ok", "db": "unavailable", "detail": db_error}
    _db_startup_error = None
    return {"status": "ok", "db": "connected"}
