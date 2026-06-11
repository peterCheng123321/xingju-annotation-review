"""Tests for the embodied-only platform MVP API."""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient


# Local LeRobot v2 fixture (meta/info.json + meta/episodes.jsonl, 3 episodes).
LEROBOT_FIXTURE = Path(__file__).resolve().parent / "fixtures" / "lerobot_demo"


def _write_dataset_in_process(path: str, index: int) -> int:
    from pathlib import Path

    from api.embodied_platform.repository import JsonRepository

    repo = JsonRepository(Path(path) / "state.json")

    def _mutate(state: dict) -> int:
        dataset_id = f"ds-process-{index}"
        state["datasets"].append(
            {
                "id": dataset_id,
                "name": f"process-dataset-{index}",
                "modality": "vision_language_action",
                "robot_type": "mobile_manipulator",
                "storage_uri": f"file:///datasets/process-{index}",
                "description": None,
                "episode_count": 0,
                "created_at": "2026-05-30T00:00:00+00:00",
            }
        )
        state["audit_events"].append(
            {
                "id": f"audit-process-{index}",
                "action": "dataset.create",
                "resource": dataset_id,
                "detail": f"process-dataset-{index}",
                "actor": "pytest",
                "role": "admin",
                "created_at": "2026-05-30T00:00:00+00:00",
            }
        )
        return index

    return repo.mutate(_mutate)


LOGIN_PASSCODE = "pytest-login-passcode"


def _client(
    tmp_path,
    monkeypatch,
    *,
    configure_secret: bool = True,
    configure_passcode: bool = True,
) -> TestClient:
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_DATA_ROOT", str(tmp_path))
    if configure_secret:
        monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", "pytest-embodied-platform-secret")
    else:
        monkeypatch.delenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", raising=False)
    if configure_passcode:
        monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE", LOGIN_PASSCODE)
    else:
        monkeypatch.delenv("XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE", raising=False)
    from api.embodied_platform.routes import register_validation_handlers, router

    app = FastAPI()
    app.include_router(router)
    # Mirror production wiring (api/main.py) so the NaN-safe validation-error
    # handler is exercised in tests too — handlers are app-level, not router-level.
    register_validation_handlers(app)
    return TestClient(app)


def _headers(role: str, actor: str) -> dict[str, str]:
    from api.embodied_platform.routes import sign_principal

    return {
        "X-Embodied-Role": role,
        "X-Embodied-Actor": actor,
        "X-Embodied-Signature": sign_principal(actor, role),
    }


def _admin_headers() -> dict[str, str]:
    return _headers("admin", "pytest-admin")


def _ml_headers() -> dict[str, str]:
    return _headers("ml_engineer", "pytest-ml")


def _deployment_headers() -> dict[str, str]:
    return _headers("deployment_operator", "pytest-edge")


def _annotator_headers() -> dict[str, str]:
    return _headers("annotator", "labeler-a")


def _create_dataset(client: TestClient, name: str = "warehouse-pick-v1") -> dict:
    response = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": name,
            "modality": "vision_language_action",
            "robot_type": "mobile_manipulator",
            "storage_uri": f"file:///datasets/{name}",
            "description": "Pick and place episodes from demo fixtures.",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _create_episode(client: TestClient, dataset_id: str, episode_id: str = "episode-000042") -> dict:
    response = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={
            "dataset_id": dataset_id,
            "episode_id": episode_id,
            "robot_cell": "warehouse-a",
            "frame_count": 240,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _create_episode_with_frames(
    client: TestClient, dataset_id: str, episode_id: str, frame_count: int
) -> dict:
    response = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={
            "dataset_id": dataset_id,
            "episode_id": episode_id,
            "robot_cell": "warehouse-a",
            "frame_count": frame_count,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _create_model(client: TestClient) -> dict:
    response = client.post(
        "/api/embodied-platform/models",
        headers=_ml_headers(),
        json={"name": "mobile-policy", "version": "1.0.0", "artifact_uri": "models://policy/1"},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_dataset_creation_and_listing_uses_json_repository(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    body = _create_dataset(client)
    assert body["name"] == "warehouse-pick-v1"
    assert body["episode_count"] == 0

    listed = client.get("/api/embodied-platform/datasets")
    assert listed.status_code == 200
    assert [item["name"] for item in listed.json()] == ["warehouse-pick-v1"]


def test_episode_creation_increments_dataset_and_rejects_missing_dataset(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)

    missing = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={"dataset_id": "missing-dataset", "episode_id": "episode-orphan", "frame_count": 20},
    )
    assert missing.status_code == 422

    episode = _create_episode(client, dataset["id"])
    assert episode["dataset_id"] == dataset["id"]

    datasets = client.get("/api/embodied-platform/datasets").json()
    assert datasets[0]["episode_count"] == 1

    episodes = client.get("/api/embodied-platform/episodes").json()
    assert [item["episode_id"] for item in episodes] == ["episode-000042"]


def test_duplicate_episode_identity_is_rejected_without_count_increment(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"], "episode-dup")

    duplicate = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-dup",
            "robot_cell": "warehouse-a",
            "frame_count": 240,
        },
    )
    assert duplicate.status_code == 409

    datasets = client.get("/api/embodied-platform/datasets").json()
    episodes = client.get("/api/embodied-platform/episodes").json()
    assert datasets[0]["episode_count"] == 1
    assert len(episodes) == 1


def test_signed_write_authentication_rejects_forged_principals(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    payload = {
        "name": "warehouse-pick-v1",
        "modality": "vision_language_action",
        "robot_type": "mobile_manipulator",
        "storage_uri": "file:///datasets/warehouse-pick-v1",
    }

    no_signature = client.post(
        "/api/embodied-platform/datasets",
        headers={"X-Embodied-Role": "admin", "X-Embodied-Actor": "attacker"},
        json=payload,
    )
    assert no_signature.status_code == 403

    bad_signature = client.post(
        "/api/embodied-platform/datasets",
        headers={
            "X-Embodied-Role": "admin",
            "X-Embodied-Actor": "attacker",
            "X-Embodied-Signature": "not-valid",
        },
        json=payload,
    )
    assert bad_signature.status_code == 403

    signed = client.post("/api/embodied-platform/datasets", headers=_admin_headers(), json=payload)
    assert signed.status_code == 200, signed.text


def test_writes_fail_closed_without_configured_auth_secret(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch, configure_secret=False)

    response = client.post(
        "/api/embodied-platform/datasets",
        headers={
            "X-Embodied-Role": "admin",
            "X-Embodied-Actor": "attacker",
            "X-Embodied-Signature": "forged",
        },
        json={
            "name": "warehouse-pick-v1",
            "modality": "vision_language_action",
            "robot_type": "mobile_manipulator",
            "storage_uri": "file:///datasets/warehouse-pick-v1",
        },
    )

    assert response.status_code == 503


def test_duplicate_dataset_identity_is_rejected(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    _create_dataset(client)

    duplicate_name = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": "warehouse-pick-v1",
            "modality": "vision_language_action",
            "robot_type": "mobile_manipulator",
            "storage_uri": "file:///datasets/warehouse-pick-v1-copy",
        },
    )
    assert duplicate_name.status_code == 409

    duplicate_storage = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": "warehouse-pick-copy",
            "modality": "vision_language_action",
            "robot_type": "mobile_manipulator",
            "storage_uri": "file:///datasets/warehouse-pick-v1",
        },
    )
    assert duplicate_storage.status_code == 409


def test_import_job_lifecycle_and_job_state_transitions(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)

    # POST /imports now RUNS the real LeRobot ingest synchronously and drives
    # the job to a terminal state, so it is pointed at the local fixture root.
    # (The job no longer dwells in queued/running for a client PATCH — that
    # transition behaviour is exercised by the training job below.)
    import_job = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "run-042",
            "format": "lerobot",
        },
    )
    assert import_job.status_code == 200, import_job.text
    assert import_job.json()["status"] == "succeeded", import_job.text
    assert "3" in (import_job.json()["message"] or "")

    training_job = client.post(
        "/api/embodied-platform/training-jobs",
        headers=_admin_headers(),
        json={
            "name": "rt-policy-smoke",
            "dataset_id": dataset["id"],
            "base_model": "rt-2-x",
            "optimizer": "lora",
        },
    )
    assert training_job.status_code == 200, training_job.text
    training_id = training_job.json()["id"]

    claimed = client.patch(
        f"/api/embodied-platform/training-jobs/{training_id}/status",
        headers=_admin_headers(),
        json={"status": "running", "message": "worker claimed job"},
    )
    assert claimed.status_code == 200, claimed.text

    completed = client.patch(
        f"/api/embodied-platform/training-jobs/{training_id}/status",
        headers=_admin_headers(),
        json={"status": "succeeded", "message": "metrics archived"},
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "succeeded"


def test_annotation_task_save_and_list(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"])

    saved = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_admin_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-000042",
            "task_type": "trajectory_segment",
            "assignee": "annotator-a",
            "labels": [
                {"start_frame": 0, "end_frame": 64, "skill_id": "approach"},
                {"start_frame": 65, "end_frame": 140, "skill_id": "grasp"},
            ],
            "status": "review",
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["label_count"] == 2

    listed = client.get("/api/embodied-platform/annotation-tasks")
    assert listed.status_code == 200
    assert listed.json()[0]["episode_id"] == "episode-000042"
    assert listed.json()[0]["status"] == "review"


def test_annotation_rejects_degenerate_segments(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"])

    rejected = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-000042",
            "task_type": "trajectory_segment",
            "assignee": "annotator-a",
            "labels": [{"start_frame": 42, "end_frame": 42, "skill_id": "grasp"}],
        },
    )

    assert rejected.status_code == 422


def test_annotation_rejects_episode_from_another_dataset(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    first_dataset = _create_dataset(client, "warehouse-pick-v1")
    second_dataset = _create_dataset(client, "hotel-service-v1")
    _create_episode(client, second_dataset["id"], "hotel-episode-0001")

    rejected = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": first_dataset["id"],
            "episode_id": "hotel-episode-0001",
            "task_type": "trajectory_segment",
            "assignee": "annotator-a",
            "labels": [{"start_frame": 0, "end_frame": 42, "skill_id": "approach"}],
        },
    )

    assert rejected.status_code == 422


