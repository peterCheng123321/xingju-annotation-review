"""
Pytest fixtures. Each test gets a fresh project + media + task + class so it
can submit events with valid FK targets. Schema is reset once per test session
via DROP/CREATE SCHEMA + replay of schema.sql (cheap on a local container).
"""
from __future__ import annotations

import os
import pathlib
import sys
import uuid
from typing import AsyncIterator

import httpx
import psycopg
import pytest
from asgi_lifespan import LifespanManager


# Make api.* importable without installing the package.
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from api.db import DSN, conn   # noqa: E402
from api.main import app       # noqa: E402


SCHEMA_PATH = ROOT / "db" / "schema.sql"


@pytest.fixture(scope="session", autouse=True)
def reset_schema():
    """Once per test session: nuke + replay the schema."""
    with psycopg.connect(DSN, autocommit=True) as c:
        with c.cursor() as cur:
            cur.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
            cur.execute(SCHEMA_PATH.read_text())
    yield


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with LifespanManager(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as c:
            yield c


@pytest.fixture
async def world():
    """
    Insert a minimal FK chain: annotator + project + class + media + task.
    Returns the IDs so tests can build event payloads referencing them.
    """
    ann_id = uuid.uuid4()
    proj_id = uuid.uuid4()
    cls_id = uuid.uuid4()
    media_id = uuid.uuid4()
    task_id = uuid.uuid4()

    async with conn() as c:
        await c.set_autocommit(True)
        async with c.cursor() as cur:
            await cur.execute(
                "INSERT INTO annotators (id, email, display_name, role) "
                "VALUES (%s, %s, %s, 'admin')",
                (str(ann_id), f"test+{ann_id}@x", "T"),
            )
            await cur.execute(
                "INSERT INTO projects (id, slug, display_name, created_by) "
                "VALUES (%s, %s, %s, %s)",
                (str(proj_id), f"p-{ann_id.hex[:8]}", "P", str(ann_id)),
            )
            await cur.execute(
                "INSERT INTO classes (id, project_id, slug, display_name) "
                "VALUES (%s, %s, 'lesion', 'Lesion')",
                (str(cls_id), str(proj_id)),
            )
            sha = ann_id.hex + ann_id.hex   # 64 hex chars
            await cur.execute(
                """INSERT INTO media (id, project_id, storage_uri, sha256,
                                       width_px, height_px, mime_type, bytes,
                                       de_identified, pixel_phi_status, uploaded_by)
                   VALUES (%s, %s, 's3://b/k', %s, 100, 100, 'image/png', 1,
                           TRUE, 'clean', %s)""",
                (str(media_id), str(proj_id), sha, str(ann_id)),
            )
            await cur.execute(
                "INSERT INTO tasks (id, project_id, media_id) VALUES (%s, %s, %s)",
                (str(task_id), str(proj_id), str(media_id)),
            )

    yield {
        "annotator_id": str(ann_id),
        "project_id": str(proj_id),
        "class_id": str(cls_id),
        "media_id": str(media_id),
        "task_id": str(task_id),
    }


@pytest.fixture
async def event_count():
    """Returns a function `cnt(table) -> int` for assertions."""
    async def _cnt(table: str) -> int:
        async with conn() as c:
            async with c.cursor() as cur:
                await cur.execute(f"SELECT count(*) FROM {table}")  # noqa: S608 (test-only)
                row = await cur.fetchone()
                return row[0] if row else 0
    return _cnt
