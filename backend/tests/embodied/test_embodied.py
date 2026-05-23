"""Tests for embodied-AI sub-task segment annotation."""
from __future__ import annotations

import json
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from api.embodied.schema import SubtaskSegment


class TestSubtaskSegmentSchema:
    def test_valid_segment_constructs(self):
        s = SubtaskSegment(
            annotator_id=uuid4(),
            episode_index=0,
            start_frame=10,
            end_frame=50,
            skill_id="reach",
        )
        assert s.start_frame == 10
        assert s.end_frame == 50
        assert s.success is None  # new optional field

    def test_end_frame_must_exceed_start(self):
        with pytest.raises(ValidationError, match="start_frame.*must be < end_frame"):
            SubtaskSegment(
                annotator_id=uuid4(),
                episode_index=0,
                start_frame=50,
                end_frame=50,  # equal is invalid
                skill_id="reach",
            )

    def test_success_flag_round_trips(self):
        s = SubtaskSegment(
            annotator_id=uuid4(),
            episode_index=0,
            start_frame=0,
            end_frame=10,
            skill_id="grasp",
            success=True,
        )
        assert s.success is True
        s2 = SubtaskSegment.model_validate_json(s.model_dump_json())
        assert s2.success is True


@pytest.fixture
def embodied_app(tmp_path, monkeypatch):
    """Standalone FastAPI app with only the embodied router — no DB pool."""
    monkeypatch.setenv("XINGJU_EMBODIED_DATA_ROOT", str(tmp_path))
    from fastapi import FastAPI
    from api.embodied.routes import router

    app = FastAPI()
    app.include_router(router)
    return app


@pytest.fixture
def client(embodied_app):
    return TestClient(embodied_app)


class TestPostSegments:
    def test_writes_jsonl_at_expected_path(self, client, tmp_path):
        ann = "550e8400-e29b-41d4-a716-446655440000"
        body = {
            "episode_id": "demo_episode",
            "annotator_id": ann,
            "segments": [
                {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
                 "end_frame": 50, "skill_id": "reach"},
                {"annotator_id": ann, "episode_index": 0, "start_frame": 50,
                 "end_frame": 100, "skill_id": "grasp"},
            ],
        }
        r = client.post("/api/embodied/segments", json=body)
        assert r.status_code == 200, r.text
        assert r.json()["written"] == 2
        out = tmp_path / "demo_episode" / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"
        assert out.exists()
        lines = out.read_text().strip().split("\n")
        assert len(lines) == 2
        assert json.loads(lines[0])["skill_id"] == "reach"

    def test_rejects_bad_frame_order(self, client):
        ann = str(uuid4())
        body = {
            "episode_id": "demo_episode",
            "annotator_id": ann,
            "segments": [
                {"annotator_id": ann, "episode_index": 0, "start_frame": 50,
                 "end_frame": 10, "skill_id": "reach"},  # end < start
            ],
        }
        r = client.post("/api/embodied/segments", json=body)
        assert r.status_code == 422

    def test_creates_annotator_subdir(self, client, tmp_path):
        ann = str(uuid4())
        client.post("/api/embodied/segments", json={
            "episode_id": "demo_episode",
            "annotator_id": ann,
            "segments": [{"annotator_id": ann, "episode_index": 0,
                          "start_frame": 0, "end_frame": 10, "skill_id": "idle"}],
        })
        assert (tmp_path / "demo_episode" / "meta" / "annotations" / ann).is_dir()

    def test_full_replace_overwrites(self, client, tmp_path):
        ann = str(uuid4())
        # First POST: 3 segments
        client.post("/api/embodied/segments", json={
            "episode_id": "demo_episode",
            "annotator_id": ann,
            "segments": [
                {"annotator_id": ann, "episode_index": 0, "start_frame": i*10,
                 "end_frame": i*10+5, "skill_id": "reach"} for i in range(3)
            ],
        })
        # Second POST: 1 segment
        client.post("/api/embodied/segments", json={
            "episode_id": "demo_episode",
            "annotator_id": ann,
            "segments": [{"annotator_id": ann, "episode_index": 0,
                          "start_frame": 100, "end_frame": 200, "skill_id": "place"}],
        })
        out = tmp_path / "demo_episode" / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"
        lines = out.read_text().strip().split("\n")
        assert len(lines) == 1
        assert json.loads(lines[0])["skill_id"] == "place"

    def test_rejects_path_traversal_in_episode_id(self, client):
        ann = str(uuid4())
        body = {
            "episode_id": "../../etc/pwn",
            "annotator_id": ann,
            "segments": [{"annotator_id": ann, "episode_index": 0,
                          "start_frame": 0, "end_frame": 10, "skill_id": "reach"}],
        }
        r = client.post("/api/embodied/segments", json=body)
        assert r.status_code == 422


class TestGetSegments:
    def test_empty_when_no_file(self, client):
        ann = str(uuid4())
        r = client.get(f"/api/embodied/segments?episode_id=demo_episode&annotator_id={ann}")
        assert r.status_code == 200
        assert r.json() == []

    def test_round_trip(self, client):
        ann = str(uuid4())
        seg = {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
               "end_frame": 50, "skill_id": "reach", "success": True}
        client.post("/api/embodied/segments", json={
            "episode_id": "demo_episode",
            "annotator_id": ann,
            "segments": [seg],
        })
        r = client.get(f"/api/embodied/segments?episode_id=demo_episode&annotator_id={ann}")
        assert r.status_code == 200
        got = r.json()
        assert len(got) == 1
        assert got[0]["skill_id"] == "reach"
        assert got[0]["success"] is True

    def test_rejects_path_traversal_in_get(self, client):
        ann = str(uuid4())
        r = client.get(f"/api/embodied/segments?episode_id=../../etc/pwn&annotator_id={ann}")
        assert r.status_code == 422