def test_model_version_switch_tracks_active_model(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    first = client.post(
        "/api/embodied-platform/models",
        headers=_admin_headers(),
        json={"name": "mobile-policy", "version": "1.0.0", "artifact_uri": "models://policy/1"},
    )
    second = client.post(
        "/api/embodied-platform/models",
        headers=_admin_headers(),
        json={"name": "mobile-policy", "version": "1.1.0", "artifact_uri": "models://policy/2"},
    )
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text

    switched = client.post(
        f"/api/embodied-platform/models/{second.json()['id']}/activate",
        headers=_admin_headers(),
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["active"] is True

    models = client.get("/api/embodied-platform/models").json()
    assert {model["version"]: model["active"] for model in models} == {
        "1.0.0": False,
        "1.1.0": True,
    }


def test_job_status_rejects_invalid_terminal_transition(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)

    training_job = client.post(
        "/api/embodied-platform/training-jobs",
        headers=_ml_headers(),
        json={
            "name": "terminal-transition-smoke",
            "dataset_id": dataset["id"],
            "base_model": "rt-2-x",
            "optimizer": "lora",
        },
    )
    assert training_job.status_code == 200, training_job.text
    training_id = training_job.json()["id"]
    assert client.patch(
        f"/api/embodied-platform/training-jobs/{training_id}/status",
        headers=_ml_headers(),
        json={"status": "running", "message": "worker claimed job"},
    ).status_code == 200
    assert client.patch(
        f"/api/embodied-platform/training-jobs/{training_id}/status",
        headers=_ml_headers(),
        json={"status": "succeeded", "message": "metrics archived"},
    ).status_code == 200

    invalid = client.patch(
        f"/api/embodied-platform/training-jobs/{training_id}/status",
        headers=_ml_headers(),
        json={"status": "running", "message": "should not restart terminal job"},
    )

    assert invalid.status_code == 409


def test_rejects_orphan_references_for_pipeline_resources(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    assert client.post(
        "/api/embodied-platform/training-jobs",
        headers=_ml_headers(),
        json={
            "name": "orphan-training",
            "dataset_id": "missing-dataset",
            "base_model": "rt-2-x",
            "optimizer": "lora",
        },
    ).status_code == 422

    assert client.post(
        "/api/embodied-platform/simulation-jobs",
        headers=_ml_headers(),
        json={
            "scenario": "orphan-sim",
            "model_id": "missing-model",
            "simulator": "isaac",
        },
    ).status_code == 422

    assert client.post(
        "/api/embodied-platform/deployments",
        headers=_deployment_headers(),
        json={
            "model_id": "missing-model",
            "target": "jetson-orin",
            "environment": "warehouse-a",
        },
    ).status_code == 422

    # A real (resolvable) dataset with no such episode keeps this an orphan-EPISODE
    # 422 (the episode is not part of the dataset) rather than a missing-field 422.
    orphan_dataset = _create_dataset(client, "orphan-learning-ds")
    assert client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={
            "dataset_id": orphan_dataset["id"],
            "episode_id": "missing-episode",
            "reason": "hard-negative candidate",
            "priority": "normal",
        },
    ).status_code == 422


def test_deployment_operator_can_update_deployment_status_and_audit_is_written(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    model = _create_model(client)

    created = client.post(
        "/api/embodied-platform/deployments",
        headers=_deployment_headers(),
        json={
            "model_id": model["id"],
            "target": "jetson-orin",
            "environment": "warehouse-a",
        },
    )
    assert created.status_code == 200, created.text
    deployment_id = created.json()["id"]

    updated = client.patch(
        f"/api/embodied-platform/deployments/{deployment_id}/status",
        headers=_deployment_headers(),
        json={"status": "running", "message": "canary deployment started"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["status"] == "running"

    audit_events = client.get("/api/embodied-platform/audit-events").json()
    assert any(event["action"] == "deployment.status" for event in audit_events)


def test_monitoring_counts_deployments_as_jobs_until_terminal(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    model = _create_model(client)

    created = client.post(
        "/api/embodied-platform/deployments",
        headers=_deployment_headers(),
        json={
            "model_id": model["id"],
            "target": "jetson-orin",
            "environment": "warehouse-a",
        },
    )
    assert created.status_code == 200, created.text
    deployment_id = created.json()["id"]

    overview = client.get("/api/embodied-platform/monitoring/overview").json()
    assert overview["queued_jobs"] == 1
    assert overview["active_deployments"] == 1

    assert client.patch(
        f"/api/embodied-platform/deployments/{deployment_id}/status",
        headers=_deployment_headers(),
        json={"status": "running", "message": "canary live"},
    ).status_code == 200
    assert client.patch(
        f"/api/embodied-platform/deployments/{deployment_id}/status",
        headers=_deployment_headers(),
        json={"status": "succeeded", "message": "rollout complete"},
    ).status_code == 200

    after_terminal = client.get("/api/embodied-platform/monitoring/overview").json()
    assert after_terminal["queued_jobs"] == 0
    assert after_terminal["running_jobs"] == 0
    assert after_terminal["active_deployments"] == 0


def test_audit_creation_monitoring_overview_and_rbac_rejection(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    unauthorized = client.post(
        "/api/embodied-platform/deployments",
        headers={"X-Embodied-Role": "viewer", "X-Embodied-Actor": "reader"},
        json={
            "model_id": "model-1",
            "target": "jetson-orin",
            "environment": "warehouse-a",
        },
    )
    assert unauthorized.status_code == 403

    ml_denied = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_ml_headers(),
        json={
            "retention_days": 90,
            "offline_mode": True,
            "active_robot_fleet": "warehouse-fleet-a",
            "approval_required_for_edge": True,
        },
    )
    assert ml_denied.status_code == 403

    audit = client.post(
        "/api/embodied-platform/audit-events",
        headers=_admin_headers(),
        json={"action": "operator.note", "resource": "runbook", "detail": "handoff accepted"},
    )
    assert audit.status_code == 200, audit.text
    assert audit.json()["actor"] == "pytest-admin"

    overview = client.get("/api/embodied-platform/monitoring/overview")
    assert overview.status_code == 200
    body = overview.json()
    assert "dataset_count" in body
    assert "open_learning_items" in body
    assert body["recent_audit_events"] >= 1


def test_session_mints_signature_accepted_by_write_routes(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    session = client.post(
        "/api/embodied-platform/session",
        json={"actor": "ground-control-op", "role": "data_manager", "passcode": LOGIN_PASSCODE},
    )
    assert session.status_code == 200, session.text
    body = session.json()
    assert body["actor"] == "ground-control-op"
    assert body["role"] == "data_manager"
    assert body["signature"]
    assert body["issued_at"]

    # The minted signature is the dev/SSO login boundary: it must unlock the same
    # write routes that the SPA calls, without the test pre-knowing the secret.
    created = client.post(
        "/api/embodied-platform/datasets",
        headers={
            "X-Embodied-Role": body["role"],
            "X-Embodied-Actor": body["actor"],
            "X-Embodied-Signature": body["signature"],
        },
        json={
            "name": "session-minted-v1",
            "modality": "vision_language_action",
            "robot_type": "mobile_manipulator",
            "storage_uri": "file:///datasets/session-minted-v1",
        },
    )
    assert created.status_code == 200, created.text


def test_session_strips_inputs_so_signature_matches_returned_principal(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    # StrictModel strips strings; the signature is over the stripped actor/role.
    # The response echoes the canonical (stripped) principal a client must use.
    session = client.post(
        "/api/embodied-platform/session",
        json={"actor": "  padded-op  ", "role": "data_manager", "passcode": LOGIN_PASSCODE},
    )
    assert session.status_code == 200, session.text
    body = session.json()
    assert body["actor"] == "padded-op"

    from api.embodied_platform.routes import sign_principal

    assert body["signature"] == sign_principal("padded-op", "data_manager")


def test_session_wrong_passcode_is_unauthorized(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/session",
        json={"actor": "ground-control-op", "role": "data_manager", "passcode": "wrong-passcode"},
    )
    assert response.status_code == 401, response.text


def test_session_non_write_role_is_forbidden(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    # Correct passcode isolates the failure to the role check (403, not 401).
    response = client.post(
        "/api/embodied-platform/session",
        json={"actor": "ground-control-op", "role": "viewer", "passcode": LOGIN_PASSCODE},
    )
    assert response.status_code == 403, response.text


def test_session_disabled_when_login_passcode_env_unset(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch, configure_passcode=False)

    response = client.post(
        "/api/embodied-platform/session",
        json={"actor": "ground-control-op", "role": "data_manager", "passcode": "anything"},
    )
    assert response.status_code == 503, response.text
    assert response.json()["detail"] == "login disabled"


def test_session_fails_closed_when_auth_secret_env_unset(tmp_path, monkeypatch):
    # Passcode configured + correct, role valid: the only thing missing is the
    # signing secret, so this exercises a different 503 path than login-disabled.
    client = _client(tmp_path, monkeypatch, configure_secret=False)

    response = client.post(
        "/api/embodied-platform/session",
        json={"actor": "ground-control-op", "role": "data_manager", "passcode": LOGIN_PASSCODE},
    )
    assert response.status_code == 503, response.text
    assert response.json()["detail"] != "login disabled"


def test_session_to_dataset_round_trip_persists_and_audits(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    session = client.post(
        "/api/embodied-platform/session",
        json={"actor": "e2e-operator", "role": "data_manager", "passcode": LOGIN_PASSCODE},
    ).json()
    headers = {
        "X-Embodied-Role": session["role"],
        "X-Embodied-Actor": session["actor"],
        "X-Embodied-Signature": session["signature"],
    }

    created = client.post(
        "/api/embodied-platform/datasets",
        headers=headers,
        json={
            "name": "e2e-round-trip-v1",
            "modality": "vision_language_action",
            "robot_type": "mobile_manipulator",
            "storage_uri": "file:///datasets/e2e-round-trip-v1",
        },
    )
    assert created.status_code == 200, created.text
    dataset_id = created.json()["id"]

    listed = client.get("/api/embodied-platform/datasets").json()
    assert [item["name"] for item in listed] == ["e2e-round-trip-v1"]

    audit_events = client.get("/api/embodied-platform/audit-events").json()
    assert any(
        event["action"] == "dataset.create"
        and event["resource"] == dataset_id
        and event["actor"] == "e2e-operator"
        and event["role"] == "data_manager"
        for event in audit_events
    )


def test_json_repository_mutations_preserve_parallel_writes(tmp_path):
    from api.embodied_platform.repository import JsonRepository

    repo = JsonRepository(tmp_path / "state.json")

    def write_event(index: int) -> int:
        def _mutate(state: dict) -> int:
            state["audit_events"].append(
                {
                    "id": f"audit-{index}",
                    "action": "stress.write",
                    "resource": f"resource-{index}",
                    "detail": "parallel writer",
                    "actor": "pytest",
                    "role": "admin",
                    "created_at": "2026-05-30T00:00:00+00:00",
                }
            )
            return index

        return repo.mutate(_mutate)

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sorted(pool.map(write_event, range(40))) == list(range(40))

    assert len(repo.read()["audit_events"]) == 40


def test_json_repository_mutations_preserve_multi_process_writes(tmp_path):
    from api.embodied_platform.repository import JsonRepository

    with ProcessPoolExecutor(max_workers=6) as pool:
        assert sorted(pool.map(_write_dataset_in_process, [str(tmp_path)] * 20, range(20))) == list(range(20))

    state = JsonRepository(tmp_path / "state.json").read()
    assert len(state["datasets"]) == 20
    assert len(state["audit_events"]) == 20


# --- Workstream A hardening (red-team lows) ---------------------------------


def test_session_non_ascii_passcode_is_unauthorized_not_500(tmp_path, monkeypatch):
    """A non-ASCII passcode must compare safely (bytes) -> 401, never a 500.

    Why it matters: hmac.compare_digest rejects non-ASCII str operands with a
    TypeError, which an unauthenticated caller could trip to DoS the login path.
    """
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/session",
        json={"actor": "a", "role": "admin", "passcode": "café"},
    )
    assert response.status_code == 401, response.text


def test_annotation_confidence_nan_is_rejected_422_not_500(tmp_path, monkeypatch):
    """NaN confidence must be a clean 422; it must never reach json.dumps in the
    error body (which crashes the default validation handler -> 500)."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"])

    for token in ("NaN", "Infinity", "-Infinity"):
        response = client.post(
            "/api/embodied-platform/annotation-tasks",
            headers={**_annotator_headers(), "Content-Type": "application/json"},
            content=(
                '{"dataset_id":"%s","episode_id":"episode-000042",'
                '"task_type":"trajectory_segment","assignee":"x",'
                '"labels":[{"start_frame":0,"end_frame":2,"skill_id":"s","confidence":%s}]}'
                % (dataset["id"], token)
            ),
        )
        assert response.status_code == 422, f"{token}: {response.status_code} {response.text}"
        # The error body itself must be valid JSON (no bare NaN tokens leaked).
        assert response.json()["detail"]


def test_model_metrics_nan_is_rejected_422_not_silent_null(tmp_path, monkeypatch):
    """NaN/Infinity metric values must be rejected (422), not silently coerced to
    null on read-back or persisted as non-spec JSON tokens."""
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/models",
        headers={**_ml_headers(), "Content-Type": "application/json"},
        content='{"name":"m","version":"1","artifact_uri":"s3://x","metrics":{"acc":NaN,"loss":Infinity}}',
    )
    assert response.status_code == 422, response.text


def test_repository_writes_spec_compliant_json_rejecting_nan(tmp_path):
    """The repository must write with allow_nan=False so the on-disk state file is
    always RFC-8259 JSON even if a NaN slips past the API layer."""
    import math

    from api.embodied_platform.repository import JsonRepository

    repo = JsonRepository(tmp_path / "state.json")

    def _mutate(state: dict) -> None:
        state["models"].append({"id": "m1", "metrics": {"loss": math.nan}})
        return None

    try:
        repo.mutate(_mutate)
    except ValueError:
        # Acceptable: the write refuses to persist non-spec JSON.
        pass
    # If a state.json exists, it must parse with a strict (non-NaN) JSON parser.
    state_file = tmp_path / "state.json"
    if state_file.exists():
        import json

        json.loads(state_file.read_text(), parse_constant=_reject_constant)


def _reject_constant(value):  # pragma: no cover - helper raises on NaN/Infinity tokens
    raise ValueError(f"non-spec JSON constant in state file: {value}")


def test_deployment_persists_resolved_canonical_model_id(tmp_path, monkeypatch):
    """A deployment created via a name/version reference must persist the model's
    canonical id, not the raw caller alias (no dangling foreign keys)."""
    client = _client(tmp_path, monkeypatch)
    model = _create_model(client)  # name=mobile-policy version=1.0.0

    created = client.post(
        "/api/embodied-platform/deployments",
        headers=_deployment_headers(),
        json={"model_id": "1.0.0", "target": "jetson-orin", "environment": "warehouse-a"},
    )
    assert created.status_code == 200, created.text
    assert created.json()["model_id"] == model["id"]

    deployments = client.get("/api/embodied-platform/deployments").json()
    assert deployments[0]["model_id"] == model["id"]


def test_simulation_persists_resolved_canonical_model_id(tmp_path, monkeypatch):
    """A simulation job created via a name/version reference must persist the
    model's canonical id, not the raw caller alias."""
    client = _client(tmp_path, monkeypatch)
    model = _create_model(client)

    created = client.post(
        "/api/embodied-platform/simulation-jobs",
        headers=_ml_headers(),
        json={"scenario": "pick-bin", "model_id": "mobile-policy", "simulator": "isaac"},
    )
    assert created.status_code == 200, created.text
    assert created.json()["model_id"] == model["id"]


def test_oversized_label_list_is_rejected_422(tmp_path, monkeypatch):
    """An unbounded labels list lets one write balloon shared state.json; cap it."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"])

    labels = [
        {"start_frame": i, "end_frame": i + 1, "skill_id": "s"} for i in range(0, 2 * 3000, 1)
    ][:3000]
    response = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-000042",
            "task_type": "trajectory_segment",
            "assignee": "annotator-a",
            "labels": labels,
        },
    )
    assert response.status_code == 422, response.status_code


def test_oversized_metrics_dict_is_rejected_422(tmp_path, monkeypatch):
    """An unbounded metrics dict lets one write balloon shared state.json; cap it."""
    client = _client(tmp_path, monkeypatch)

    metrics = {f"k{i}": 0.1 for i in range(500)}
    response = client.post(
        "/api/embodied-platform/models",
        headers=_ml_headers(),
        json={"name": "m", "version": "1", "artifact_uri": "s3://x", "metrics": metrics},
    )
    assert response.status_code == 422, response.status_code


def test_corrupt_state_file_degrades_to_empty_state_not_500(tmp_path, monkeypatch):
    """Missing/corrupt/non-dict on-disk state must degrade to empty_state on read,
    never propagate a 500 to every read endpoint."""
    import pathlib

    for content in ('"x"', "5", '{"datasets":5}', "{ bad json"):
        root = pathlib.Path(tmp_path) / f"root-{abs(hash(content))}"
        root.mkdir(parents=True, exist_ok=True)
        (root / "state.json").write_text(content)
        monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_DATA_ROOT", str(root))
        monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", "pytest-embodied-platform-secret")
        from api.embodied_platform.routes import router

        app = FastAPI()
        app.include_router(router)
        client = TestClient(app, raise_server_exceptions=False)

        datasets = client.get("/api/embodied-platform/datasets")
        assert datasets.status_code == 200, f"{content!r}: {datasets.status_code}"
        assert datasets.json() == []

        overview = client.get("/api/embodied-platform/monitoring/overview")
        assert overview.status_code == 200, f"{content!r}: {overview.status_code}"


def test_valid_metrics_and_confidence_round_trip_through_full_stack(tmp_path, monkeypatch):
    """Guards the hardened fields' happy path: valid metric floats and a valid
    confidence must persist and read back intact, and the on-disk state.json must
    be spec JSON. Without this, the NaN/cap changes could silently break model
    metric tracking while every rejection test still passes."""
    import json

    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"])

    model = client.post(
        "/api/embodied-platform/models",
        headers=_ml_headers(),
        json={
            "name": "metrics-policy",
            "version": "2.0.0",
            "artifact_uri": "models://policy/2",
            "metrics": {"success_rate": 0.92, "loss": 0.13},
        },
    )
    assert model.status_code == 200, model.text
    assert model.json()["metrics"] == {"success_rate": 0.92, "loss": 0.13}

    listed = client.get("/api/embodied-platform/models").json()
    assert listed[0]["metrics"] == {"success_rate": 0.92, "loss": 0.13}

    annotation = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-000042",
            "task_type": "trajectory_segment",
            "assignee": "annotator-a",
            "labels": [{"start_frame": 0, "end_frame": 64, "skill_id": "grasp", "confidence": 0.8}],
        },
    )
    assert annotation.status_code == 200, annotation.text
    assert annotation.json()["labels"][0]["confidence"] == 0.8

    # On-disk state must parse with a strict (NaN-rejecting) JSON parser.
    json.loads((tmp_path / "state.json").read_text(), parse_constant=_reject_constant)


def test_principal_signature_encoding_is_injective(tmp_path, monkeypatch):
    """The signed (actor, role) message must be injective: a delimiter in one
    field must not let a different (actor, role) pair collide to the same HMAC."""
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", "pytest-embodied-platform-secret")
    from api.embodied_platform.routes import sign_principal

    assert sign_principal("a", "b:c") != sign_principal("a:b", "c")


def _save_annotation(
    client: TestClient,
    dataset_id: str,
    episode_id: str,
    labels: list[dict],
    *,
    assignee: str = "annotator-a",
) -> dict:
    response = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_admin_headers(),
        json={
            "dataset_id": dataset_id,
            "episode_id": episode_id,
            "task_type": "trajectory_segment",
            "assignee": assignee,
            "labels": labels,
            "status": "accepted",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_qc_report_reflects_coverage_and_agreement(tmp_path, monkeypatch):
    """GET /qc reports per-episode coverage and inter-annotator agreement so the
    data-quality flywheel is observable before any gating decision."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    # 100-frame episode fully covered (>= 0.9) by both annotators.
    _create_episode_with_frames(client, dataset["id"], "episode-100", 100)
    _save_annotation(
        client, dataset["id"], "episode-100",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-a",
    )
    _save_annotation(
        client, dataset["id"], "episode-100",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-b",
    )

    report = client.get(f"/api/embodied-platform/datasets/{dataset['id']}/qc")
    assert report.status_code == 200, report.text
    body = report.json()
    row = next(r for r in body["episodes"] if r["episode_id"] == "episode-100")
    assert row["coverage"] == 1.0
    assert row["agreement"] == 1.0
    assert row["task_count"] == 2


def test_qc_report_missing_dataset_is_404(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    response = client.get("/api/embodied-platform/datasets/ds-nope/qc")
    assert response.status_code == 404


def test_trained_ready_gate_passes_when_coverage_and_agreement_met(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-pass", 100)
    # Two annotators, fully covered and near-identical -> coverage 1.0, agreement 1.0.
    _save_annotation(
        client, dataset["id"], "episode-pass",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-a",
    )
    _save_annotation(
        client, dataset["id"], "episode-pass",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-b",
    )

    promote = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_ml_headers(),
    )
    assert promote.status_code == 200, promote.text
    assert promote.json()["trained_ready"] is True

    # Persisted: the dataset listing reflects the gate result.
    listed = client.get("/api/embodied-platform/datasets").json()
    assert listed[0]["trained_ready"] is True
    # Audited.
    audit = client.get("/api/embodied-platform/audit-events").json()
    assert any(e["action"] == "dataset.trained_ready" for e in audit)


def test_trained_ready_gate_409_when_coverage_below_threshold(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-thin", 100)
    # Only 50 of 100 frames labeled -> coverage 0.5 < 0.9.
    _save_annotation(
        client, dataset["id"], "episode-thin",
        [{"start_frame": 0, "end_frame": 50, "skill_id": "grasp"}],
    )

    promote = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_ml_headers(),
    )
    assert promote.status_code == 409, promote.text
    reasons = promote.json()["detail"]["reasons"]
    assert any("coverage" in r for r in reasons)

    # Gate failure must NOT flip the flag.
    listed = client.get("/api/embodied-platform/datasets").json()
    assert listed[0]["trained_ready"] is False
    audit = client.get("/api/embodied-platform/audit-events").json()
    assert not any(e["action"] == "dataset.trained_ready" for e in audit)


def test_trained_ready_gate_409_when_agreement_below_threshold(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-disagree", 100)
    # Both fully cover (coverage passes) but their single grasp segments barely
    # overlap -> IoU well below 0.7, so the gate must reject on agreement.
    _save_annotation(
        client, dataset["id"], "episode-disagree",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-a",
    )
    _save_annotation(
        client, dataset["id"], "episode-disagree",
        [
            {"start_frame": 0, "end_frame": 20, "skill_id": "grasp"},
            {"start_frame": 20, "end_frame": 100, "skill_id": "place"},
        ],
        assignee="ann-b",
    )

    promote = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_ml_headers(),
    )
    assert promote.status_code == 409, promote.text
    reasons = promote.json()["detail"]["reasons"]
    assert any("agreement" in r for r in reasons)


def test_trained_ready_gate_uses_worst_annotator_coverage(tmp_path, monkeypatch):
    """When two annotators disagree on coverage, the gate must use the WORST
    (min), not the best — one under-covering annotator should fail the bar.
    This pins the min-across-tasks choice (max/first would let it pass)."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-mixed", 100)
    # ann-a fully covers (1.0); ann-b covers only half (0.5). The grasp segments
    # both start at 0 so agreement on the matched pair is high — coverage is the
    # only failing dimension, isolating the min-aggregation behavior.
    _save_annotation(
        client, dataset["id"], "episode-mixed",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-a",
    )
    _save_annotation(
        client, dataset["id"], "episode-mixed",
        [{"start_frame": 0, "end_frame": 50, "skill_id": "grasp"}], assignee="ann-b",
    )

    report = client.get(f"/api/embodied-platform/datasets/{dataset['id']}/qc").json()
    row = next(r for r in report["episodes"] if r["episode_id"] == "episode-mixed")
    assert row["coverage"] == 0.5  # min(1.0, 0.5), not max

    promote = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_ml_headers(),
    )
    assert promote.status_code == 409, promote.text
    assert any("coverage" in r for r in promote.json()["detail"]["reasons"])


def test_trained_ready_gate_409_when_dataset_has_no_episodes(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)

    promote = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_ml_headers(),
    )
    assert promote.status_code == 409, promote.text


def test_trained_ready_requires_ml_or_admin_role(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)

    forbidden = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_annotator_headers(),
    )
    assert forbidden.status_code == 403


# --- Workstream C: real LeRobot ingest on POST /imports ---------------------


def test_import_runs_ingest_and_materializes_dataset_and_episodes(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "lerobot-demo",
            "format": "lerobot",
        },
    )
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] == "succeeded", job
    # Message records the materialized count and the target dataset name.
    assert "3" in (job["message"] or "")
    assert "lerobot-demo" in (job["message"] or "")

    # The dataset was created on demand...
    datasets = client.get("/api/embodied-platform/datasets").json()
    demo = next(d for d in datasets if d["name"] == "lerobot-demo")
    assert demo["episode_count"] == 3

    # ...and exactly the 3 fixture episodes were materialized with correct frames.
    episodes = client.get("/api/embodied-platform/episodes").json()
    demo_eps = [e for e in episodes if e["dataset_id"] == demo["id"]]
    assert len(demo_eps) == 3
    frames_by_id = {e["episode_id"]: e["frame_count"] for e in demo_eps}
    assert frames_by_id == {
        "episode_000000": 120,
        "episode_000001": 140,
        "episode_000002": 100,
    }


def test_import_is_idempotent_and_dedupes_episodes(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    body = {
        "source_uri": LEROBOT_FIXTURE.as_uri(),
        "dataset_name": "lerobot-demo",
        "format": "lerobot",
    }

    first = client.post("/api/embodied-platform/imports", headers=_admin_headers(), json=body)
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "succeeded"

    # Re-importing the same root must not duplicate the dataset or its episodes.
    second = client.post("/api/embodied-platform/imports", headers=_admin_headers(), json=body)
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "succeeded"

    datasets = [d for d in client.get("/api/embodied-platform/datasets").json() if d["name"] == "lerobot-demo"]
    assert len(datasets) == 1
    assert datasets[0]["episode_count"] == 3

    episodes = [e for e in client.get("/api/embodied-platform/episodes").json() if e["dataset_id"] == datasets[0]["id"]]
    assert len(episodes) == 3


def test_import_failure_records_failed_job_without_corrupting_state(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    missing_root = (tmp_path / "no_such_lerobot_root").as_uri()
    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": missing_root,
            "dataset_name": "ghost-dataset",
            "format": "lerobot",
        },
    )
    # Convention: 200 with the persisted *failed* job (response_model=ImportJob),
    # so the failure is queryable and audited rather than rolled back.
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] == "failed", job
    assert job["message"]  # carries the parse error.

    # State must NOT be partially corrupted: no dataset, no episodes created.
    datasets = client.get("/api/embodied-platform/datasets").json()
    assert all(d["name"] != "ghost-dataset" for d in datasets)
    assert client.get("/api/embodied-platform/episodes").json() == []

    # The failed job is queryable in the import list.
    imports = client.get("/api/embodied-platform/imports").json()
    assert any(j["id"] == job["id"] and j["status"] == "failed" for j in imports)


def test_import_with_malformed_meta_fails_without_corrupting_state(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    # A root that exists but whose meta/info.json is not valid JSON.
    root = tmp_path / "broken_lerobot"
    (root / "meta").mkdir(parents=True)
    (root / "meta" / "info.json").write_text("{ not json")
    (root / "meta" / "episodes.jsonl").write_text("")

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": root.as_uri(),
            "dataset_name": "broken-dataset",
            "format": "lerobot",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "failed", response.text
    assert response.json()["message"]  # carries the parse error.

    datasets = client.get("/api/embodied-platform/datasets").json()
    assert all(d["name"] != "broken-dataset" for d in datasets)
    assert client.get("/api/embodied-platform/episodes").json() == []


def test_import_rejects_non_local_scheme_as_failed_job(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": "s3://robot-lake/run-042",
            "dataset_name": "remote-run",
            "format": "lerobot",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "failed", response.text
    # No dataset materialized for an unreachable remote source.
    datasets = client.get("/api/embodied-platform/datasets").json()
    assert all(d["name"] != "remote-run" for d in datasets)


def test_import_into_existing_dataset_reuses_it(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    # Pre-create the dataset by the same name the import targets.
    existing = _create_dataset(client, name="lerobot-demo")

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "lerobot-demo",
            "format": "lerobot",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded", response.text

    datasets = [d for d in client.get("/api/embodied-platform/datasets").json() if d["name"] == "lerobot-demo"]
    assert len(datasets) == 1
    assert datasets[0]["id"] == existing["id"]  # reused, not duplicated.
    assert datasets[0]["episode_count"] == 3


def test_import_dedupes_on_storage_uri_not_only_name(tmp_path, monkeypatch):
    """POST /datasets enforces storage_uri uniqueness; the import path must not
    bypass it. A dataset already registered at the import's resolved storage_uri
    (under a *different* name) must be reused, never duplicated into a second row
    sharing the same storage_uri."""
    client = _client(tmp_path, monkeypatch)

    # The import resolves the fixture root to this canonical storage_uri.
    resolved_uri = str(LEROBOT_FIXTURE.resolve())
    pre_created = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": "already-here-under-another-name",
            "modality": "vision_language_action",
            "robot_type": "so100",
            "storage_uri": resolved_uri,
            "description": "Pre-existing row at the same storage location.",
        },
    )
    assert pre_created.status_code == 200, pre_created.text

    # Import targets a DIFFERENT name but the SAME underlying storage_uri.
    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "fresh-name",
            "format": "lerobot",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded", response.text

    datasets = client.get("/api/embodied-platform/datasets").json()
    # Exactly one row may hold this storage_uri (the dedup invariant).
    same_uri = [d for d in datasets if d["storage_uri"] == resolved_uri]
    assert len(same_uri) == 1, same_uri
    # No new "fresh-name" row was created; the existing row was reused.
    assert same_uri[0]["id"] == pre_created.json()["id"]
    assert all(d["name"] != "fresh-name" for d in datasets)


def _corrupt_state_client(tmp_path, monkeypatch, mutate):
    """Build a client whose on-disk state.json has been corrupted via ``mutate``
    (a callable taking the state dict). Writes the state file directly, bypassing
    schema validation, to simulate corrupt persisted data reaching QC."""
    import json

    from api.embodied_platform.routes import register_validation_handlers, router

    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", "pytest-embodied-platform-secret")

    state = {
        "datasets": [
            {
                "id": "ds-corrupt",
                "name": "corrupt-ds",
                "modality": "vision_language_action",
                "robot_type": "so100",
                "storage_uri": "file:///datasets/corrupt",
                "description": None,
                "episode_count": 1,
                "created_at": "2026-05-30T00:00:00+00:00",
                "trained_ready": False,
            }
        ],
        "episodes": [
            {
                "id": "ep-corrupt",
                "dataset_id": "ds-corrupt",
                "episode_id": "episode-corrupt",
                "robot_cell": None,
                "frame_count": 100,
                "created_at": "2026-05-30T00:00:00+00:00",
            }
        ],
        "imports": [],
        "annotation_tasks": [
            {
                "id": "ann-corrupt",
                "dataset_id": "ds-corrupt",
                "episode_id": "episode-corrupt",
                "task_type": "trajectory_segment",
                "assignee": "annotator-a",
                "labels": [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}],
                "status": "accepted",
                "label_count": 1,
                "updated_at": "2026-05-30T00:00:00+00:00",
            }
        ],
        "training_jobs": [],
        "models": [],
        "simulation_jobs": [],
        "deployments": [],
        "learning_queue": [],
        "audit_events": [],
    }
    mutate(state)
    (tmp_path / "state.json").write_text(json.dumps(state))

    app = FastAPI()
    app.include_router(router)
    register_validation_handlers(app)
    return TestClient(app, raise_server_exceptions=False)


def test_qc_over_corrupt_label_returns_failing_report_not_500(tmp_path, monkeypatch):
    """Corrupt persisted label data (a non-int/non-dict label) must NOT reach an
    unhandled 500 — QC must defensively skip it and return a (failing) report,
    upholding the 'corrupt state never 500s' contract. The corrupt label drops
    to non-contributing, so coverage falls to 0 and the episode row fails."""
    def _corrupt(state):
        # A non-dict label and a dict label with a non-integer frame: both must
        # be skipped, not crash int()/dict access.
        state["annotation_tasks"][0]["labels"] = [
            "not-a-dict",
            {"start_frame": "oops", "end_frame": 100, "skill_id": "grasp"},
        ]

    client = _corrupt_state_client(tmp_path, monkeypatch, _corrupt)

    response = client.get("/api/embodied-platform/datasets/ds-corrupt/qc")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["passed"] is False
    row = next(r for r in body["episodes"] if r["episode_id"] == "episode-corrupt")
    # Both labels were unparseable -> no covered frames -> failing coverage.
    assert row["coverage"] == 0.0
    assert row["passed"] is False


def test_qc_over_corrupt_frame_count_returns_failing_report_not_500(tmp_path, monkeypatch):
    """A NaN frame_count on disk (json.load accepts bare NaN by default) must not
    blow up int(); it degrades to 0 -> failing row, never a 500."""
    def _corrupt(state):
        state["episodes"][0]["frame_count"] = float("nan")

    client = _corrupt_state_client(tmp_path, monkeypatch, _corrupt)

    response = client.get("/api/embodied-platform/datasets/ds-corrupt/qc")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["passed"] is False
    row = next(r for r in body["episodes"] if r["episode_id"] == "episode-corrupt")
    assert row["frame_count"] == 0
    assert row["passed"] is False


def test_qc_corrupt_data_is_not_masked_as_404(tmp_path, monkeypatch):
    """Corrupt episode/label data must surface as the handled degraded report,
    NOT a misleading 404 'datasets item not found'. The dataset exists, so a 404
    here would mean an over-broad KeyError catch swallowed the corrupt-data
    error. A genuinely-missing dataset still 404s (asserted alongside)."""
    def _corrupt(state):
        state["annotation_tasks"][0]["labels"] = [{"skill_id": "grasp"}]  # missing frames

    client = _corrupt_state_client(tmp_path, monkeypatch, _corrupt)

    present = client.get("/api/embodied-platform/datasets/ds-corrupt/qc")
    assert present.status_code == 200, present.text  # NOT 404

    missing = client.get("/api/embodied-platform/datasets/ds-does-not-exist/qc")
    assert missing.status_code == 404


def test_qc_endpoint_is_bounded_against_pathological_same_skill_flood(tmp_path, monkeypatch):
    """Algorithmic-complexity DoS guard: an episode with two annotation tasks
    each carrying hundreds of *identical* same-skill labels must NOT trigger the
    O(n^3) Hungarian assignment over the whole group.

    Why identical (not consecutive/disjoint) labels: identical labels all score
    IoU 1.0 against each other -> a DENSE all-ones cost matrix, which is the
    Jonker-Volgenant Hungarian's true O(n^3) worst case (long augmenting paths).
    Consecutive/disjoint ranges form an EASY near-diagonal matrix that this
    Hungarian solves in well under a second even at n=600 — it would NOT
    discriminate the fix. And N identical segments is a trivially
    attacker-achievable input (paste the same segment N times). Above
    MAX_OPTIMAL_GROUP the greedy fallback runs instead, completing in ~0.1s; the
    pre-fix all-Hungarian path takes ~7s at N=500, so the 2s bound separates
    them with ~20x post-fix headroom (no flakiness) and a 3.5x pre-fix breach."""
    import time

    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-flood", 100)

    # 500 IDENTICAL same-skill labels per task (schema allows <= 2000); well past
    # MAX_OPTIMAL_GROUP so the greedy path is exercised, not dense Hungarian.
    flood = [
        {"start_frame": 0, "end_frame": 100, "skill_id": "grasp"} for _ in range(500)
    ]
    _save_annotation(client, dataset["id"], "episode-flood", flood, assignee="ann-a")
    _save_annotation(client, dataset["id"], "episode-flood", flood, assignee="ann-b")

    start = time.perf_counter()
    response = client.get(f"/api/embodied-platform/datasets/{dataset['id']}/qc")
    elapsed = time.perf_counter() - start

    assert response.status_code == 200, response.text
    # Post-fix is ~0.1s; only a regression to the cubic Hungarian path breaches.
    assert elapsed < 2.0, f"QC took {elapsed:.2f}s — compute bound regressed"


# --- Stage 1: core 500s + correctness bugs ----------------------------------


def test_learning_queue_status_lifecycle_transitions_and_audits(tmp_path, monkeypatch):
    """Bug 1: PATCH /learning-queue/{id}/status must drive the full lifecycle
    (queued->running->succeeded) with messages, be idempotent on a no-op, 409 on
    an illegal hop, append a learning.status audit event, and refresh updated_at —
    not 500 because LearningQueueItem lacked the 'message' field _transition_job
    writes."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"], "episode-learn")

    enqueued = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-learn",
            "reason": "low confidence",
            "priority": "high",
        },
    )
    assert enqueued.status_code == 200, enqueued.text
    item = enqueued.json()
    item_id = item["id"]
    assert item["status"] == "queued"
    enqueued_updated_at = item["updated_at"]

    # queued -> running (with message)
    running = client.patch(
        f"/api/embodied-platform/learning-queue/{item_id}/status",
        headers=_ml_headers(),
        json={"status": "running", "message": "worker claimed item"},
    )
    assert running.status_code == 200, running.text
    running_body = running.json()
    assert running_body["status"] == "running"
    assert running_body["message"] == "worker claimed item"
    # updated_at refreshed past the enqueue timestamp (ISO-8601 sorts lexically).
    assert running_body["updated_at"] > enqueued_updated_at

    # Idempotent no-op: running -> running stays 200.
    noop = client.patch(
        f"/api/embodied-platform/learning-queue/{item_id}/status",
        headers=_ml_headers(),
        json={"status": "running"},
    )
    assert noop.status_code == 200, noop.text
    assert noop.json()["status"] == "running"

    # running -> succeeded (with message)
    succeeded = client.patch(
        f"/api/embodied-platform/learning-queue/{item_id}/status",
        headers=_ml_headers(),
        json={"status": "succeeded", "message": "retraining complete"},
    )
    assert succeeded.status_code == 200, succeeded.text
    assert succeeded.json()["status"] == "succeeded"
    assert succeeded.json()["message"] == "retraining complete"

    # Illegal transition: succeeded is terminal -> 409, not 500.
    illegal = client.patch(
        f"/api/embodied-platform/learning-queue/{item_id}/status",
        headers=_ml_headers(),
        json={"status": "running"},
    )
    assert illegal.status_code == 409, illegal.text

    # A learning.status audit event was appended for each accepted transition.
    audit = client.get("/api/embodied-platform/audit-events").json()
    assert sum(1 for e in audit if e["action"] == "learning.status" and e["resource"] == item_id) >= 1


def test_non_ascii_signature_header_is_403_not_500(tmp_path, monkeypatch):
    """Bug 2: a non-ASCII (latin-1) signature header must yield 403, never a 500
    from hmac.compare_digest raising TypeError on non-ASCII str operands."""
    client = _client(tmp_path, monkeypatch)

    # httpx encodes str header values as ASCII (would raise client-side), so the
    # raw 0xE9 byte is sent as bytes — exactly the on-the-wire obs-text Starlette
    # decodes to the non-ASCII str 'é' that the route's compare_digest chokes on.
    response = client.post(
        "/api/embodied-platform/audit-events",
        headers={
            "X-Embodied-Role": b"admin",
            "X-Embodied-Actor": b"attacker",
            # Pre-fix compare_digest(str, str) raised TypeError on this -> 500.
            "X-Embodied-Signature": b"\xe9",
        },
        json={"action": "probe", "resource": "audit", "detail": None},
    )
    assert response.status_code == 403, response.text


def test_create_episode_by_name_does_not_desync_import_dedup(tmp_path, monkeypatch):
    """Bug 3: an episode created by dataset NAME must persist the RESOLVED
    canonical dataset_id so a later import dedups against it — no duplicate
    episode_id, episode_count stays correct."""
    client = _client(tmp_path, monkeypatch)
    # Dataset name matches the import target so _ensure_dataset reuses it by name.
    _create_dataset(client, name="lerobot-demo")

    # Create one episode by NAME, sharing an episode_id with the fixture.
    manual = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={
            "dataset_id": "lerobot-demo",  # the NAME alias, not the canonical id
            "episode_id": "episode_000000",
            "frame_count": 99,
        },
    )
    assert manual.status_code == 200, manual.text

    imported = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "lerobot-demo",
            "format": "lerobot",
        },
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["status"] == "succeeded", imported.text

    datasets = [d for d in client.get("/api/embodied-platform/datasets").json() if d["name"] == "lerobot-demo"]
    assert len(datasets) == 1
    dataset = datasets[0]

    episodes = [e for e in client.get("/api/embodied-platform/episodes").json() if e["episode_id"] == "episode_000000"]
    # The import must NOT materialize a second episode_000000.
    assert len(episodes) == 1
    # The manually created episode resolved to the canonical dataset id.
    assert episodes[0]["dataset_id"] == dataset["id"]
    # 3 distinct fixture episodes total (the shared one deduped), count in sync.
    canonical_eps = [e for e in client.get("/api/embodied-platform/episodes").json() if e["dataset_id"] == dataset["id"]]
    assert len(canonical_eps) == 3
    assert dataset["episode_count"] == 3


def _save_annotation_typed(
    client: TestClient,
    dataset_id: str,
    episode_id: str,
    labels: list[dict],
    *,
    task_type: str,
    assignee: str = "annotator-a",
) -> dict:
    response = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_admin_headers(),
        json={
            "dataset_id": dataset_id,
            "episode_id": episode_id,
            "task_type": task_type,
            "assignee": assignee,
            "labels": labels,
            "status": "accepted",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_trained_ready_gate_ignores_non_segment_task_types(tmp_path, monkeypatch):
    """Bug 4: QC coverage and inter-annotator agreement must be measured over
    trajectory_segment tasks only. An orthogonal success_check task (no segments)
    must not zero out an otherwise-passing episode and 409 the trained-ready gate."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-mixed", 100)
    # Two trajectory_segment annotators -> coverage 1.0, agreement 1.0.
    _save_annotation(
        client, dataset["id"], "episode-mixed",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-a",
    )
    _save_annotation(
        client, dataset["id"], "episode-mixed",
        [{"start_frame": 0, "end_frame": 100, "skill_id": "grasp"}], assignee="ann-b",
    )
    # An orthogonal success_check task with no segments (API-valid).
    _save_annotation_typed(
        client, dataset["id"], "episode-mixed", [],
        task_type="success_check", assignee="reviewer-a",
    )

    # The QC report must still show the segment-based metrics, not 0.0.
    report = client.get(f"/api/embodied-platform/datasets/{dataset['id']}/qc").json()
    row = next(r for r in report["episodes"] if r["episode_id"] == "episode-mixed")
    assert row["coverage"] == 1.0
    assert row["agreement"] == 1.0
    assert row["passed"] is True
    assert report["passed"] is True

    promote = client.post(
        f"/api/embodied-platform/datasets/{dataset['id']}/trained-ready",
        headers=_ml_headers(),
    )
    assert promote.status_code == 200, promote.text
    assert promote.json()["trained_ready"] is True


def test_learning_queue_rejects_duplicate_active_enqueue(tmp_path, monkeypatch):
    """Bug 5: a duplicate ACTIVE learning item for the same (episode_id, reason,
    priority) must 409 (matching the SPA requireNewLearningIdentity contract); a
    duplicate is allowed once the prior item is no longer active."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode(client, dataset["id"], "episode-dedup")

    payload = {
        "dataset_id": dataset["id"],
        "episode_id": "episode-dedup",
        "reason": "low confidence",
        "priority": "high",
    }

    first = client.post("/api/embodied-platform/learning-queue", headers=_annotator_headers(), json=payload)
    assert first.status_code == 200, first.text
    first_id = first.json()["id"]

    # Identical active enqueue -> 409.
    dup = client.post("/api/embodied-platform/learning-queue", headers=_annotator_headers(), json=payload)
    assert dup.status_code == 409, dup.text

    # A differing tuple (different priority) is still allowed while the first is active.
    other = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-dedup",
            "reason": "low confidence",
            "priority": "normal",
        },
    )
    assert other.status_code == 200, other.text

    # Drive the first item to a non-active (terminal) state: queued -> cancelled.
    cancelled = client.patch(
        f"/api/embodied-platform/learning-queue/{first_id}/status",
        headers=_ml_headers(),
        json={"status": "cancelled", "message": "superseded"},
    )
    assert cancelled.status_code == 200, cancelled.text

    # Now an identical enqueue is allowed because no ACTIVE duplicate remains.
    revived = client.post("/api/embodied-platform/learning-queue", headers=_annotator_headers(), json=payload)
    assert revived.status_code == 200, revived.text


def test_import_storage_uri_reuse_message_names_the_reused_dataset(tmp_path, monkeypatch):
    """Bug 6: when ingest REUSES an existing dataset by storage_uri (under a
    different name), the success message and import.succeeded audit detail must
    name the dataset that actually received the episodes — the reused dataset's
    name — not the never-created dataset_name from the request."""
    client = _client(tmp_path, monkeypatch)

    resolved_uri = str(LEROBOT_FIXTURE.resolve())
    pre_created = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": "orig",
            "modality": "vision_language_action",
            "robot_type": "so100",
            "storage_uri": resolved_uri,
            "description": "Pre-existing row at the import's storage location.",
        },
    )
    assert pre_created.status_code == 200, pre_created.text

    # Import targets a name that does NOT exist; it reuses 'orig' by storage_uri.
    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "brandnew",
            "format": "lerobot",
        },
    )
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] == "succeeded", response.text
    # Message names the dataset that received the episodes (the reused 'orig').
    assert "orig" in job["message"], job["message"]
    assert "brandnew" not in job["message"], job["message"]

    # 'brandnew' was never created.
    datasets = client.get("/api/embodied-platform/datasets").json()
    assert all(d["name"] != "brandnew" for d in datasets), datasets

    # The import.succeeded audit event also names 'orig', not 'brandnew'.
    audit = client.get("/api/embodied-platform/audit-events").json()
    succeeded = [e for e in audit if e["action"] == "import.succeeded"]
    assert succeeded, audit
    assert "orig" in succeeded[-1]["detail"], succeeded[-1]
    assert "brandnew" not in succeeded[-1]["detail"], succeeded[-1]


