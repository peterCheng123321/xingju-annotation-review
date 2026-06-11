"""FastAPI routes for the embodied-only platform MVP."""
from __future__ import annotations

from collections.abc import Callable
import hmac
import math
import os
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ValidationError

from .ingest import IngestError, IngestResult, parse_lerobot_root
from .qc import DatasetNotFound, dataset_qc
from .repository import JsonRepository
from .schema import (
    AnnotationTask,
    AnnotationTaskCreate,
    AuditEvent,
    AuditEventCreate,
    Dataset,
    DatasetCreate,
    Deployment,
    DeploymentCreate,
    Episode,
    EpisodeCreate,
    ImportJob,
    ImportJobCreate,
    LearningQueueItem,
    LearningQueueItemCreate,
    ModelVersion,
    ModelVersionCreate,
    MonitoringOverview,
    QCReport,
    QCThresholds,
    SessionRequest,
    SessionResponse,
    SimulationJob,
    SimulationJobCreate,
    StatusUpdate,
    SystemSettings,
    SystemSettingsPatch,
    TrainingJob,
    TrainingJobCreate,
    new_id,
    now_iso,
)


router = APIRouter(prefix="/api/embodied-platform", tags=["embodied-platform"])

WRITE_ROLES = {
    "admin",
    "data_manager",
    "annotator",
    "reviewer",
    "ml_engineer",
    "deployment_operator",
    # Compatibility with the initial scaffold; production UI uses the specific roles above.
    "operator",
}

JOB_TRANSITIONS = {
    "queued": {"running", "failed", "cancelled"},
    "running": {"succeeded", "failed", "cancelled"},
    "failed": {"queued"},
    "cancelled": {"queued"},
    "succeeded": set(),
}

# Import formats the ingest pipeline can actually parse. The ImportJobCreate
# schema's `format` Literal advertises more values, but only LeRobot has a real
# parser (parse_lerobot_root); any other format would otherwise be silently
# parsed AS LeRobot. The route fails the import job for an unsupported format
# instead of misparsing it.
SUPPORTED_IMPORT_FORMATS = {"lerobot"}


def _repo() -> JsonRepository:
    return JsonRepository()


def require_write_actor(
    x_embodied_role: str = Header(default="viewer"),
    x_embodied_actor: str = Header(default="anonymous"),
    x_embodied_signature: str = Header(default="", alias="X-Embodied-Signature"),
) -> dict[str, str]:
    # Authenticate before authorize: verify the signature (authn) FIRST so an
    # unauthenticated caller cannot learn the allowed-role set from the authz
    # error message.
    _verify_principal_signature(x_embodied_actor, x_embodied_role, x_embodied_signature)
    if x_embodied_role not in WRITE_ROLES:
        raise HTTPException(status_code=403, detail="write access requires an embodied platform write role")
    return {"role": x_embodied_role, "actor": x_embodied_actor}


def require_roles(*allowed_roles: str) -> Callable[[str, str], dict[str, str]]:
    allowed = set(allowed_roles)

    def _dependency(
        x_embodied_role: str = Header(default="viewer"),
        x_embodied_actor: str = Header(default="anonymous"),
        x_embodied_signature: str = Header(default="", alias="X-Embodied-Signature"),
    ) -> dict[str, str]:
        # Authenticate before authorize: verify the signature (authn) FIRST so an
        # unauthenticated caller cannot enumerate the allowed-role set from the
        # authz error message.
        _verify_principal_signature(x_embodied_actor, x_embodied_role, x_embodied_signature)
        if x_embodied_role not in allowed:
            raise HTTPException(status_code=403, detail=f"requires one of: {', '.join(sorted(allowed))}")
        return {"role": x_embodied_role, "actor": x_embodied_actor}

    return _dependency


data_actor = require_roles("admin", "data_manager", "operator")
annotation_actor = require_roles("admin", "annotator", "reviewer", "operator")
ml_actor = require_roles("admin", "ml_engineer", "operator")
deployment_actor = require_roles("admin", "deployment_operator", "operator")
system_actor = require_roles("admin")


def _auth_secret() -> str:
    secret = os.environ.get("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET")
    if not secret:
        raise RuntimeError("XINGJU_EMBODIED_PLATFORM_AUTH_SECRET is required for embodied write auth")
    return secret


def _canonical_principal_message(actor: str, role: str) -> bytes:
    """Injective encoding of (actor, role) for signing.

    A bare ``f"{actor}:{role}"`` join collides (sign('a','b:c') == sign('a:b','c'))
    because a ':' in either field is indistinguishable from the separator.
    Length-prefixing each field makes the (actor, role) -> message mapping
    unambiguous so distinct principals never share a signed message.
    """
    actor_bytes = actor.encode()
    role_bytes = role.encode()
    return b"%d:%b:%d:%b" % (len(actor_bytes), actor_bytes, len(role_bytes), role_bytes)


