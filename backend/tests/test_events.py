"""
Integration tests for POST /v1/events/{label,telemetry}.
Each test exercises a real round-trip against the running Postgres.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest


pytestmark = pytest.mark.asyncio


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Label events
# ---------------------------------------------------------------------------

async def test_label_event_happy_path(client, world, event_count):
    """Submit one object.created event; verify it lands in label_events."""
    ev = {
        "event_id": str(uuid.uuid4()),
        "task_id": world["task_id"],
        "annotator_id": world["annotator_id"],
        "ts_client": _now(),
        "payload": {
            "event_type": "object.created",
            "client_object_id": str(uuid.uuid4()),
            "class_id": world["class_id"],
            "geometry": {"shape": "bbox", "x": 10, "y": 20, "width": 100, "height": 80},
            "origin": "human",
            "drawn_with": "mouse",
        },
    }
    before = await event_count("label_events")
    r = await client.post("/v1/events/label", json={"events": [ev]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body == {"accepted": 1, "deduplicated": 0, "rejected": []}
    assert (await event_count("label_events")) == before + 1


async def test_label_event_idempotent(client, world, event_count):
    """Submitting the same event_id twice → second submission deduplicated."""
    eid = str(uuid.uuid4())
    payload_event = {
        "event_id": eid,
        "task_id": world["task_id"],
        "annotator_id": world["annotator_id"],
        "ts_client": _now(),
        "payload": {
            "event_type": "label.submitted",
            "duration_ms": 1000, "active_ms": 800, "idle_ms": 200,
        },
    }
    r1 = await client.post("/v1/events/label", json={"events": [payload_event]})
    r2 = await client.post("/v1/events/label", json={"events": [payload_event]})

    assert r1.json() == {"accepted": 1, "deduplicated": 0, "rejected": []}
    assert r2.json() == {"accepted": 0, "deduplicated": 1, "rejected": []}


async def test_label_event_fk_violation_isolated(client, world, event_count):
    """One bad event in a batch shouldn't poison the others."""
    good = {
        "event_id": str(uuid.uuid4()),
        "task_id": world["task_id"],
        "annotator_id": world["annotator_id"],
        "ts_client": _now(),
        "payload": {
            "event_type": "object.deleted",
            "client_object_id": str(uuid.uuid4()),
            "age_ms": 500,
        },
    }
    bad_task = dict(good, event_id=str(uuid.uuid4()),
                    task_id="00000000-0000-0000-0000-000000000000")

    before = await event_count("label_events")
    r = await client.post("/v1/events/label", json={"events": [good, bad_task]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["accepted"] == 1
    assert body["deduplicated"] == 0
    assert len(body["rejected"]) == 1
    assert "foreign key" in body["rejected"][0]["reason"].lower() or \
           "not present" in body["rejected"][0]["reason"].lower()
    # Verify only the good one landed.
    assert (await event_count("label_events")) == before + 1


async def test_label_event_discriminator_mismatch_rejected_by_pydantic(client, world):
    """Pydantic should reject when payload doesn't match discriminator before SQL."""
    ev = {
        "event_id": str(uuid.uuid4()),
        "task_id": world["task_id"],
        "annotator_id": world["annotator_id"],
        "ts_client": _now(),
        "payload": {"event_type": "not_a_real_event_type"},
    }
    r = await client.post("/v1/events/label", json={"events": [ev]})
    assert r.status_code == 422, r.text


# ---------------------------------------------------------------------------
# Telemetry events
# ---------------------------------------------------------------------------

async def test_telemetry_event_happy_path(client, world, event_count):
    ev = {
        "event_id": str(uuid.uuid4()),
        "session_id": str(uuid.uuid4()),
        "annotator_id": world["annotator_id"],
        "project_id": world["project_id"],
        "task_id": world["task_id"],
        "ts_client": _now(),
        "payload": {
            "event_type": "viewport.changed",
            "zoom": 1.5,
            "pan_x": 0.0,
            "pan_y": 0.0,
            "viewport_rect": [0.0, 0.0, 100.0, 100.0],
        },
    }
    before = await event_count("telemetry_events")
    r = await client.post("/v1/events/telemetry", json={"events": [ev]})
    assert r.status_code == 200, r.text
    assert r.json()["accepted"] == 1
    assert (await event_count("telemetry_events")) == before + 1


async def test_telemetry_event_batch_with_mixed_types(client, world, event_count):
    """A single batch with N different discriminated event types should all land."""
    session = str(uuid.uuid4())
    events = [
        {
            "event_id": str(uuid.uuid4()),
            "session_id": session,
            "annotator_id": world["annotator_id"],
            "ts_client": _now(),
            "payload": {
                "event_type": "session.started",
                "device_class": "desktop",
                "input_device": "mouse",
                "screen_bucket": "1440_to_4k",
                "locale": "zh-CN",
            },
        },
        {
            "event_id": str(uuid.uuid4()),
            "session_id": session,
            "annotator_id": world["annotator_id"],
            "task_id": world["task_id"],
            "ts_client": _now(),
            "payload": {
                "event_type": "task.opened",
                "has_model_prelabel": False,
            },
        },
        {
            "event_id": str(uuid.uuid4()),
            "session_id": session,
            "annotator_id": world["annotator_id"],
            "ts_client": _now(),
            "payload": {
                "event_type": "hotkey.used",
                "key": "1",
                "action": "class_select",
            },
        },
    ]
    before = await event_count("telemetry_events")
    r = await client.post("/v1/events/telemetry", json={"events": events})
    assert r.status_code == 200, r.text
    assert r.json() == {"accepted": 3, "deduplicated": 0, "rejected": []}
    assert (await event_count("telemetry_events")) == before + 3


# ---------------------------------------------------------------------------
# Append-only enforcement via trigger
# ---------------------------------------------------------------------------

async def test_append_only_label_events_blocks_direct_update(client, world):
    """The schema trigger should make UPDATE/DELETE on label_events fail.

    The API doesn't expose these, but verify the safety net still works.
    """
    import psycopg
    from api.db import conn

    eid = str(uuid.uuid4())
    await client.post("/v1/events/label", json={"events": [{
        "event_id": eid,
        "task_id": world["task_id"],
        "annotator_id": world["annotator_id"],
        "ts_client": _now(),
        "payload": {
            "event_type": "object.created",
            "client_object_id": str(uuid.uuid4()),
            "class_id": world["class_id"],
            "geometry": {"shape": "bbox", "x": 1, "y": 2, "width": 3, "height": 4},
            "origin": "human",
        },
    }]})

    async with conn() as c:
        await c.set_autocommit(True)
        async with c.cursor() as cur:
            with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
                await cur.execute(
                    "UPDATE label_events SET schema_version=2 WHERE event_id=%s",
                    (eid,),
                )