def test_system_settings_patch_is_partial_merge(tmp_path, monkeypatch):
    """Bug 7: PATCH /system/settings must be a PARTIAL MERGE — unspecified fields
    keep their current persisted value rather than reverting to schema defaults.
    The merged result is still validated (out-of-range field -> 422)."""
    client = _client(tmp_path, monkeypatch)

    # Establish a non-default full settings state.
    full = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_admin_headers(),
        json={
            "retention_days": 99,
            "offline_mode": False,
            "active_robot_fleet": "fleetZ",
            "approval_required_for_edge": False,
        },
    )
    assert full.status_code == 200, full.text

    # Partial PATCH touching only retention_days must preserve the other three.
    partial = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_admin_headers(),
        json={"retention_days": 7},
    )
    assert partial.status_code == 200, partial.text

    settings = client.get("/api/embodied-platform/system/settings").json()
    assert settings["retention_days"] == 7
    assert settings["offline_mode"] is False  # preserved, not reverted to True default
    assert settings["active_robot_fleet"] == "fleetZ"  # preserved
    assert settings["approval_required_for_edge"] is False  # preserved

    # The merged result is still validated: an out-of-range value -> 422 (not 500).
    bad = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_admin_headers(),
        json={"retention_days": 99999},
    )
    assert bad.status_code == 422, bad.text
    # The rejected PATCH did not mutate persisted state.
    assert client.get("/api/embodied-platform/system/settings").json()["retention_days"] == 7


