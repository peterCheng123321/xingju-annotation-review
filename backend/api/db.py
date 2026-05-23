"""
Async Postgres connection pool. One pool per process.

Lifecycle is owned by the FastAPI app (lifespan handler in main.py); tests open
the pool via the same hook through asgi-lifespan.
"""
from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import AsyncIterator

import psycopg
from psycopg_pool import AsyncConnectionPool


DSN = os.environ.get(
    "XINGJU_DSN",
    "postgres://postgres:debug@localhost:55432/xingju",
)


_pool: AsyncConnectionPool | None = None


async def open_pool(timeout: float | None = None) -> AsyncConnectionPool:
    global _pool
    if _pool is None:
        _pool = AsyncConnectionPool(DSN, min_size=2, max_size=10, open=False)
        await _pool.open()
        if timeout is None:
            await _pool.wait()
        else:
            await _pool.wait(timeout=timeout)
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


@asynccontextmanager
async def conn(timeout: float | None = None) -> AsyncIterator[psycopg.AsyncConnection]:
    pool = await open_pool(timeout=timeout)
    async with pool.connection() as c:
        yield c