def sign_principal(actor: str, role: str) -> str:
    return hmac.digest(_auth_secret().encode(), _canonical_principal_message(actor, role), "sha256").hex()


def _verify_principal_signature(actor: str, role: str, signature: str) -> None:
    try:
        expected = sign_principal(actor, role)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    # Compare on bytes: hmac.compare_digest rejects non-ASCII str operands with a
    # TypeError, which a non-ASCII signature header would otherwise turn into a
    # 500. Encoding both operands makes such a header a clean 403 (it is simply an
    # invalid signature).
    if not signature or not hmac.compare_digest(signature.encode(), expected.encode()):
        raise HTTPException(status_code=403, detail="invalid embodied platform principal signature")


@router.post("/session", response_model=SessionResponse)
def create_session(req: SessionRequest) -> SessionResponse:
    """Mint a principal HMAC signature so the SPA can perform live writes.

    This is the documented dev/internal login boundary — front it with SSO in
    production. Checks run in authenticate-before-authorize order so an
    unauthenticated caller cannot enumerate which roles are writable:
      1. login passcode env unset -> 503 (server not configured for login)
      2. passcode mismatch         -> 401
      3. role not a write role     -> 403
      4. auth secret unset         -> 503 (raised by sign_principal)
    """
    login_passcode = os.environ.get("XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE")
    if not login_passcode:
        raise HTTPException(status_code=503, detail="login disabled")
    # Compare on bytes: hmac.compare_digest rejects non-ASCII str operands with a
    # TypeError, which a non-ASCII passcode would otherwise turn into a 500.
    if not hmac.compare_digest(req.passcode.encode(), login_passcode.encode()):
        raise HTTPException(status_code=401, detail="invalid passcode")
    if req.role not in WRITE_ROLES:
        raise HTTPException(status_code=403, detail="role is not an embodied platform write role")
    try:
        signature = sign_principal(req.actor, req.role)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return SessionResponse(actor=req.actor, role=req.role, signature=signature, issued_at=now_iso())


def _append_audit(
    state: dict[str, Any],
    *,
    action: str,
    resource: str,
    detail: str | None,
    actor: dict[str, str],
) -> AuditEvent:
    event = AuditEvent(
        id=new_id("audit"),
        action=action,
        resource=resource,
        detail=detail,
        actor=actor["actor"],
        role=actor["role"],
        created_at=now_iso(),
    )
    state["audit_events"].append(event.model_dump(mode="json"))
    return event


def _collection(repo: JsonRepository, name: str) -> list[dict[str, Any]]:
    return repo.read()[name]


def _valid_rows(repo: JsonRepository, name: str, model: type[BaseModel]) -> list[BaseModel]:
    """Read a collection and return only rows that validate against ``model``.

    A persisted row missing required fields (out-of-band corruption) would make
    FastAPI's ``response_model`` serialization raise a 500 for the whole list,
    hiding every healthy row. Validating each row here and skipping the malformed
    ones keeps list reads a clean 200 with the good rows. The malformed rows are
    left ON DISK (never deleted) so an operator can repair them out of band."""
    rows: list[BaseModel] = []
    for row in repo.read()[name]:
        try:
            rows.append(model.model_validate(row))
        except ValidationError:
            continue
    return rows


def _find(state: dict[str, Any], collection: str, item_id: str) -> dict[str, Any]:
    for item in state[collection]:
        # item.get('id') (not item['id']): an id-less persisted row (out-of-band
        # corruption) must not raise a KeyError 500 — it simply never matches and
        # falls through to the clean 404.
        if item.get("id") == item_id:
            return item
    raise HTTPException(status_code=404, detail=f"{collection} item not found")


def _matches(item: dict[str, Any], identifier: str, fields: tuple[str, ...]) -> bool:
    return any(str(item.get(field, "")) == identifier for field in fields)


def _resolve_reference(state: dict[str, Any], collection: str, identifier: str, fields: tuple[str, ...]) -> dict[str, Any]:
    for item in state[collection]:
        if _matches(item, identifier, fields):
            return item
    raise HTTPException(status_code=422, detail=f"{collection} reference not found: {identifier}")


def _require_reference(state: dict[str, Any], collection: str, identifier: str, fields: tuple[str, ...]) -> None:
    _resolve_reference(state, collection, identifier, fields)


def _resolve_model_reference(state: dict[str, Any], identifier: str) -> dict[str, Any]:
    """Resolve a model by id|name|version, rejecting an AMBIGUOUS alias.

    Name and version share one match namespace and version strings are not
    unique, so a non-unique alias would otherwise silently bind to the
    first-stored match by insertion order. Reject an alias matching >1 DISTINCT
    model (by canonical id) with 409; a unique alias still resolves; an unknown
    alias keeps the shared 422 (orphan-reference) behavior."""
    matches = [m for m in state["models"] if _matches(m, identifier, ("id", "name", "version"))]
    distinct_ids = {m["id"] for m in matches}
    if len(distinct_ids) > 1:
        raise HTTPException(
            status_code=409,
            detail=f"model reference is ambiguous (matches {len(distinct_ids)} models): {identifier}",
        )
    if not matches:
        raise HTTPException(status_code=422, detail=f"models reference not found: {identifier}")
    return matches[0]


