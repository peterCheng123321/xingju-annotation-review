"""Tests for GET /datasets, /datasets/{id}/episodes, /datasets/{id}/episodes/{ix}."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient

from api.embodied.routes import router
from tests.embodied.fixtures import build_synthetic_lerobot_dataset


@pytest.fixture
def recorded_client(tmp_path, monkeypatch):
    """App with the embodied router + cache static mount, env pointed at a
    synthetic recorded dataset. Mirrors the wiring main.py performs."""
    ds_root = build_synthetic_lerobot_dataset(tmp_path / "ds", n_episodes=2, fps=10)
    cache_root = tmp_path / "cache"
    cache_root.mkdir()
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(ds_root))
    monkeypatch.setenv("XINGJU_EMBODIED_CACHE_ROOT", str(cache_root))
    monkeypatch.setenv("XINGJU_EMBODIED_DATA_ROOT", str(tmp_path / "ann"))

    app = FastAPI()
    app.include_router(router)
    app.mount(
        "/embodied-cache",
        StaticFiles(directory=str(cache_root), check_dir=False),
        name="embodied-cache",
    )
    return TestClient(app), ds_root, cache_root


def test_list_datasets_includes_demo_and_recorded(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets")
    assert r.status_code == 200, r.text
    ids = [d["id"] for d in r.json()]
    assert "demo" in ids
    assert "recorded" in ids


def test_list_episodes_for_recorded(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets/recorded/episodes")
    assert r.status_code == 200, r.text
    eps = r.json()
    assert len(eps) == 2
    ep0 = eps[0]
    assert ep0["episode_index"] == 0
    assert "task" in ep0 and "length" in ep0 and "fps" in ep0
    assert ep0["has_annotations"] is False


def test_list_episodes_has_annotations_true_when_annotator_file_present(recorded_client):
    client, ds_root, _ = recorded_client
    annotator_id = "11111111-1111-1111-1111-111111111111"
    ann_dir = ds_root / "meta" / "annotations" / annotator_id
    ann_dir.mkdir(parents=True, exist_ok=True)
    seg_line = (
        f'{{"annotator_id":"{annotator_id}",'
        '"episode_index":0,"start_frame":0,"end_frame":2,"skill_id":"reach"}\n'
    )
    (ann_dir / "subtask_segments.v1.jsonl").write_text(seg_line)
    r = client.get("/api/embodied/datasets/recorded/episodes")
    assert r.status_code == 200, r.text
    eps = r.json()
    ep0 = next(e for e in eps if e["episode_index"] == 0)
    assert ep0["has_annotations"] is True
    # Episode 1 has no annotation — must remain False.
    ep1 = next(e for e in eps if e["episode_index"] == 1)
    assert ep1["has_annotations"] is False


def test_list_episodes_unknown_dataset_404(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets/bogus/episodes")
    assert r.status_code == 404


def test_get_episode_bundle_materializes(recorded_client):
    client, _, cache_root = recorded_client
    r = client.get("/api/embodied/datasets/recorded/episodes/0")
    assert r.status_code == 200, r.text
    body = r.json()
    # Bundle URLs point at the cache static mount.
    for key in ("video_url", "sprite_url", "proprio_url"):
        assert body[key].startswith("/embodied-cache/"), body[key]
    assert body["meta"]["episode_index"] == 0
    assert body["meta"]["fps"] == 10
    # gold is null when no _gold file exists.
    assert body["gold"] is None
    # The static file the URL names actually exists on disk now.
    rel = body["video_url"][len("/embodied-cache/"):]
    assert (cache_root / rel).exists()


def test_get_episode_bundle_is_idempotent(recorded_client):
    client, _, _ = recorded_client
    r1 = client.get("/api/embodied/datasets/recorded/episodes/0")
    r2 = client.get("/api/embodied/datasets/recorded/episodes/0")
    assert r1.status_code == 200 and r2.status_code == 200
    assert r1.json()["video_url"] == r2.json()["video_url"]


def test_get_episode_bundle_serves_via_static_mount(recorded_client):
    client, _, _ = recorded_client
    body = client.get("/api/embodied/datasets/recorded/episodes/0").json()
    # The clip is fetchable through the mounted static route.
    vr = client.get(body["video_url"])
    assert vr.status_code == 200
    assert int(vr.headers["content-length"]) > 0


def test_get_episode_bundle_gold_loaded_when_present(recorded_client):
    client, ds_root, _ = recorded_client
    gold_dir = ds_root / "meta" / "annotations" / "_gold"
    gold_dir.mkdir(parents=True, exist_ok=True)
    gold_line = (
        '{"annotator_id":"00000000-0000-0000-0000-000000000000",'
        '"episode_index":0,"start_frame":0,"end_frame":3,"skill_id":"reach"}\n'
    )
    (gold_dir / "subtask_segments.v1.jsonl").write_text(gold_line)
    body = client.get("/api/embodied/datasets/recorded/episodes/0").json()
    assert body["gold"] is not None
    assert len(body["gold"]) == 1
    assert body["gold"][0]["skill_id"] == "reach"


def test_get_episode_bundle_unknown_dataset_404(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets/bogus/episodes/0")
    assert r.status_code == 404


@pytest.fixture
def demo_client(tmp_path, monkeypatch):
    """App with the embodied router + the /embodied-assets mount pointing at the
    real built-in demo dir. No recorded dataset env — exercises the zero-config
    demo default, which is served off assets/embodied, NOT the reader."""
    from pathlib import Path

    monkeypatch.delenv("XINGJU_EMBODIED_DATASET_ROOT", raising=False)
    monkeypatch.setenv("XINGJU_EMBODIED_CACHE_ROOT", str(tmp_path / "cache"))
    monkeypatch.setenv("XINGJU_EMBODIED_DATA_ROOT", str(tmp_path / "ann"))
    # assets/embodied resolves from this test file: tests/embodied/ -> parents[3]
    # (tests/embodied/ -> tests/ -> backend/ -> projects/ == repo root).
    demo_dir = Path(__file__).resolve().parents[3] / "assets" / "embodied"

    app = FastAPI()
    app.include_router(router)
    app.mount(
        "/embodied-assets",
        StaticFiles(directory=str(demo_dir), check_dir=False),
        name="embodied-assets",
    )
    return TestClient(app)


def test_demo_episode_list_is_single_episode(demo_client):
    r = demo_client.get("/api/embodied/datasets/demo/episodes")
    assert r.status_code == 200, r.text
    eps = r.json()
    assert len(eps) == 1
    assert eps[0]["episode_index"] == 0
    assert eps[0]["fps"] == 15  # from assets/embodied/episode_meta.json
    assert eps[0]["length"] == 167


def test_demo_episode_bundle_served_from_assets(demo_client):
    r = demo_client.get("/api/embodied/datasets/demo/episodes/0")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["video_url"] == "/embodied-assets/demo_episode.mp4"
    assert body["sprite_url"] == "/embodied-assets/sprite.png"
    assert body["proprio_url"] == "/embodied-assets/demo_episode.gripper.json"
    assert body["meta"]["episode_index"] == 0
    assert body["meta"]["total_frames"] == 167
    # demo gold is the legacy JSON array shape (no annotator_id).
    assert isinstance(body["gold"], list) and len(body["gold"]) == 3
    assert body["gold"][0]["skill_id"] == "reach"
    # The video is actually fetchable through the mounted static route.
    vr = demo_client.get(body["video_url"])
    assert vr.status_code == 200
    assert int(vr.headers["content-length"]) > 0


def test_demo_episode_out_of_range_404(demo_client):
    r = demo_client.get("/api/embodied/datasets/demo/episodes/1")
    assert r.status_code == 404