def test_system_settings_patch_remains_admin_only(tmp_path, monkeypatch):
    """Bug 7 guard: the partial-merge change must keep admin-only RBAC."""
    client = _client(tmp_path, monkeypatch)
    denied = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_ml_headers(),
        json={"retention_days": 7},
    )
    assert denied.status_code == 403, denied.text


def test_head_healthz_returns_200(tmp_path, monkeypatch):
    """Bug 8: HEAD /healthz must answer 200 (the canonical lightweight liveness
    probe), not 405. /healthz lives on api.main.app, so build a client over it.
    No `with` context so the DB-dependent lifespan is skipped."""
    from api.main import app

    client = TestClient(app)
    response = client.head("/healthz")
    assert response.status_code == 200, response.text
    # GET still works.
    assert client.get("/healthz").status_code == 200


def test_ambiguous_model_alias_is_rejected_409(tmp_path, monkeypatch):
    """Bug 9: a model alias matching >1 distinct model must be rejected (409),
    not silently bound to the first-stored match by insertion order. A unique
    alias still resolves."""
    client = _client(tmp_path, monkeypatch)

    # Model C: name='alpha'. Model D: version='alpha'. The alias 'alpha' matches
    # two distinct models across the (name, version) namespace.
    c = client.post(
        "/api/embodied-platform/models",
        headers=_ml_headers(),
        json={"name": "alpha", "version": "x", "artifact_uri": "models://c/1"},
    )
    assert c.status_code == 200, c.text
    d = client.post(
        "/api/embodied-platform/models",
        headers=_ml_headers(),
        json={"name": "other", "version": "alpha", "artifact_uri": "models://d/1"},
    )
    assert d.status_code == 200, d.text

    ambiguous = client.post(
        "/api/embodied-platform/simulation-jobs",
        headers=_ml_headers(),
        json={"scenario": "pick", "model_id": "alpha", "simulator": "isaac"},
    )
    assert ambiguous.status_code == 409, ambiguous.text

    ambiguous_dep = client.post(
        "/api/embodied-platform/deployments",
        headers=_deployment_headers(),
        json={"model_id": "alpha", "target": "jetson-orin", "environment": "warehouse-a"},
    )
    assert ambiguous_dep.status_code == 409, ambiguous_dep.text

    # A unique alias (the canonical id of C) still resolves.
    unique = client.post(
        "/api/embodied-platform/simulation-jobs",
        headers=_ml_headers(),
        json={"scenario": "pick", "model_id": c.json()["id"], "simulator": "isaac"},
    )
    assert unique.status_code == 200, unique.text
    assert unique.json()["model_id"] == c.json()["id"]