def _require_episode_in_dataset(state: dict[str, Any], dataset_id: str, episode_id: str) -> dict[str, Any]:
    """Resolve an episode WITHIN the resolved dataset.

    Episode identity is dataset-scoped: two datasets may each legitimately hold
    'episode_000000'. Resolving the dataset first and matching the episode_id only
    against episodes whose ``dataset_id`` belongs to that dataset (rather than a
    GLOBAL first-match) keeps every dataset's episodes independently addressable —
    so a second imported dataset's identically-named episode stays annotatable.
    An episode_id that exists only in another dataset is still 'not part of' the
    named dataset (422)."""
    dataset = _resolve_reference(state, "datasets", dataset_id, ("id", "name"))
    allowed_dataset_refs = {dataset["id"], dataset["name"], dataset_id}
    for episode in state["episodes"]:
        if episode.get("dataset_id") in allowed_dataset_refs and _matches(
            episode, episode_id, ("id", "episode_id")
        ):
            return episode
    raise HTTPException(status_code=422, detail=f"episode {episode_id} is not part of dataset {dataset_id}")


def _transition_job(job: dict[str, Any], status: str, message: str | None) -> None:
    current = job.get("status", "queued")
    if current == status:
        job.update(message=message, updated_at=now_iso())
        return
    if status not in JOB_TRANSITIONS.get(current, set()):
        raise HTTPException(status_code=409, detail=f"cannot transition job from {current} to {status}")
    job.update(status=status, message=message, updated_at=now_iso())


@router.get("/datasets", response_model=list[Dataset])
def list_datasets(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "datasets", Dataset)


@router.post("/datasets", response_model=Dataset)
def create_dataset(
    req: DatasetCreate,
    actor: dict[str, str] = Depends(data_actor),
    repo: JsonRepository = Depends(_repo),
) -> Dataset:
    def _mutate(state: dict[str, Any]) -> Dataset:
        for existing in state["datasets"]:
            if existing["name"] == req.name:
                raise HTTPException(status_code=409, detail=f"dataset already exists: {req.name}")
            if existing["storage_uri"] == req.storage_uri:
                raise HTTPException(status_code=409, detail=f"dataset storage already exists: {req.storage_uri}")
        dataset = Dataset(id=new_id("ds"), episode_count=0, created_at=now_iso(), **req.model_dump(mode="json"))
        state["datasets"].append(dataset.model_dump(mode="json"))
        _append_audit(state, action="dataset.create", resource=dataset.id, detail=dataset.name, actor=actor)
        return dataset

    return repo.mutate(_mutate)


def _compute_qc(state: dict[str, Any], dataset_id: str) -> dict[str, Any]:
    """Run dataset_qc with default thresholds, mapping a missing dataset to 404.

    Only a genuinely-missing dataset (DatasetNotFound) becomes a 404. Corrupt
    episode/label data degrades to a failing report inside dataset_qc (never a
    KeyError), so any *other* KeyError is a real bug and surfaces loud (500)
    rather than being masked as a misleading 404.
    """
    thresholds = QCThresholds().model_dump()
    try:
        return dataset_qc(state, dataset_id, thresholds)
    except DatasetNotFound as exc:
        raise HTTPException(status_code=404, detail="datasets item not found") from exc


@router.get("/datasets/{dataset_id}/qc", response_model=QCReport)
def get_dataset_qc(dataset_id: str, repo: JsonRepository = Depends(_repo)) -> QCReport:
    """Read-only temporal-IoU QC report (coverage + inter-annotator agreement)."""
    report = _compute_qc(repo.read(), dataset_id)
    return QCReport.model_validate(report)


def _assert_qc_passes(report: dict[str, Any]) -> None:
    """Raise 409 with actionable reasons if the QC gate report did not pass."""
    if report["passed"]:
        return
    failing = [row for row in report["episodes"] if not row["passed"]]
    reasons = _gate_failure_reasons(report, failing)
    raise HTTPException(
        status_code=409,
        detail={"message": "dataset does not pass QC gate", "reasons": reasons},
    )


