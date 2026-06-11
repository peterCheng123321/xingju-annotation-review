"""Strict Pydantic schemas for the embodied-only platform API."""
from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic import model_validator


JobStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
AnnotationStatus = Literal["open", "review", "accepted", "rework"]
DeploymentStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
LearningPriority = Literal["low", "normal", "high", "urgent"]


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid4().hex[:12]}"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# C0/C1 control characters are never legitimate in these string fields; remove
# them so NUL / ANSI-escape payloads cannot persist verbatim. Tab (\x09),
# newline (\x0a), and carriage return (\x0d) are deliberately excluded so normal
# whitespace survives (and is then handled by the trailing .strip()).
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x80-\x9f]")


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    @field_validator("*", mode="before")
    @classmethod
    def _strip_strings(cls, value):
        if isinstance(value, str):
            return _CONTROL_CHARS.sub("", value).strip()
        return value


class DatasetCreate(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    modality: Literal["vision", "language", "action", "vision_language_action", "multimodal"]
    robot_type: str = Field(min_length=1, max_length=80)
    storage_uri: str = Field(min_length=1, max_length=500)
    description: str | None = Field(default=None, max_length=500)

    # NFC-normalize the dedup keys (name + storage_uri) after stripping so that
    # canonically-equivalent spellings (NFC vs NFD "café") collapse to one byte
    # form. Dataset inherits this, so persisted values are canonical too, and the
    # exact-byte dedup in routes.create_dataset rejects the duplicate (-> 409).
    @field_validator("name", "storage_uri", mode="after")
    @classmethod
    def _normalize_nfc(cls, value: str) -> str:
        return unicodedata.normalize("NFC", value)


class Dataset(DatasetCreate):
    id: str
    episode_count: int = Field(ge=0)
    created_at: str
    # Defaulted so datasets persisted before the QC gate existed still validate.
    trained_ready: bool = False


class EpisodeCreate(StrictModel):
    dataset_id: str = Field(min_length=1)
    episode_id: str = Field(min_length=1, max_length=120)
    robot_cell: str | None = Field(default=None, max_length=120)
    frame_count: int = Field(default=0, ge=0)


class Episode(EpisodeCreate):
    id: str
    created_at: str


class ImportJobCreate(StrictModel):
    source_uri: str = Field(min_length=1, max_length=500)
    dataset_name: str = Field(min_length=1, max_length=120)
    format: Literal["lerobot", "rosbag", "rlds", "jsonl", "parquet"]


class ImportJob(ImportJobCreate):
    id: str
    status: JobStatus = "queued"
    message: str | None = None
    created_at: str
    updated_at: str


class StatusUpdate(StrictModel):
    status: JobStatus
    message: str | None = Field(default=None, max_length=500)


class AnnotationLabel(StrictModel):
    start_frame: int = Field(ge=0)
    end_frame: int = Field(ge=0)
    skill_id: str = Field(min_length=1, max_length=80)
    confidence: float | None = Field(default=None, ge=0, le=1, allow_inf_nan=False)

    @model_validator(mode="after")
    def _check_frame_order(self) -> "AnnotationLabel":
        if self.start_frame >= self.end_frame:
            raise ValueError("start_frame must be less than end_frame")
        return self


class AnnotationTaskCreate(StrictModel):
    dataset_id: str = Field(min_length=1)
    episode_id: str = Field(min_length=1)
    task_type: Literal["trajectory_segment", "success_check", "language_grounding", "safety_event"]
    assignee: str = Field(min_length=1, max_length=120)
    labels: list[AnnotationLabel] = Field(default_factory=list, max_length=2000)
    status: AnnotationStatus = "open"


class AnnotationTask(AnnotationTaskCreate):
    id: str
    label_count: int = Field(ge=0)
    updated_at: str


class TrainingJobCreate(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    dataset_id: str = Field(min_length=1)
    base_model: str = Field(min_length=1, max_length=120)
    optimizer: Literal["full", "lora", "qlora", "distillation"]


class TrainingJob(TrainingJobCreate):
    id: str
    status: JobStatus = "queued"
    message: str | None = None
    created_at: str
    updated_at: str


class ModelVersionCreate(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    version: str = Field(min_length=1, max_length=80)
    artifact_uri: str = Field(min_length=1, max_length=500)
    # allow_inf_nan=False on the value type rejects NaN/Infinity (-> 422) so no
    # metric is silently coerced to null or persisted as non-spec JSON.
    metrics: dict[str, Annotated[float, Field(allow_inf_nan=False)]] = Field(default_factory=dict)

    @field_validator("metrics")
    @classmethod
    def _cap_metric_keys(cls, value: dict[str, float]) -> dict[str, float]:
        # Bound key count so one write cannot balloon the shared state.json.
        if len(value) > 100:
            raise ValueError("metrics may not exceed 100 keys")
        # Bound key length too: the count cap alone leaves keys unbounded, so a
        # single write could persist ~100 MB of key bytes. With float values
        # (already length-bounded) this caps the metrics payload to a few KB.
        for key in value:
            if len(key) > 128:
                raise ValueError("metric key may not exceed 128 characters")
        return value


class ModelVersion(ModelVersionCreate):
    id: str
    active: bool = False
    created_at: str


class SimulationJobCreate(StrictModel):
    scenario: str = Field(min_length=1, max_length=120)
    model_id: str = Field(min_length=1)
    simulator: Literal["isaac", "mujoco", "gazebo", "maniskill"]
    sim2real_metric: str | None = Field(default=None, max_length=120)


class SimulationJob(SimulationJobCreate):
    id: str
    status: JobStatus = "queued"
    message: str | None = None
    created_at: str
    updated_at: str


class DeploymentCreate(StrictModel):
    model_id: str = Field(min_length=1)
    target: str = Field(min_length=1, max_length=120)
    environment: str = Field(min_length=1, max_length=120)


class Deployment(DeploymentCreate):
    id: str
    status: DeploymentStatus = "queued"
    message: str | None = None
    created_at: str
    updated_at: str


class LearningQueueItemCreate(StrictModel):
    dataset_id: str = Field(min_length=1, max_length=120)
    episode_id: str = Field(min_length=1)
    reason: str = Field(min_length=1, max_length=240)
    priority: LearningPriority = "normal"


class LearningQueueItem(LearningQueueItemCreate):
    id: str
    status: JobStatus = "queued"
    message: str | None = None
    created_at: str
    updated_at: str


class AuditEventCreate(StrictModel):
    action: str = Field(min_length=1, max_length=120)
    resource: str = Field(min_length=1, max_length=120)
    detail: str | None = Field(default=None, max_length=500)


class AuditEvent(AuditEventCreate):
    id: str
    actor: str
    role: str
    created_at: str


class SystemSettings(StrictModel):
    retention_days: int = Field(default=30, ge=1, le=3650)
    offline_mode: bool = True
    active_robot_fleet: str = Field(default="warehouse-fleet-a", min_length=1, max_length=120)
    approval_required_for_edge: bool = True


class SystemSettingsPatch(StrictModel):
    """Partial update for PATCH /system/settings: every field optional, so only
    provided fields are merged onto the current settings. Each field keeps the
    same constraints as SystemSettings so a bad value is a clean 422 at the
    request boundary (not a 500 from constructing the merged result later).

    The field types are ``... | None`` only so an OMITTED field defaults to None
    and is dropped by ``exclude_unset`` before the merge. An EXPLICIT null on any
    field is rejected at the boundary (422) — these settings are not nullable, so
    merging a None into the required SystemSettings would otherwise raise a
    ValidationError inside the mutator and surface as a 500."""

    retention_days: Annotated[int, Field(ge=1, le=3650)] | None = None
    offline_mode: bool | None = None
    active_robot_fleet: Annotated[str, Field(min_length=1, max_length=120)] | None = None
    approval_required_for_edge: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def _reject_explicit_null(cls, data):
        if isinstance(data, dict):
            nulled = [key for key, value in data.items() if value is None]
            if nulled:
                raise ValueError(
                    f"system settings field(s) may not be null: {', '.join(sorted(nulled))}"
                )
        return data


class SessionRequest(StrictModel):
    actor: str = Field(min_length=1, max_length=120)
    # role is a plain str so an unknown role is rejected by the endpoint with a
    # 403 (write-role check) rather than a 422 schema-validation error.
    role: str = Field(min_length=1, max_length=120)
    passcode: str = Field(min_length=1, max_length=200)


class SessionResponse(StrictModel):
    actor: str
    role: str
    signature: str
    issued_at: str


class QCThresholds(StrictModel):
    # allow_inf_nan=False so a NaN/Inf override is a clean 422, never a silent
    # comparison that always (or never) passes the gate.
    iou_threshold: float = Field(default=0.7, ge=0, le=1, allow_inf_nan=False)
    coverage_threshold: float = Field(default=0.9, ge=0, le=1, allow_inf_nan=False)


class QCEpisodeRow(StrictModel):
    episode_id: str
    frame_count: int = Field(ge=0)
    task_count: int = Field(ge=0)
    coverage: float = Field(ge=0, le=1, allow_inf_nan=False)
    # None when fewer than two annotation tasks exist for the episode.
    agreement: float | None = Field(default=None, ge=0, le=1, allow_inf_nan=False)
    passed: bool


class QCReport(StrictModel):
    dataset_id: str
    passed: bool
    episode_count: int = Field(ge=0)
    iou_threshold: float = Field(ge=0, le=1, allow_inf_nan=False)
    coverage_threshold: float = Field(ge=0, le=1, allow_inf_nan=False)
    episodes: list[QCEpisodeRow] = Field(default_factory=list)


class MonitoringOverview(StrictModel):
    dataset_count: int
    episode_count: int
    queued_jobs: int
    running_jobs: int
    active_model_id: str | None
    active_deployments: int
    open_learning_items: int
    recent_audit_events: int
    sim_success_rate: float