def test_forged_signature_with_forbidden_role_reports_invalid_signature(tmp_path, monkeypatch):
    """Bug 10: authenticate-before-authorize. A forged signature combined with a
    forbidden role must fail on the SIGNATURE (403 'invalid ... signature'), not
    leak the allowed-role set via the role-list message."""
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/training-jobs",
        headers={
            "X-Embodied-Role": "viewer",  # not an ml_actor role
            "X-Embodied-Actor": "attacker",
            "X-Embodied-Signature": "forged",
        },
        json={
            "name": "policy-run",
            "dataset_id": "ds-x",
            "base_model": "base",
            "optimizer": "lora",
        },
    )
    assert response.status_code == 403, response.text
    detail = response.json()["detail"]
    assert "signature" in detail, detail
    assert "requires one of" not in detail, detail


def test_annotation_label_out_of_episode_bounds_is_rejected_422(tmp_path, monkeypatch):
    """Bug 11: a label whose end_frame exceeds the episode frame_count must be
    rejected (422) — labels must lie within the episode. An in-bounds label
    still saves."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    _create_episode_with_frames(client, dataset["id"], "episode-bounds", frame_count=10)

    out_of_bounds = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-bounds",
            "task_type": "trajectory_segment",
            "assignee": "labeler-a",
            "labels": [{"start_frame": 0, "end_frame": 99999, "skill_id": "grasp"}],
        },
    )
    assert out_of_bounds.status_code == 422, out_of_bounds.text

    in_bounds = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": dataset["id"],
            "episode_id": "episode-bounds",
            "task_type": "trajectory_segment",
            "assignee": "labeler-a",
            "labels": [{"start_frame": 0, "end_frame": 10, "skill_id": "grasp"}],
        },
    )
    assert in_bounds.status_code == 200, in_bounds.text


def _no_raise_client(tmp_path, monkeypatch) -> TestClient:
    """Same wiring as ``_client`` but with ``raise_server_exceptions=False`` so an
    unhandled 500 surfaces as a 500 *response* the test can assert on, instead of
    re-raising inside the test process. Used by the 500-guard tests below."""
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", "pytest-embodied-platform-secret")
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE", LOGIN_PASSCODE)
    from api.embodied_platform.routes import register_validation_handlers, router

    app = FastAPI()
    app.include_router(router)
    register_validation_handlers(app)
    return TestClient(app, raise_server_exceptions=False)


def _write_lerobot_root(root: Path, info: dict, episodes_jsonl: str) -> None:
    """Materialize a minimal LeRobot v2 root (meta/info.json + episodes.jsonl)."""
    import json

    meta = root / "meta"
    meta.mkdir(parents=True)
    (meta / "info.json").write_text(json.dumps(info))
    (meta / "episodes.jsonl").write_text(episodes_jsonl)


# --- Item 1 (HIGH): episode identity must be DATASET-SCOPED, not global -------

def test_same_episode_id_in_two_datasets_is_independently_annotatable(tmp_path, monkeypatch):
    """Two distinct LeRobot datasets may each legitimately hold 'episode_000000'.
    Annotating beta + 'episode_000000' must resolve the episode WITHIN beta (200),
    not bind to alpha's identically-named episode and 422 as 'not part of beta'.

    Repro for the HIGH fix: before the dataset-scoping fix, _require_episode_in_dataset
    used a GLOBAL first-match on episode_id, so a second imported dataset's episodes
    were unannotatable. After the fix both datasets are independent."""
    client = _client(tmp_path, monkeypatch)

    # Import the SAME fixture content from two distinct paths, as two datasets.
    alpha_root = tmp_path / "alpha_lerobot"
    beta_root = tmp_path / "beta_lerobot"
    info = {"codebase_version": "v2.0", "robot_type": "so100", "fps": 30}
    rows = '{"episode_index": 0, "length": 120}\n'
    _write_lerobot_root(alpha_root, info, rows)
    _write_lerobot_root(beta_root, info, rows)

    for name, root in (("alpha", alpha_root), ("beta", beta_root)):
        imported = client.post(
            "/api/embodied-platform/imports",
            headers=_admin_headers(),
            json={"source_uri": root.as_uri(), "dataset_name": name, "format": "lerobot"},
        )
        assert imported.status_code == 200, imported.text
        assert imported.json()["status"] == "succeeded", imported.text

    datasets = {d["name"]: d for d in client.get("/api/embodied-platform/datasets").json()}
    assert "alpha" in datasets and "beta" in datasets
    # Each dataset materialized its OWN episode_000000.
    episodes = client.get("/api/embodied-platform/episodes").json()
    assert len([e for e in episodes if e["episode_id"] == "episode_000000"]) == 2

    # Annotating beta's episode_000000 must succeed (was 422 before the fix).
    beta = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": "beta",
            "episode_id": "episode_000000",
            "task_type": "trajectory_segment",
            "assignee": "labeler-a",
            "labels": [{"start_frame": 0, "end_frame": 60, "skill_id": "grasp"}],
        },
    )
    assert beta.status_code == 200, beta.text

    # alpha stays independently annotatable too.
    alpha = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": "alpha",
            "episode_id": "episode_000000",
            "task_type": "trajectory_segment",
            "assignee": "labeler-a",
            "labels": [{"start_frame": 0, "end_frame": 60, "skill_id": "grasp"}],
        },
    )
    assert alpha.status_code == 200, alpha.text

    # Each annotation bound to the episode of the dataset it named — independent.
    tasks = client.get("/api/embodied-platform/annotation-tasks").json()
    assert {t["dataset_id"] for t in tasks} == {datasets["alpha"]["id"], datasets["beta"]["id"]} \
        or {"alpha", "beta"}.issubset({t["dataset_id"] for t in tasks})
    assert len(tasks) == 2


def test_create_episode_allows_same_episode_id_across_datasets(tmp_path, monkeypatch):
    """The episode_id uniqueness check must be scoped to the TARGET dataset: two
    datasets may each legitimately hold 'episode_000000'. Before the fix the check
    was global, so the second dataset's episode creation 409'd."""
    client = _client(tmp_path, monkeypatch)
    alpha = _create_dataset(client, "alpha-ds")
    beta = _create_dataset(client, "beta-ds")

    first = _create_episode(client, alpha["id"], "episode_000000")
    second = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={"dataset_id": beta["id"], "episode_id": "episode_000000", "frame_count": 120},
    )
    assert second.status_code == 200, second.text
    # Each persisted under its own canonical dataset id.
    assert first["dataset_id"] == alpha["id"]
    assert second.json()["dataset_id"] == beta["id"]

    # A genuine duplicate WITHIN the same dataset is still rejected.
    dup = client.post(
        "/api/embodied-platform/episodes",
        headers=_admin_headers(),
        json={"dataset_id": alpha["id"], "episode_id": "episode_000000", "frame_count": 120},
    )
    assert dup.status_code == 409, dup.text


def test_learning_queue_enqueue_is_dataset_scoped(tmp_path, monkeypatch):
    """The learning-queue enqueue must resolve the episode WITHIN the named dataset,
    not by a GLOBAL episode_id first-match. Two datasets each hold 'episode_000000':

      - enqueuing for dataset B's episode resolves to B (not A);
      - the SAME episode_id enqueued under A and under B both succeed — they are
        distinct (dataset_id, episode_id) identities, not a false duplicate;
      - a dataset_id that does NOT contain the episode -> 422 (orphan reference).
    """
    client = _client(tmp_path, monkeypatch)
    alpha = _create_dataset(client, "alpha-ds")
    beta = _create_dataset(client, "beta-ds")
    # Both datasets legitimately hold the same episode_id.
    _create_episode(client, alpha["id"], "episode_000000")
    _create_episode(client, beta["id"], "episode_000000")
    # An episode that exists ONLY in alpha, to prove the cross-dataset 422 guard.
    _create_episode(client, alpha["id"], "alpha-only-ep")

    payload = {"episode_id": "episode_000000", "reason": "low confidence", "priority": "high"}

    # Enqueue for B's episode_000000 resolves to B (not A's global first-match).
    enq_beta = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={"dataset_id": beta["id"], **payload},
    )
    assert enq_beta.status_code == 200, enq_beta.text
    assert enq_beta.json()["dataset_id"] == beta["id"]

    # The SAME episode_id under A is NOT a false duplicate — distinct dataset scope.
    enq_alpha = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={"dataset_id": alpha["id"], **payload},
    )
    assert enq_alpha.status_code == 200, enq_alpha.text
    assert enq_alpha.json()["dataset_id"] == alpha["id"]

    # Both items persisted, each bound to its own dataset.
    items = client.get("/api/embodied-platform/learning-queue").json()
    assert {i["dataset_id"] for i in items} == {alpha["id"], beta["id"]}

    # A within-scope exact duplicate IS rejected (the dedup key still works).
    dup = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={"dataset_id": beta["id"], **payload},
    )
    assert dup.status_code == 409, dup.text

    # An episode that exists only in alpha is 'not part of' beta -> 422.
    orphan = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={"dataset_id": beta["id"], "episode_id": "alpha-only-ep", "reason": "x", "priority": "normal"},
    )
    assert orphan.status_code == 422, orphan.text


def test_annotation_still_rejects_episode_id_absent_from_resolved_dataset(tmp_path, monkeypatch):
    """Dataset-scoping must NOT weaken the cross-dataset guard: an episode_id that
    exists only in another dataset is still 'not part of' the named dataset (422),
    even though a global match exists. Guards Rule 9 — the scoping fix must keep
    rejecting genuinely cross-dataset references."""
    client = _client(tmp_path, monkeypatch)
    alpha = _create_dataset(client, "alpha-ds")
    _create_dataset(client, "beta-ds")
    _create_episode(client, alpha["id"], "alpha-only-ep")

    rejected = client.post(
        "/api/embodied-platform/annotation-tasks",
        headers=_annotator_headers(),
        json={
            "dataset_id": "beta-ds",  # episode lives in alpha, not beta
            "episode_id": "alpha-only-ep",
            "task_type": "trajectory_segment",
            "assignee": "labeler-a",
            "labels": [{"start_frame": 0, "end_frame": 10, "skill_id": "grasp"}],
        },
    )
    assert rejected.status_code == 422, rejected.text


# --- Items 2-4: hardening — corrupt/edge inputs must never 500 ----------------

def test_import_with_non_finite_fps_is_failed_job_not_500(tmp_path, monkeypatch):
    """Item 2: meta/info.json fps = Infinity (json.load accepts bare Infinity)
    must record a FAILED import job, never a 500 from int(inf) raising
    OverflowError outside create_import's IngestError catch."""
    client = _no_raise_client(tmp_path, monkeypatch)
    root = tmp_path / "inf_fps_lerobot"
    # json.dumps won't emit Infinity by default; write the raw token directly.
    meta = root / "meta"
    meta.mkdir(parents=True)
    (meta / "info.json").write_text('{"robot_type": "so100", "fps": Infinity}')
    (meta / "episodes.jsonl").write_text('{"episode_index": 0, "length": 120}\n')

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={"source_uri": root.as_uri(), "dataset_name": "inf-fps", "format": "lerobot"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "failed", response.text
    # No partial dataset materialized from the failed parse.
    assert all(d["name"] != "inf-fps" for d in client.get("/api/embodied-platform/datasets").json())


def test_import_with_nan_fps_is_failed_job_not_500(tmp_path, monkeypatch):
    """Item 2 sibling: fps = NaN must also fail cleanly (int(nan) -> ValueError)."""
    client = _no_raise_client(tmp_path, monkeypatch)
    root = tmp_path / "nan_fps_lerobot"
    meta = root / "meta"
    meta.mkdir(parents=True)
    (meta / "info.json").write_text('{"robot_type": "so100", "fps": NaN}')
    (meta / "episodes.jsonl").write_text('{"episode_index": 0, "length": 120}\n')

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={"source_uri": root.as_uri(), "dataset_name": "nan-fps", "format": "lerobot"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "failed", response.text


def test_import_with_nul_byte_in_source_uri_is_not_500(tmp_path, monkeypatch):
    """Item 3: a NUL byte in source_uri must not 500. Path(...).resolve() raises
    ValueError('embedded null byte'), which was outside _resolve_local_root's
    except clause. After the fix it is a clean FAILED job (never a 500)."""
    client = _no_raise_client(tmp_path, monkeypatch)
    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={"source_uri": "/tmp/lerobot\x00root", "dataset_name": "nul-ds", "format": "lerobot"},
    )
    assert response.status_code != 500, response.text
    # Convention: a parse failure is a persisted FAILED job (200), not a crash.
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "failed", response.text


def test_patch_settings_with_explicit_null_field_is_422_not_500(tmp_path, monkeypatch):
    """Item 4: PATCH /system/settings with an explicit null on a non-nullable
    setting must be a clean 422, not a 500 from SystemSettings.model_validate
    choking on a None merged into a required field."""
    client = _no_raise_client(tmp_path, monkeypatch)
    response = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_admin_headers(),
        json={"retention_days": None},
    )
    assert response.status_code == 422, response.text

    # A null on the bool / str fields is likewise a 422, never a 500.
    for field in ("offline_mode", "active_robot_fleet", "approval_required_for_edge"):
        resp = client.patch(
            "/api/embodied-platform/system/settings",
            headers=_admin_headers(),
            json={field: None},
        )
        assert resp.status_code == 422, (field, resp.text)