@router.post("/datasets/{dataset_id}/trained-ready", response_model=Dataset)
def mark_dataset_trained_ready(
    dataset_id: str,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> Dataset:
    """Recompute QC and set ``trained_ready`` only if the gate passes (else 409).

    The (now compute-bounded, see qc.MAX_* caps) QC report is computed from a
    read-only snapshot *before* taking the exclusive write lock, so the heavy
    matching never runs while the lock is held. Inside the mutator we re-verify
    the gate against the locked state (cheap, bounded) so a dataset that changed
    between the snapshot read and acquiring the lock cannot flip the flag on a
    now-stale pass. A failed gate raises before any mutation, so the repository
    skips the write — no trained_ready flip, no audit event on failure.
    """
    # 1. Expensive path: compute + gate-check on a snapshot, outside the lock.
    _assert_qc_passes(_compute_qc(repo.read(), dataset_id))

    def _mutate(state: dict[str, Any]) -> Dataset:
        # 2. Re-verify against the locked state (guards against a concurrent
        # change since the snapshot) and only then flip + audit.
        report = _compute_qc(state, dataset_id)
        _assert_qc_passes(report)
        dataset = _find(state, "datasets", report["dataset_id"])
        dataset["trained_ready"] = True
        _append_audit(
            state,
            action="dataset.trained_ready",
            resource=report["dataset_id"],
            detail=f"episodes={report['episode_count']}",
            actor=actor,
        )
        return Dataset.model_validate(dataset)

    return repo.mutate(_mutate)


def _gate_failure_reasons(report: dict[str, Any], failing: list[dict[str, Any]]) -> list[str]:
    if report["episode_count"] == 0:
        return ["dataset has no episodes to evaluate"]
    iou_t = report["iou_threshold"]
    cov_t = report["coverage_threshold"]
    reasons: list[str] = []
    for row in failing:
        episode = row["episode_id"]
        if row["task_count"] == 0:
            reasons.append(f"episode {episode} has no annotation tasks")
            continue
        if row["coverage"] < cov_t:
            reasons.append(
                f"episode {episode} coverage {row['coverage']:.3f} < {cov_t}"
            )
        if row["agreement"] is not None and row["agreement"] < iou_t:
            reasons.append(
                f"episode {episode} agreement {row['agreement']:.3f} < {iou_t}"
            )
    return reasons


@router.get("/episodes", response_model=list[Episode])
def list_episodes(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "episodes", Episode)


@router.post("/episodes", response_model=Episode)
def create_episode(
    req: EpisodeCreate,
    actor: dict[str, str] = Depends(data_actor),
    repo: JsonRepository = Depends(_repo),
) -> Episode:
    def _mutate(state: dict[str, Any]) -> Episode:
        dataset = _resolve_reference(state, "datasets", req.dataset_id, ("id", "name"))
        # Scope the episode_id uniqueness check to the TARGET dataset: two datasets
        # may each legitimately hold 'episode_000000'. Matching against the resolved
        # canonical dataset_id (not globally) lets a second dataset reuse an
        # episode_id while still rejecting a true in-dataset duplicate.
        if any(
            episode.get("dataset_id") == dataset["id"]
            and _matches(episode, req.episode_id, ("episode_id",))
            for episode in state["episodes"]
        ):
            raise HTTPException(status_code=409, detail=f"episode already exists: {req.episode_id}")
        payload = req.model_dump(mode="json")
        # Persist the RESOLVED canonical dataset_id (like create_simulation_job /
        # create_deployment do for model_id) so a later import — which dedups
        # episodes by ep['dataset_id'] == dataset['id'] — sees this episode and
        # cannot materialize a duplicate episode_id / desync episode_count.
        payload["dataset_id"] = dataset["id"]
        episode = Episode(id=new_id("ep"), created_at=now_iso(), **payload)
        state["episodes"].append(episode.model_dump(mode="json"))
        dataset["episode_count"] = int(dataset.get("episode_count", 0)) + 1
        _append_audit(state, action="episode.create", resource=episode.id, detail=episode.episode_id, actor=actor)
        return episode

    return repo.mutate(_mutate)


@router.get("/imports", response_model=list[ImportJob])
def list_imports(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "imports", ImportJob)


def _ensure_dataset(state: dict[str, Any], name: str, ingest: IngestResult) -> dict[str, Any]:
    """Return the dataset row for this import, creating it from ingest metadata
    only if no matching row exists. Dedups on BOTH name and storage_uri so the
    import path cannot create a duplicate row that POST /datasets would have
    rejected on its storage_uri uniqueness check. Name match is checked first so
    a pre-existing dataset with the same name (but a different storage_uri) is
    still reused, matching the established import-into-existing behavior."""
    for existing in state["datasets"]:
        if existing["name"] == name:
            return existing
    for existing in state["datasets"]:
        if existing.get("storage_uri") == ingest.dataset_path:
            return existing
    dataset = Dataset(
        id=new_id("ds"),
        name=name,
        # LeRobot info.json has no modality concept; default to the platform's
        # most common embodied modality. robot_type falls back when absent.
        modality="vision_language_action",
        robot_type=ingest.robot_type or "unknown",
        storage_uri=ingest.dataset_path,
        description=None,
        episode_count=0,
        created_at=now_iso(),
    )
    row = dataset.model_dump(mode="json")
    state["datasets"].append(row)
    return row


def _materialize_episodes(state: dict[str, Any], dataset: dict[str, Any], ingest: IngestResult) -> int:
    """Create an Episode per ingested row, deduped by episode_id within the
    dataset. Returns the number of episodes newly created."""
    existing_ids = {
        ep["episode_id"]
        for ep in state["episodes"]
        if ep.get("dataset_id") == dataset["id"]
    }
    created = 0
    for ingest_ep in ingest.episodes:
        if ingest_ep.episode_id in existing_ids:
            continue
        episode = Episode(
            id=new_id("ep"),
            dataset_id=dataset["id"],
            episode_id=ingest_ep.episode_id,
            robot_cell=None,
            frame_count=ingest_ep.frame_count,
            created_at=now_iso(),
        )
        state["episodes"].append(episode.model_dump(mode="json"))
        existing_ids.add(ingest_ep.episode_id)
        created += 1
    dataset["episode_count"] = int(dataset.get("episode_count", 0)) + created
    return created


@router.post("/imports", response_model=ImportJob)
def create_import(
    req: ImportJobCreate,
    actor: dict[str, str] = Depends(data_actor),
    repo: JsonRepository = Depends(_repo),
) -> ImportJob:
    """Create an import job and RUN the LeRobot ingest synchronously.

    The job is driven queued->running->succeeded on a clean parse (creating the
    Dataset if missing and materializing Episode records), or queued->failed
    with the error message on any parse/validation failure. Parsing happens
    *before* any dataset/episode mutation, so a failed import only ever leaves
    the failed job record behind — never a partial dataset. We return the
    persisted job (200) in both cases so failures stay queryable and audited.
    """
    def _mutate(state: dict[str, Any]) -> ImportJob:
        ts = now_iso()
        job = ImportJob(id=new_id("imp"), created_at=ts, updated_at=ts, **req.model_dump(mode="json"))
        job_row = job.model_dump(mode="json")
        state["imports"].append(job_row)
        _append_audit(state, action="import.create", resource=job.id, detail=req.source_uri, actor=actor)

        _transition_job(job_row, "running", "ingest started")
        # Only LeRobot has a real parser; any other advertised format would be
        # silently parsed as LeRobot. Fail the job with a clear message (and audit
        # it) instead of misparsing — mirroring the IngestError failure path so
        # the unsupported-format attempt stays queryable.
        if req.format not in SUPPORTED_IMPORT_FORMATS:
            detail = (
                f"unsupported import format {req.format!r}: only "
                f"{', '.join(sorted(SUPPORTED_IMPORT_FORMATS))} is supported"
            )
            _transition_job(job_row, "failed", detail)
            _append_audit(state, action="import.failed", resource=job.id, detail=detail, actor=actor)
            return ImportJob.model_validate(job_row)
        try:
            ingest = parse_lerobot_root(req.source_uri)
        except IngestError as exc:
            _transition_job(job_row, "failed", str(exc))
            _append_audit(state, action="import.failed", resource=job.id, detail=str(exc), actor=actor)
            return ImportJob.model_validate(job_row)

        dataset = _ensure_dataset(state, req.dataset_name, ingest)
        created = _materialize_episodes(state, dataset, ingest)
        # Name the dataset that ACTUALLY received the episodes. When ingest reuses
        # an existing dataset by storage_uri (or name), that row's name differs
        # from req.dataset_name, which was never created — so the message/audit
        # must reflect the reused dataset, not the requested-but-unused name.
        message = f"ingested {created} episodes into {dataset['name']}"
        _transition_job(job_row, "succeeded", message)
        _append_audit(state, action="import.succeeded", resource=job.id, detail=message, actor=actor)
        return ImportJob.model_validate(job_row)

    return repo.mutate(_mutate)


@router.patch("/imports/{job_id}/status", response_model=ImportJob)
def update_import_status(
    job_id: str,
    req: StatusUpdate,
    actor: dict[str, str] = Depends(data_actor),
    repo: JsonRepository = Depends(_repo),
) -> ImportJob:
    def _mutate(state: dict[str, Any]) -> ImportJob:
        job = _find(state, "imports", job_id)
        _transition_job(job, req.status, req.message)
        _append_audit(state, action="import.status", resource=job_id, detail=req.status, actor=actor)
        return ImportJob.model_validate(job)

    return repo.mutate(_mutate)


@router.get("/annotation-tasks", response_model=list[AnnotationTask])
def list_annotation_tasks(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "annotation_tasks", AnnotationTask)


@router.post("/annotation-tasks", response_model=AnnotationTask)
def save_annotation_task(
    req: AnnotationTaskCreate,
    actor: dict[str, str] = Depends(annotation_actor),
    repo: JsonRepository = Depends(_repo),
) -> AnnotationTask:
    def _mutate(state: dict[str, Any]) -> AnnotationTask:
        episode = _require_episode_in_dataset(state, req.dataset_id, req.episode_id)
        # A label must lie within the episode: end_frame is exclusive, so it may
        # equal frame_count but not exceed it. Reject out-of-bounds labels (422)
        # rather than silently accepting them and clamping in QC.
        frame_count = int(episode.get("frame_count", 0))
        for label in req.labels:
            if label.end_frame > frame_count:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        f"label end_frame {label.end_frame} exceeds episode "
                        f"{req.episode_id} frame_count {frame_count}"
                    ),
                )
        task = AnnotationTask(
            id=new_id("ann"),
            label_count=len(req.labels),
            updated_at=now_iso(),
            **req.model_dump(mode="json"),
        )
        state["annotation_tasks"].append(task.model_dump(mode="json"))
        _append_audit(state, action="annotation.save", resource=task.id, detail=req.episode_id, actor=actor)
        return task

    return repo.mutate(_mutate)


