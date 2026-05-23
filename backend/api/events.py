"""
POST /v1/events/{label,telemetry} — append-only ingest with idempotency.

Design notes:
- Idempotency is the PRIMARY KEY constraint on event_id. ON CONFLICT DO NOTHING
  + RETURNING lets us count accepted vs deduplicated cheaply.
- Each event is its own transaction (autocommit). A FK/CHECK/trigger violation
  on one event does NOT abort the batch — that event lands in `rejected` with
  a reason, and the others proceed.
- Mutation is enforced append-only by the DB triggers; we don't need
  application-level guards beyond input validation.
- Pydantic discriminated unions validate payload shape at ingest. The DB
  CHECK constraints (label_events_discriminator_match,
  telemetry_events_discriminator_match) are the second wall.
"""
from __future__ import annotations

import json
from typing import Any

import psycopg
from fastapi import APIRouter

from .db import conn
from .models import (
    EventIngestResponse,
    LabelEventBatch,
    LabelEventIn,
    TelemetryEventBatch,
    TelemetryEventIn,
)


router = APIRouter(prefix="/v1/events", tags=["events"])


_SQL_INSERT_LABEL_EVENT = """
INSERT INTO label_events
  (event_id, task_id, annotator_id, event_type, payload, schema_version, ts_client)
VALUES
  (%s, %s, %s, %s, %s::jsonb, %s, %s)
ON CONFLICT (event_id) DO NOTHING
"""

_SQL_INSERT_TELEMETRY_EVENT = """
INSERT INTO telemetry_events
  (event_id, session_id, annotator_id, project_id, task_id,
   event_type, payload, schema_version, ts_client)
VALUES
  (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
ON CONFLICT (event_id) DO NOTHING
"""


def _label_row(ev: LabelEventIn) -> tuple:
    payload_dict: dict[str, Any] = ev.payload.model_dump(mode="json")
    return (
        str(ev.event_id),
        str(ev.task_id),
        str(ev.annotator_id),
        ev.payload.event_type,
        json.dumps(payload_dict),
        ev.schema_version,
        ev.ts_client,
    )


def _telemetry_row(ev: TelemetryEventIn) -> tuple:
    payload_dict: dict[str, Any] = ev.payload.model_dump(mode="json")
    return (
        str(ev.event_id),
        str(ev.session_id),
        str(ev.annotator_id),
        str(ev.project_id) if ev.project_id else None,
        str(ev.task_id) if ev.task_id else None,
        ev.payload.event_type,
        json.dumps(payload_dict),
        ev.schema_version,
        ev.ts_client,
    )


def _short_error(exc: BaseException) -> str:
    # Postgres errors carry diag info that's nicer than the full SQL state dump.
    diag = getattr(exc, "diag", None)
    if diag is not None and getattr(diag, "message_primary", None):
        return diag.message_primary
    return str(exc).split("\n", 1)[0][:300]


async def _ingest(
    rows: list[tuple],
    event_ids: list[str],
    sql: str,
) -> EventIngestResponse:
    accepted = 0
    deduplicated = 0
    rejected: list[dict[str, Any]] = []

    async with conn() as c:
        await c.set_autocommit(True)
        async with c.cursor() as cur:
            for event_id, row in zip(event_ids, rows):
                try:
                    await cur.execute(sql, row)
                    if cur.rowcount == 1:
                        accepted += 1
                    else:
                        # ON CONFLICT DO NOTHING returned 0 rows — dup event_id
                        deduplicated += 1
                except (
                    psycopg.errors.ForeignKeyViolation,
                    psycopg.errors.CheckViolation,
                    psycopg.errors.RaiseException,   # triggers RAISE EXCEPTION
                    psycopg.errors.UniqueViolation,
                    psycopg.errors.NotNullViolation,
                ) as e:
                    rejected.append({"event_id": event_id, "reason": _short_error(e)})
                except psycopg.errors.InFailedSqlTransaction:
                    # Should not happen in autocommit mode; defensive.
                    rejected.append({"event_id": event_id, "reason": "tx_failed"})

    return EventIngestResponse(
        accepted=accepted,
        deduplicated=deduplicated,
        rejected=rejected,
    )


@router.post("/label", response_model=EventIngestResponse)
async def ingest_label_events(batch: LabelEventBatch) -> EventIngestResponse:
    rows = [_label_row(ev) for ev in batch.events]
    ids = [str(ev.event_id) for ev in batch.events]
    return await _ingest(rows, ids, _SQL_INSERT_LABEL_EVENT)


@router.post("/telemetry", response_model=EventIngestResponse)
async def ingest_telemetry_events(batch: TelemetryEventBatch) -> EventIngestResponse:
    rows = [_telemetry_row(ev) for ev in batch.events]
    ids = [str(ev.event_id) for ev in batch.events]
    return await _ingest(rows, ids, _SQL_INSERT_TELEMETRY_EVENT)