def test_patch_settings_partial_merge_still_works_after_null_guard(tmp_path, monkeypatch):
    """The null guard must not break the legitimate partial-merge path: a single
    provided non-null field updates only that field and 200s (omitted fields keep
    their current value)."""
    client = _client(tmp_path, monkeypatch)
    before = client.get("/api/embodied-platform/system/settings").json()

    response = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_admin_headers(),
        json={"retention_days": 45},
    )
    assert response.status_code == 200, response.text
    merged = response.json()
    assert merged["retention_days"] == 45
    # Omitted fields kept their prior value (PATCH semantics).
    assert merged["active_robot_fleet"] == before["active_robot_fleet"]
    assert merged["offline_mode"] == before["offline_mode"]


# ---------------------------------------------------------------------------
# Blue-team regression guards (white-team adjudication 2026-06-08, F1-F12).
# Each pins the SECURE behavior of a hardening fix so a future change cannot
# silently re-open the finding. One test per finding; the WHY is in each
# docstring (Rule 9 — encode intent, not just behavior).
# ---------------------------------------------------------------------------


def test_metric_key_length_is_bounded_422(tmp_path, monkeypatch):
    """F1: the metrics validator must bound key LENGTH, not just key count. The
    count cap alone (<=100 keys) leaves a single key unbounded, so one POST /models
    could persist ~100 MB of key bytes into the SHARED state.json — re-parsed on
    every later read/write, slowing the platform for ALL principals. A single
    oversized metric KEY (count == 1, so the count cap cannot fire) must 422 before
    it is persisted. Guards the key-length cap specifically, distinct from the
    existing key-COUNT cap test."""
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/models",
        headers=_ml_headers(),
        json={
            "name": "m",
            "version": "1",
            "artifact_uri": "s3://x",
            # One key (count cap can't fire), 129 chars (> the 128 length cap).
            "metrics": {"k" * 129: 0.1},
        },
    )
    assert response.status_code == 422, response.status_code
    # And it must NOT have been persisted: no model row survives the rejection.
    assert client.get("/api/embodied-platform/models").json() == []