@router.get("/training-jobs", response_model=list[TrainingJob])
def list_training_jobs(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "training_jobs", TrainingJob)


@router.post("/training-jobs", response_model=TrainingJob)
def create_training_job(
    req: TrainingJobCreate,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> TrainingJob:
    def _mutate(state: dict[str, Any]) -> TrainingJob:
        _require_reference(state, "datasets", req.dataset_id, ("id", "name"))
        ts = now_iso()
        job = TrainingJob(id=new_id("train"), created_at=ts, updated_at=ts, **req.model_dump(mode="json"))
        state["training_jobs"].append(job.model_dump(mode="json"))
        _append_audit(state, action="training.create", resource=job.id, detail=req.name, actor=actor)
        return job

    return repo.mutate(_mutate)


@router.patch("/training-jobs/{job_id}/status", response_model=TrainingJob)
def update_training_status(
    job_id: str,
    req: StatusUpdate,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> TrainingJob:
    def _mutate(state: dict[str, Any]) -> TrainingJob:
        job = _find(state, "training_jobs", job_id)
        _transition_job(job, req.status, req.message)
        _append_audit(state, action="training.status", resource=job_id, detail=req.status, actor=actor)
        return TrainingJob.model_validate(job)

    return repo.mutate(_mutate)


@router.get("/models", response_model=list[ModelVersion])
def list_models(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "models", ModelVersion)


@router.post("/models", response_model=ModelVersion)
def create_model(
    req: ModelVersionCreate,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> ModelVersion:
    def _mutate(state: dict[str, Any]) -> ModelVersion:
        model = ModelVersion(id=new_id("model"), created_at=now_iso(), **req.model_dump(mode="json"))
        state["models"].append(model.model_dump(mode="json"))
        _append_audit(
            state,
            action="model.create",
            resource=model.id,
            detail=f"{model.name}:{model.version}",
            actor=actor,
        )
        return model

    return repo.mutate(_mutate)


@router.post("/models/{model_id}/activate", response_model=ModelVersion)
def activate_model(
    model_id: str,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> ModelVersion:
    def _mutate(state: dict[str, Any]) -> ModelVersion:
        selected = _find(state, "models", model_id)
        for model in state["models"]:
            model["active"] = model["id"] == model_id
        _append_audit(state, action="model.activate", resource=model_id, detail=selected["version"], actor=actor)
        return ModelVersion.model_validate(selected)

    return repo.mutate(_mutate)


@router.get("/simulation-jobs", response_model=list[SimulationJob])
def list_simulation_jobs(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "simulation_jobs", SimulationJob)


@router.post("/simulation-jobs", response_model=SimulationJob)
def create_simulation_job(
    req: SimulationJobCreate,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> SimulationJob:
    def _mutate(state: dict[str, Any]) -> SimulationJob:
        model = _resolve_model_reference(state, req.model_id)
        ts = now_iso()
        payload = req.model_dump(mode="json")
        payload["model_id"] = model["id"]  # persist the resolved canonical id, not the raw alias
        job = SimulationJob(id=new_id("sim"), created_at=ts, updated_at=ts, **payload)
        state["simulation_jobs"].append(job.model_dump(mode="json"))
        _append_audit(state, action="simulation.create", resource=job.id, detail=req.scenario, actor=actor)
        return job

    return repo.mutate(_mutate)


@router.patch("/simulation-jobs/{job_id}/status", response_model=SimulationJob)
def update_simulation_status(
    job_id: str,
    req: StatusUpdate,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> SimulationJob:
    def _mutate(state: dict[str, Any]) -> SimulationJob:
        job = _find(state, "simulation_jobs", job_id)
        _transition_job(job, req.status, req.message)
        _append_audit(state, action="simulation.status", resource=job_id, detail=req.status, actor=actor)
        return SimulationJob.model_validate(job)

    return repo.mutate(_mutate)


@router.get("/deployments", response_model=list[Deployment])
def list_deployments(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "deployments", Deployment)


@router.post("/deployments", response_model=Deployment)
def create_deployment(
    req: DeploymentCreate,
    actor: dict[str, str] = Depends(deployment_actor),
    repo: JsonRepository = Depends(_repo),
) -> Deployment:
    def _mutate(state: dict[str, Any]) -> Deployment:
        model = _resolve_model_reference(state, req.model_id)
        ts = now_iso()
        payload = req.model_dump(mode="json")
        payload["model_id"] = model["id"]  # persist the resolved canonical id, not the raw alias
        deployment = Deployment(id=new_id("dep"), created_at=ts, updated_at=ts, **payload)
        state["deployments"].append(deployment.model_dump(mode="json"))
        _append_audit(
            state,
            action="deployment.create",
            resource=deployment.id,
            detail=req.target,
            actor=actor,
        )
        return deployment

    return repo.mutate(_mutate)


@router.patch("/deployments/{deployment_id}/status", response_model=Deployment)
def update_deployment_status(
    deployment_id: str,
    req: StatusUpdate,
    actor: dict[str, str] = Depends(deployment_actor),
    repo: JsonRepository = Depends(_repo),
) -> Deployment:
    def _mutate(state: dict[str, Any]) -> Deployment:
        deployment = _find(state, "deployments", deployment_id)
        _transition_job(deployment, req.status, req.message)
        _append_audit(state, action="deployment.status", resource=deployment_id, detail=req.status, actor=actor)
        return Deployment.model_validate(deployment)

    return repo.mutate(_mutate)


@router.get("/learning-queue", response_model=list[LearningQueueItem])
def list_learning_queue(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "learning_queue", LearningQueueItem)


@router.post("/learning-queue", response_model=LearningQueueItem)
def enqueue_learning_item(
    req: LearningQueueItemCreate,
    actor: dict[str, str] = Depends(annotation_actor),
    repo: JsonRepository = Depends(_repo),
) -> LearningQueueItem:
    def _mutate(state: dict[str, Any]) -> LearningQueueItem:
        # Episode identity is dataset-scoped: two datasets may each legitimately
        # hold 'episode_000000'. Resolve the episode WITHIN the named dataset (same
        # helper the annotation save uses) so an enqueue binds to the correct
        # dataset's episode — never a GLOBAL first-match. An episode_id that exists
        # only in another dataset is still 'not part of' the named dataset (422).
        episode = _require_episode_in_dataset(state, req.dataset_id, req.episode_id)
        # Persist the RESOLVED canonical dataset_id and episode_id (like
        # create_episode / create_simulation_job / create_deployment do for their
        # references) so the stored item is never a dangling alias, and dedup
        # compares like-for-like. req.episode_id may be the episode's row id (an
        # alias) rather than its canonical episode_id; resolving it here means an
        # alias to an already-active episode 409s instead of creating a second
        # active item for the same physical episode.
        canonical_dataset_id = episode["dataset_id"]
        canonical_episode_id = episode["episode_id"]
        # Server-side dedup mirroring the SPA's requireNewLearningIdentity
        # contract: reject a duplicate ACTIVE item for the same
        # (dataset_id, episode_id, reason, priority). Keying on the dataset_id too
        # means the same episode_id in DIFFERENT datasets is not falsely collapsed.
        # Active == status in {queued, running, open}; a non-active duplicate is allowed.
        for existing in state["learning_queue"]:
            if (
                existing.get("dataset_id") == canonical_dataset_id
                and existing.get("episode_id") == canonical_episode_id
                and existing.get("reason") == req.reason
                and existing.get("priority") == req.priority
                and existing.get("status", "queued") in {"queued", "running", "open"}
            ):
                raise HTTPException(
                    status_code=409,
                    detail=f"active learning item already exists for episode: {canonical_episode_id}",
                )
        ts = now_iso()
        payload = req.model_dump(mode="json")
        payload["dataset_id"] = canonical_dataset_id
        payload["episode_id"] = canonical_episode_id
        item = LearningQueueItem(id=new_id("learn"), created_at=ts, updated_at=ts, **payload)
        state["learning_queue"].append(item.model_dump(mode="json"))
        _append_audit(state, action="learning.enqueue", resource=item.id, detail=req.reason, actor=actor)
        return item

    return repo.mutate(_mutate)


@router.patch("/learning-queue/{item_id}/status", response_model=LearningQueueItem)
def update_learning_item_status(
    item_id: str,
    req: StatusUpdate,
    actor: dict[str, str] = Depends(ml_actor),
    repo: JsonRepository = Depends(_repo),
) -> LearningQueueItem:
    def _mutate(state: dict[str, Any]) -> LearningQueueItem:
        item = _find(state, "learning_queue", item_id)
        _transition_job(item, req.status, req.message)
        _append_audit(state, action="learning.status", resource=item_id, detail=req.status, actor=actor)
        return LearningQueueItem.model_validate(item)

    return repo.mutate(_mutate)


@router.get("/monitoring/overview", response_model=MonitoringOverview)
def monitoring_overview(repo: JsonRepository = Depends(_repo)) -> MonitoringOverview:
    state = repo.read()
    jobs = (
        state["imports"]
        + state["training_jobs"]
        + state["simulation_jobs"]
        + state["deployments"]
        + state["learning_queue"]
    )
    active_model = next((model["id"] for model in state["models"] if model.get("active")), None)
    sim_jobs = state["simulation_jobs"]
    sim_success = [job for job in sim_jobs if job.get("status") == "succeeded"]
    return MonitoringOverview(
        dataset_count=len(state["datasets"]),
        episode_count=len(state["episodes"]),
        queued_jobs=sum(1 for job in jobs if job.get("status") == "queued"),
        running_jobs=sum(1 for job in jobs if job.get("status") == "running"),
        active_model_id=active_model,
        active_deployments=sum(1 for dep in state["deployments"] if dep.get("status") in {"queued", "running"}),
        open_learning_items=sum(1 for item in state["learning_queue"] if item.get("status") in {"queued", "running"}),
        recent_audit_events=len(state["audit_events"][-20:]),
        sim_success_rate=(len(sim_success) / len(sim_jobs)) if sim_jobs else 0.0,
    )


@router.get("/audit-events", response_model=list[AuditEvent])
def list_audit_events(repo: JsonRepository = Depends(_repo)) -> list[BaseModel]:
    return _valid_rows(repo, "audit_events", AuditEvent)


@router.post("/audit-events", response_model=AuditEvent)
def create_audit_event(
    req: AuditEventCreate,
    actor: dict[str, str] = Depends(require_write_actor),
    repo: JsonRepository = Depends(_repo),
) -> AuditEvent:
    def _mutate(state: dict[str, Any]) -> AuditEvent:
        return _append_audit(
            state,
            action=req.action,
            resource=req.resource,
            detail=req.detail,
            actor=actor,
        )

    return repo.mutate(_mutate)


def _coerce_system_settings(stored: Any) -> SystemSettings:
    """Repair-on-read: coerce a persisted settings blob to a valid SystemSettings.

    A schema-violating settings blob (out-of-band corruption) would otherwise
    500 every read AND every PATCH (PATCH validates the stored blob before it can
    self-heal), leaving it unrepairable via the API. Falling back to
    SystemSettings() defaults keeps reads/writes a clean 200; the malformed blob
    is left on disk and is overwritten by the next successful PATCH."""
    try:
        return SystemSettings.model_validate(stored)
    except ValidationError:
        return SystemSettings()


@router.get("/system/settings", response_model=SystemSettings)
def get_system_settings(repo: JsonRepository = Depends(_repo)) -> SystemSettings:
    return _coerce_system_settings(repo.read()["system_settings"])


@router.patch("/system/settings", response_model=SystemSettings)
def update_system_settings(
    req: SystemSettingsPatch,
    actor: dict[str, str] = Depends(system_actor),
    repo: JsonRepository = Depends(_repo),
) -> SystemSettings:
    """PARTIAL MERGE: read current settings, apply only the provided fields, and
    validate the merged result. Omitted fields keep their current persisted
    value (HTTP PATCH semantics) rather than reverting to schema defaults. The
    SystemSettingsPatch model already enforced each field's constraints at the
    boundary, and the stored settings are coerced to valid defaults before the
    merge (repair-on-read), so constructing the merged SystemSettings cannot
    raise — keeping the response a clean 200."""
    provided = req.model_dump(mode="json", exclude_unset=True)

    def _mutate(state: dict[str, Any]) -> SystemSettings:
        # Coerce the stored settings to valid defaults before merging so a
        # schema-invalid persisted blob self-heals on PATCH (rather than 500ing
        # before the merge). The patch's own input was already constraint-checked
        # at the request boundary, so out-of-range patch values still 422.
        current = _coerce_system_settings(state["system_settings"]).model_dump(mode="json")
        current.update(provided)
        merged = SystemSettings.model_validate(current)
        state["system_settings"] = merged.model_dump(mode="json")
        _append_audit(
            state,
            action="system.settings",
            resource="settings",
            detail="settings updated",
            actor=actor,
        )
        return merged

    return repo.mutate(_mutate)


def _scrub_non_finite(value: Any) -> Any:
    """Recursively replace non-finite floats (NaN/Inf) with None.

    A bounded float field that rejects NaN still echoes the offending ``input``
    into the validation-error context; that nested NaN would crash
    ``JSONResponse.render`` (json.dumps(..., allow_nan=False)) -> 500. Scrubbing
    keeps the 422 error body spec-compliant JSON.
    """
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: _scrub_non_finite(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_scrub_non_finite(item) for item in value]
    return value


async def _validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    detail = _scrub_non_finite(jsonable_encoder(exc.errors()))
    return JSONResponse(status_code=422, content={"detail": detail})


def register_validation_handlers(app: FastAPI) -> None:
    """Register the NaN-safe RequestValidationError handler.

    Exception handlers are app-level (not router-level), so this must be called
    on the FastAPI app — both in production (api/main.py) and in tests.
    """
    app.add_exception_handler(RequestValidationError, _validation_exception_handler)