def test_learning_queue_dedup_resists_episode_id_alias(tmp_path, monkeypatch):
    """F2: the learning-queue active-item dedup must key on the RESOLVED canonical
    episode id, not the raw alias the caller passed. An episode is addressable by
    BOTH its canonical episode_id and its row id; enqueueing first under the
    canonical episode_id and then under the row-id alias resolves to the SAME
    physical episode, so the second enqueue must 409 — not create a second active
    item for one episode. Without canonicalization the alias slips past the dedup
    (two active items for one episode)."""
    client = _client(tmp_path, monkeypatch)
    dataset = _create_dataset(client)
    episode = _create_episode(client, dataset["id"], "episode-alias")
    # The episode is addressable by its canonical episode_id AND its row id.
    canonical_episode_id = episode["episode_id"]
    row_id_alias = episode["id"]
    assert row_id_alias != canonical_episode_id

    base = {"dataset_id": dataset["id"], "reason": "low confidence", "priority": "high"}

    first = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={**base, "episode_id": canonical_episode_id},
    )
    assert first.status_code == 200, first.text

    # Same physical episode, addressed by the ROW-ID ALIAS instead — must 409.
    aliased = client.post(
        "/api/embodied-platform/learning-queue",
        headers=_annotator_headers(),
        json={**base, "episode_id": row_id_alias},
    )
    assert aliased.status_code == 409, aliased.text
    # Exactly one active item exists for the episode — the alias did not duplicate.
    items = client.get("/api/embodied-platform/learning-queue").json()
    assert len(items) == 1


def test_unwritable_lock_path_still_serves_reads_200(tmp_path, monkeypatch):
    """F5: a read-only / unwritable data root must NOT 500 every endpoint. The
    file lock is opened in append-create mode on the read path; if the lock file
    cannot be created, a SHARED read must degrade to a best-effort unlocked read
    (the in-process RLock still serializes readers) so unauthenticated GETs keep
    working on an ops misconfig — instead of every endpoint 500ing.

    We make the lock UNCREATABLE deterministically (and without chmod, which is a
    no-op under root) by pre-creating ``state.json.lock`` as a DIRECTORY: opening
    it in append mode raises IsADirectoryError (an OSError), exercising the
    read-resilience branch. The seeded dataset must still come back, proving a real
    read happened (not just the empty-state fallback)."""
    import json as _json

    from api.embodied_platform.repository import COLLECTIONS

    root = Path(tmp_path)
    state = {name: [] for name in COLLECTIONS}
    state["system_settings"] = {}
    state["datasets"] = [
        {
            "id": "ds-readonly",
            "name": "readonly-ds",
            "modality": "vision_language_action",
            "robot_type": "so100",
            "storage_uri": "file:///datasets/readonly",
            "description": None,
            "episode_count": 0,
            "created_at": "2026-05-30T00:00:00+00:00",
            "trained_ready": False,
        }
    ]
    # Direct write (a client write is blocked) so the lock dir can't interfere yet.
    (root / "state.json").write_text(_json.dumps(state))
    # Make the lock path UNCREATABLE: a directory cannot be opened in append mode.
    (root / "state.json.lock").mkdir()

    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_DATA_ROOT", str(root))
    monkeypatch.setenv("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET", "pytest-embodied-platform-secret")
    from api.embodied_platform.routes import router

    app = FastAPI()
    app.include_router(router)
    read_client = TestClient(app, raise_server_exceptions=False)

    response = read_client.get("/api/embodied-platform/datasets")
    assert response.status_code == 200, response.text
    # A genuine read of the seeded state, not the empty-state degrade.
    assert [d["id"] for d in response.json()] == ["ds-readonly"]


def test_dataset_dedup_normalizes_nfc_so_nfd_name_collides(tmp_path, monkeypatch):
    """F6: dataset dedup must NFC-normalize before the exact-byte compare so a
    visually-identical NFD spelling cannot coexist as a second row. 'caf\\u00e9'
    (NFC, one precomposed e-acute) and 'cafe\\u0301' (NFD, e + combining accent)
    render identically but are different byte strings; without normalization both
    persist (duplicate visible rows). With it, the second create collides on NAME
    -> 409.

    Isolation: the second create uses a DIFFERENT storage_uri, so the ONLY thing
    that can trigger the 409 is the normalized name. If the NFC fix were reverted,
    neither dedup field would match and the create would 200 — failing this test."""
    client = _client(tmp_path, monkeypatch)

    nfc_name = "café-pick"          # precomposed e-acute
    nfd_name = "café-pick"         # 'e' + combining acute accent
    assert nfc_name != nfd_name           # different bytes, identical glyphs

    first = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": nfc_name,
            "modality": "vision_language_action",
            "robot_type": "so100",
            "storage_uri": "file:///datasets/nfc-one",
            "description": None,
        },
    )
    assert first.status_code == 200, first.text

    second = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": nfd_name,
            "modality": "vision_language_action",
            "robot_type": "so100",
            # Deliberately distinct storage_uri so only the NAME can collide.
            "storage_uri": "file:///datasets/nfd-two",
            "description": None,
        },
    )
    assert second.status_code == 409, second.text
    assert "already exists" in second.json()["detail"]
    # Exactly one dataset persisted — the NFD spelling did not create a twin.
    assert len(client.get("/api/embodied-platform/datasets").json()) == 1


def test_control_chars_are_stripped_from_string_fields(tmp_path, monkeypatch):
    """F7: C0/C1 control characters (NUL, ANSI escape, etc.) must be stripped from
    stripped string fields, never persisted verbatim — a NUL or terminal-escape
    payload in a stored name corrupts logs/terminals and downstream consumers. We
    embed a NUL and an ESC in the dataset name; the persisted+returned value must
    contain NO codepoint in the C0 (U+0000-U+001F) or C1 (U+0080-U+009F) ranges.

    We assert a control-char PREDICATE, not a fixed cleaned string: stripping ESC
    leaves the trailing printable '[31m' of an ANSI sequence, so an equality check
    on the cleaned text would be brittle and over-specified."""
    client = _client(tmp_path, monkeypatch)

    dirty_name = "ware\x00house\x1b[31m-pick"
    response = client.post(
        "/api/embodied-platform/datasets",
        headers=_admin_headers(),
        json={
            "name": dirty_name,
            "modality": "vision_language_action",
            "robot_type": "so100",
            "storage_uri": "file:///datasets/ctrl",
            "description": None,
        },
    )
    assert response.status_code == 200, response.text
    stored = response.json()["name"]

    assert "\x00" not in stored and "\x1b" not in stored
    # No C0/C1 control codepoint survives anywhere in the persisted value.
    assert not any(
        ("\x00" <= ch <= "\x08")
        or ch in "\x0b\x0c"
        or ("\x0e" <= ch <= "\x1f")
        or ("\x80" <= ch <= "\x9f")
        for ch in stored
    ), repr(stored)
    # Read-back confirms the SANITIZED value is what was persisted, not just echoed.
    listed = client.get("/api/embodied-platform/datasets").json()
    assert "\x00" not in listed[0]["name"] and "\x1b" not in listed[0]["name"]


def test_system_settings_get_and_patch_survive_corrupt_persisted_blob(tmp_path, monkeypatch):
    """F8: a schema-violating persisted system_settings blob must NOT 500 the GET
    AND must NOT 500 the PATCH (PATCH validated the stored blob before it could
    self-heal, leaving it unrepairable via the API). Repair-on-read falls back to
    valid SystemSettings defaults: GET returns a valid 200, and a PATCH overwrites
    the corrupt blob and 200s — restoring API repairability."""
    def _corrupt(state):
        # retention_days far outside [1, 3650]; offline_mode a string, not a bool.
        state["system_settings"] = {"retention_days": 999999, "offline_mode": "nope"}

    client = _corrupt_state_client(tmp_path, monkeypatch, _corrupt)

    got = client.get("/api/embodied-platform/system/settings")
    assert got.status_code == 200, got.text
    # Repaired to defaults rather than echoing the out-of-range corrupt value.
    assert got.json()["retention_days"] == 30

    patched = client.patch(
        "/api/embodied-platform/system/settings",
        headers=_admin_headers(),
        json={"retention_days": 60},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["retention_days"] == 60


def test_id_less_persisted_row_is_404_not_500_and_excluded_from_list(tmp_path, monkeypatch):
    """F9: an id-less persisted row (out-of-band corruption) must not 500 the
    status-PATCH (a raw item['id'] subscript would KeyError) nor the list-GET
    (response_model rejects the malformed row). The status-PATCH must fall through
    to a clean 404 (item.get('id') never matches), and the list-GET must drop the
    malformed row and 200 with the healthy rows — never expose the whole list as a
    500."""
    def _corrupt(state):
        # Two learning-queue rows: one healthy, one missing its 'id'.
        state["learning_queue"] = [
            {
                "id": "learn-ok",
                "dataset_id": "ds-corrupt",
                "episode_id": "episode-corrupt",
                "reason": "ok row",
                "priority": "normal",
                "status": "queued",
                "created_at": "2026-05-30T00:00:00+00:00",
                "updated_at": "2026-05-30T00:00:00+00:00",
            },
            {
                # No 'id' key at all.
                "dataset_id": "ds-corrupt",
                "episode_id": "episode-corrupt",
                "reason": "id-less row",
                "priority": "normal",
                "status": "queued",
                "created_at": "2026-05-30T00:00:00+00:00",
                "updated_at": "2026-05-30T00:00:00+00:00",
            },
        ]

    client = _corrupt_state_client(tmp_path, monkeypatch, _corrupt)

    # PATCH targeting a non-existent id must be a clean 404, never a KeyError 500.
    patched = client.patch(
        "/api/embodied-platform/learning-queue/no-such-id/status",
        headers=_ml_headers(),
        json={"status": "running"},
    )
    assert patched.status_code == 404, patched.text

    # The list drops the malformed (id-less) row and 200s with the healthy one.
    listed = client.get("/api/embodied-platform/learning-queue")
    assert listed.status_code == 200, listed.text
    assert [item["id"] for item in listed.json()] == ["learn-ok"]


def test_unsupported_import_format_fails_job_without_materializing(tmp_path, monkeypatch):
    """F12: the import `format` field is NOT a silent no-op. Only 'lerobot' has a
    real parser; a non-lerobot format (rosbag/jsonl/...) must FAIL the job with a
    clear message instead of being misparsed as LeRobot. The format check precedes
    the parse, so the side-effect assertion is what encodes the finding: NO dataset
    and NO episodes may be materialized for the rejected format."""
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/embodied-platform/imports",
        headers=_admin_headers(),
        json={
            # A real LeRobot root, but advertised under a non-lerobot format.
            "source_uri": LEROBOT_FIXTURE.as_uri(),
            "dataset_name": "rosbag-attempt",
            "format": "rosbag",
        },
    )
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] == "failed", job
    assert "rosbag" in (job["message"] or "")

    # The fixture was NOT parsed as LeRobot: no dataset, no episodes materialized.
    assert client.get("/api/embodied-platform/datasets").json() == []
    assert client.get("/api/embodied-platform/episodes").json() == []
