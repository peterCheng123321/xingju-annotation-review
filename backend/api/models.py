"""
Pydantic v2 models for the Xingju medical-image annotation platform.

Mirror of backend/db/schema.sql. Every DB enum has a Python Enum; every JSONB
payload has a typed sub-model with a discriminator where the column is a
sum type (label_events.payload, telemetry_events.payload, labels.geometry,
labels.attributes).

Medical-imaging notes are inline; the platform supports general 2D images too
but the DICOM-shaped fields are first-class because radiologists are the
primary user.
"""
from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Annotated, Any, Literal, Union
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)


# =============================================================================
# Base config
# =============================================================================

class Base(BaseModel):
    """All API models extend this. Strict by default."""
    model_config = ConfigDict(
        extra="forbid",                 # reject unknown fields — schema evolution is explicit
        str_strip_whitespace=True,
        validate_assignment=True,
        frozen=False,
        populate_by_name=True,
    )


Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]*$", max_length=64)]
NonEmptyStr = Annotated[str, StringConstraints(min_length=1, max_length=1024)]
HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Probability = Annotated[float, Field(ge=0.0, le=1.0)]


# =============================================================================
# Enums (must mirror SQL enums exactly)
# =============================================================================

class AnnotatorRole(str, Enum):
    annotator = "annotator"
    reviewer = "reviewer"
    admin = "admin"


class TaskStatus(str, Enum):
    open = "open"
    in_progress = "in_progress"
    submitted = "submitted"
    adjudicating = "adjudicating"
    completed = "completed"
    skipped = "skipped"
    abandoned = "abandoned"


class LabelShape(str, Enum):
    bbox = "bbox"
    polygon = "polygon"
    mask = "mask"
    keypoint = "keypoint"


class LabelOrigin(str, Enum):
    human = "human"
    human_edited = "human_edited"
    model_accepted = "model_accepted"
    adjudicator = "adjudicator"


class GoldSource(str, Enum):
    curated = "curated"
    promoted = "promoted"
    consensus = "consensus"


class AdjudicationVerdict(str, Enum):
    picked_annotator = "picked_annotator"
    drew_own = "drew_own"
    escalated_to_spec = "escalated_to_spec"


class AiAssistMode(str, Enum):
    """How AI suggestions are disclosed. Sequential is the regulatory default."""
    none = "none"
    sequential_after_first_read = "sequential_after_first_read"
    concurrent = "concurrent"


class PixelPhiStatus(str, Enum):
    """Burned-in PHI scan status — tag-level de-id is not enough."""
    pending = "pending"
    clean = "clean"
    redacted = "redacted"
    failed = "failed"
    quarantined = "quarantined"


class ReaderParadigm(str, Enum):
    single = "single"
    double_with_arbitration = "double_with_arbitration"
    tiered_jr_sr_adj = "tiered_jr_sr_adj"
    panel_consensus = "panel_consensus"


class BlindingMode(str, Enum):
    unblinded = "unblinded"
    blinded_to_demographics = "blinded_to_demographics"
    fully_blinded = "fully_blinded"


class LabelEventType(str, Enum):
    object_created = "object.created"
    object_edited = "object.edited"
    object_deleted = "object.deleted"
    class_changed = "class.changed"
    attribute_changed = "attribute.changed"
    action_undo = "action.undo"
    action_redo = "action.redo"
    label_submitted = "label.submitted"
    label_unsubmitted = "label.unsubmitted"


class TelemetryEventType(str, Enum):
    session_started = "session.started"
    session_ended = "session.ended"
    task_opened = "task.opened"
    task_submitted = "task.submitted"
    task_abandoned = "task.abandoned"
    focus_changed = "focus.changed"
    viewport_changed = "viewport.changed"
    hover_observed = "hover.observed"
    hotkey_used = "hotkey.used"
    review_outcome = "review.outcome"
    gold_outcome = "gold.outcome"
    object_first_click = "object.first_click"
    unsure_raised = "unsure.raised"


# =============================================================================
# Medical-imaging types
# =============================================================================

class Modality(str, Enum):
    """DICOM modality codes (subset). Extend as needed."""
    CT = "CT"
    MR = "MR"           # MRI
    XR = "XR"           # plain radiograph
    US = "US"           # ultrasound
    MG = "MG"           # mammography
    PT = "PT"           # PET
    OT = "OT"           # other / generic
    WSI = "WSI"         # whole-slide pathology
    ENDO = "ENDO"       # endoscopy
    FUNDUS = "FUNDUS"   # retinal


class DicomMetadata(Base):
    """
    DICOM identifiers for a medical image. All optional because we also accept
    PNG/JPG (e.g., research datasets, derived images). When present they must
    be de-identified — no PHI ever crosses our API boundary.

    Patient identifiers are PSEUDONYMS only. The mapping to a real patient ID
    lives outside the platform.
    """
    modality: Modality
    study_instance_uid: NonEmptyStr | None = None
    series_instance_uid: NonEmptyStr | None = None
    sop_instance_uid: NonEmptyStr | None = None

    patient_pseudonym: NonEmptyStr | None = Field(
        default=None,
        description="Pseudonym, NEVER the real patient ID. Caller must de-identify.",
    )

    # Spatial calibration (mm per pixel). [row_spacing, col_spacing].
    pixel_spacing_mm: tuple[float, float] | None = None
    # For 3D: slice thickness in mm.
    slice_thickness_mm: float | None = Field(default=None, gt=0)

    # CT/MR display windowing (HU for CT; raw intensity for MR).
    window_center: float | None = None
    window_width: float | None = Field(default=None, gt=0)

    body_part: NonEmptyStr | None = None         # CHEST, ABDOMEN, BRAIN, ...
    laterality: Literal["L", "R", "B", "U"] | None = None  # left/right/both/unknown

    # Frame of Reference UID — defines a spatial coordinate system. Two series
    # sharing this UID can be registered and overlaid (e.g. seg from MR onto CT).
    # Critical for any cross-series segmentation work.
    frame_of_reference_uid: NonEmptyStr | None = None

    # If this is one slice of a larger series, link to the parent series.
    # Lets us upgrade to volume annotations later without re-uploading.
    parent_series_uid: NonEmptyStr | None = None
    slice_index_in_series: int | None = Field(default=None, ge=0)

    # Burned-in PHI signal from DICOM tag (0028,0301). When True, pixel scan
    # is mandatory before any task can be created from this media.
    burned_in_annotation: bool | None = None

    # Acquisition date with day-precision only (PHI minimization). YYYY-MM-DD.
    acquired_on: NonEmptyStr | None = None


# =============================================================================
# Geometry sub-models (discriminated by LabelShape)
# =============================================================================

class BBoxGeometry(Base):
    """Axis-aligned bbox. Pixel coordinates relative to media (0,0)=top-left."""
    shape: Literal["bbox"] = "bbox"
    x: float = Field(ge=0)
    y: float = Field(ge=0)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    # For 3D: which slice this bbox lives on. NULL for 2D media.
    slice_index: int | None = Field(default=None, ge=0)


class PolygonGeometry(Base):
    shape: Literal["polygon"] = "polygon"
    # List of (x, y) vertices. Must close implicitly (first != last).
    vertices: list[tuple[float, float]] = Field(min_length=3)
    slice_index: int | None = Field(default=None, ge=0)

    @field_validator("vertices")
    @classmethod
    def _no_explicit_close(cls, v: list[tuple[float, float]]) -> list[tuple[float, float]]:
        if len(v) >= 4 and v[0] == v[-1]:
            raise ValueError("polygon vertices must not repeat the first point at the end")
        return v


class MaskGeometry(Base):
    """
    Pixel mask in COCO RLE format. Encoded server-side or by SAM worker.
    width/height are stored so the decoder doesn't need the original media.
    """
    shape: Literal["mask"] = "mask"
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    rle_counts: str = Field(min_length=1, description="COCO RLE-encoded counts string")
    slice_index: int | None = Field(default=None, ge=0)


class KeypointGeometry(Base):
    shape: Literal["keypoint"] = "keypoint"
    x: float = Field(ge=0)
    y: float = Field(ge=0)
    visible: bool = True
    slice_index: int | None = Field(default=None, ge=0)


Geometry = Annotated[
    Union[BBoxGeometry, PolygonGeometry, MaskGeometry, KeypointGeometry],
    Field(discriminator="shape"),
]


# =============================================================================
# Label attributes — clinical examples (optional structure on top of free JSONB)
# =============================================================================

class LesionAttributes(Base):
    """
    Common clinical attributes for a lesion/nodule/mass annotation. Optional;
    callers may pass any dict in `label.attributes`, but this is the recommended
    shape — it makes downstream analytics queryable.
    """
    max_diameter_mm: float | None = Field(default=None, gt=0)
    # Likert suspicion scales differ by modality: BI-RADS (breast), Lung-RADS,
    # TI-RADS (thyroid), PI-RADS (prostate). Store the scale name + value.
    suspicion_scale: Literal["BI-RADS", "Lung-RADS", "TI-RADS", "PI-RADS", "custom"] | None = None
    suspicion_score: NonEmptyStr | None = None   # "4a", "3", etc. — scale-defined
    morphology: NonEmptyStr | None = None         # spiculated, lobulated, round, ...
    margin: Literal["well_defined", "ill_defined", "spiculated", "lobulated"] | None = None
    free_text: str | None = Field(default=None, max_length=2000)


# =============================================================================
# Project / Class / Annotator
# =============================================================================

class ProjectCreate(Base):
    """
    Project create payload. Policy fields are flat (1:1 with SQL) — the
    nested ProjectPolicy variant was removed because it forced a transformer
    between API and storage shapes without earning equivalent ergonomic
    value. Construct a project with sensible defaults; override per field.
    """
    slug: Slug
    display_name: NonEmptyStr
    description: str | None = None

    # Accuracy-infra policy (mirrors projects table 1:1).
    gold_injection_rate: Probability = 0.10
    overlap_rate: Probability = 0.15
    overlap_annotator_n: int = Field(default=3, ge=1, le=10)
    iou_threshold: Probability = 0.70
    reader_paradigm: ReaderParadigm = ReaderParadigm.single
    blinding_mode: BlindingMode = BlindingMode.unblinded
    priors_visible: bool = True
    ai_assist_default: AiAssistMode = AiAssistMode.sequential_after_first_read

    prelabel_model: str | None = None           # e.g. "medsam-2@2025-09-01"
    guideline_uri: str | None = None


class ProjectRead(ProjectCreate):
    id: UUID
    guideline_version: int
    guideline_updated_at: datetime | None
    # Soft-delete fields. Hard-delete is blocked by RESTRICT FKs on every child
    # table; routine deactivation flips is_active. See schema.sql footer.
    is_active: bool = True
    deactivated_at: datetime | None = None
    deactivated_by: UUID | None = None
    created_at: datetime
    created_by: UUID


class ClassCreate(Base):
    project_id: UUID
    slug: Slug
    display_name: NonEmptyStr
    description: str | None = Field(default=None, max_length=4000,
        description="The spec — prose of 'what counts as this class'")
    color_hex: HexColor = "#1a56db"
    parent_id: UUID | None = None
    examples: list[dict[str, str]] = Field(default_factory=list,
        description="[{uri, kind: positive|hard_negative}]")
    sort_order: int = 0


class ClassRead(ClassCreate):
    id: UUID
    is_active: bool
    created_at: datetime


class AnnotatorCreate(Base):
    email: NonEmptyStr
    display_name: NonEmptyStr
    role: AnnotatorRole = AnnotatorRole.annotator
    locale_default: str = "zh-CN"


class RubricCreate(Base):
    """A versioned clinical scoring system: BI-RADS, RECIST 1.1, Lung-RADS, etc."""
    project_id: UUID
    slug: Slug                                # "bi-rads", "recist", "brats-regions"
    version: NonEmptyStr                      # "5.1", "2025", "1.1"
    display_name: NonEmptyStr
    json_schema: dict[str, Any]               # JSON-Schema 2020-12 for label.attributes
    applicability: list[dict[str, str]] = Field(default_factory=list,
        description="[{modality, shape}] — limits which labels can use this rubric")
    is_default: bool = False


class RubricRead(RubricCreate):
    id: UUID
    is_active: bool
    created_at: datetime
    created_by: UUID


class AnnotatorRead(Base):
    id: UUID
    pseudonym_id: UUID                              # rotates on identity erasure
    email: NonEmptyStr                              # 'erased+<uuid>@redacted.invalid' after erasure
    display_name: NonEmptyStr                       # 'Erased Annotator' after erasure
    role: AnnotatorRole
    locale_default: str
    onboarding_passed: bool
    onboarding_passed_at: datetime | None
    is_active: bool
    created_at: datetime
    deactivated_at: datetime | None = None
    deactivated_by: UUID | None = None
    # Erasure audit (GDPR Art. 17 / PIPL Art. 47). Set by erase_annotator_identity().
    identity_erased_at: datetime | None = None
    identity_erased_by: UUID | None = None
    identity_erased_reason: str | None = None


# =============================================================================
# Media
# =============================================================================

class MediaCreate(Base):
    project_id: UUID
    storage_uri: NonEmptyStr = Field(
        description="s3://bucket/key — NEVER a signed URL with TTL.",
    )
    sha256: str = Field(min_length=64, max_length=64, pattern=r"^[0-9a-f]{64}$")
    width_px: int = Field(gt=0)
    height_px: int = Field(gt=0)
    depth_slices: int = Field(default=1, ge=1,
        description="Number of slices for 3D volumes (CT/MR). 1 = single 2D image.")
    mime_type: NonEmptyStr
    bytes: int = Field(gt=0)

    dicom: DicomMetadata | None = None
    source_metadata: dict[str, Any] = Field(default_factory=dict)

    # PHI gate (tag level). The uploader asserts the DICOM tags have been
    # scrubbed per PS3.15 Annex E. Server then runs a pixel-level scan async;
    # see pixel_phi_status on MediaRead.
    de_identified: bool

    @field_validator("storage_uri")
    @classmethod
    def _no_signed_urls(cls, v: str) -> str:
        if "x-expires" in v.lower() or "x-signature" in v.lower():
            raise ValueError("signed URLs with TTL are not allowed in storage_uri")
        return v

    @model_validator(mode="after")
    def _phi_gate(self) -> "MediaCreate":
        if not self.de_identified:
            raise ValueError("media must be de-identified before upload")
        return self


class MediaRead(MediaCreate):
    id: UUID
    uploaded_by: UUID
    uploaded_at: datetime
    # Async-computed status. Tasks cannot be created until pixel_phi_status in
    # {clean, redacted} AND tile_pyramid_ready=True.
    pixel_phi_status: PixelPhiStatus
    pixel_phi_scanned_at: datetime | None
    tile_pyramid_ready: bool
    tile_levels: int | None = None
    tile_size_px: int | None = None
    # Mirrored from dicom JSONB for query convenience.
    modality: str | None = None
    frame_of_reference_uid: str | None = None
    parent_series_uid: str | None = None


# =============================================================================
# Task
# =============================================================================

class TaskRead(Base):
    id: UUID
    project_id: UUID
    media_id: UUID
    status: TaskStatus
    priority: int
    assigned_to: UUID | None
    reserved_until: datetime | None
    is_gold: bool
    gold_pool_id: UUID | None
    gold_pool_version: int | None
    bumped_by_model: str | None
    bumped_at: datetime | None
    ai_assist_mode: AiAssistMode
    slice_indices: list[int] | None = None
    created_at: datetime
    completed_at: datetime | None


class TaskClaim(Base):
    """POST /v1/tasks/claim — annotator pulls next task."""
    project_id: UUID
    lease_seconds: int = Field(default=900, ge=60, le=7200)


# =============================================================================
# Label events — payload sub-models (one per LabelEventType)
# =============================================================================

class ObjectCreatedPayload(Base):
    event_type: Literal["object.created"] = "object.created"
    client_object_id: UUID
    class_id: UUID
    geometry: Geometry
    attributes: dict[str, Any] = Field(default_factory=dict)
    origin: LabelOrigin
    prelabel_model: str | None = None
    prelabel_confidence: Probability | None = None
    self_confidence: Probability | None = None
    # For unsupervised-precision metric (see PLATFORM_PLAN.md §7).
    first_click_xy: tuple[float, float] | None = None
    drawn_with: Literal["mouse", "hotkey", "sam_click", "sam_text", "tracker"] = "mouse"


class ObjectEditedPayload(Base):
    event_type: Literal["object.edited"] = "object.edited"
    client_object_id: UUID
    edit_type: Literal["vertex_move", "resize", "translate", "reshape", "mask_paint"]
    new_geometry: Geometry
    # Pixel delta of the largest moved vertex/corner. Useful UX metric.
    delta_px: float | None = Field(default=None, ge=0)


class ObjectDeletedPayload(Base):
    event_type: Literal["object.deleted"] = "object.deleted"
    client_object_id: UUID
    # Time from creation to deletion — short = "drew it then immediately undid".
    age_ms: int | None = Field(default=None, ge=0)


class ClassChangedPayload(Base):
    event_type: Literal["class.changed"] = "class.changed"
    client_object_id: UUID
    new_class_id: UUID


class AttributeChangedPayload(Base):
    event_type: Literal["attribute.changed"] = "attribute.changed"
    client_object_id: UUID
    attributes: dict[str, Any]


class ActionUndoPayload(Base):
    event_type: Literal["action.undo"] = "action.undo"
    target_event_id: UUID


class ActionRedoPayload(Base):
    event_type: Literal["action.redo"] = "action.redo"
    target_event_id: UUID


class LabelSubmittedPayload(Base):
    event_type: Literal["label.submitted"] = "label.submitted"
    duration_ms: int = Field(ge=0)
    active_ms: int = Field(ge=0)
    idle_ms: int = Field(ge=0)
    self_confidence: Probability | None = None


class LabelUnsubmittedPayload(Base):
    event_type: Literal["label.unsubmitted"] = "label.unsubmitted"
    reopened_by: UUID
    reason: NonEmptyStr


LabelEventPayload = Annotated[
    Union[
        ObjectCreatedPayload,
        ObjectEditedPayload,
        ObjectDeletedPayload,
        ClassChangedPayload,
        AttributeChangedPayload,
        ActionUndoPayload,
        ActionRedoPayload,
        LabelSubmittedPayload,
        LabelUnsubmittedPayload,
    ],
    Field(discriminator="event_type"),
]


class LabelEventIn(Base):
    """POST /v1/events/label — client emits one of these per mutation."""
    event_id: UUID                          # client-generated; idempotent
    task_id: UUID
    annotator_id: UUID
    payload: LabelEventPayload
    ts_client: datetime
    schema_version: int = 1


class LabelEventRead(LabelEventIn):
    ts_server: datetime
    event_type: LabelEventType


# =============================================================================
# Label projection
# =============================================================================

class LabelRead(Base):
    id: UUID
    task_id: UUID
    annotator_id: UUID
    class_id: UUID
    client_object_id: UUID
    shape: LabelShape
    geometry: Geometry
    attributes: dict[str, Any]
    origin: LabelOrigin
    prelabel_model: str | None
    prelabel_confidence: Probability | None
    self_confidence: Probability | None
    self_unsure: bool
    self_unsure_reason: str | None
    # CheXpert-style three-state presence (True/False/None=uncertain).
    presence: bool | None = None
    # Rubric conformance + protocol-version snapshot (replayable audit).
    rubric_id: UUID | None = None
    protocol_version: int
    guideline_version_at_write: int
    # Longitudinal lesion identity (RECIST / iRECIST).
    lesion_uid: UUID | None = None
    timepoint: str | None = None
    # AI-assist disclosure timing (regulatory automation-bias audit).
    ai_assist_disclosed_at_ms: int | None = None
    ai_assist_accepted_unchanged: bool | None = None
    superseded_by: UUID | None
    superseded_at: datetime | None
    adjudicated_by: UUID | None
    last_event_id: UUID
    created_at: datetime
    updated_at: datetime


# =============================================================================
# Proposed labels (model pre-annotations)
# =============================================================================

class ProposedObject(Base):
    shape: LabelShape
    geometry: Geometry
    class_slug: Slug                # string, not class_id — model may propose
                                    # a class not yet in the project taxonomy.
    confidence: Probability
    attributes: dict[str, Any] = Field(default_factory=dict)


class ProposedLabelCreate(Base):
    media_id: UUID
    model_version: NonEmptyStr      # e.g. "grounded-sam-2@2025-11-20"
    proposals: list[ProposedObject]
    inference_ms: int | None = Field(default=None, ge=0)


class ProposedLabelRead(ProposedLabelCreate):
    id: UUID
    n_proposals: int
    generated_at: datetime


# =============================================================================
# Gold pool + outcomes
# =============================================================================

class GoldLabel(Base):
    """One reference label inside a gold entry."""
    class_slug: Slug
    shape: LabelShape
    geometry: Geometry
    attributes: dict[str, Any] = Field(default_factory=dict)


class GoldPoolCreate(Base):
    id: UUID                        # stable across versions (caller-supplied to support promotion)
    version: int = Field(ge=1)
    project_id: UUID
    media_id: UUID
    correct_labels: list[GoldLabel]
    source: GoldSource
    notes: str | None = Field(default=None, max_length=2000)


class GoldPoolRead(GoldPoolCreate):
    created_by: UUID
    created_at: datetime
    is_active: bool


class GoldObjectOutcome(Base):
    """
    Per-object agreement metrics. Medical practice = Dice + HD95 + (ASSD or NSD),
    not IoU alone — IoU is boundary-blind and clinically misleading on small
    structures. NSD requires a per-class clinically defined tolerance.
    """
    gold_class_slug: Slug
    predicted_class_slug: Slug | None       # None if annotator missed the object entirely
    class_match: bool
    iou: Probability                         # always computed (cheap)
    dice: Probability | None = None          # segmentation only
    hd95_mm: float | None = Field(default=None, ge=0)   # 95th-percentile Hausdorff (mm)
    assd_mm: float | None = Field(default=None, ge=0)   # Average symmetric surface distance (mm)
    nsd: Probability | None = None                       # Normalised surface distance


class GoldOutcomeIn(Base):
    """Written by the quality scorer worker when an annotator submits a gold task."""
    task_id: UUID
    annotator_id: UUID
    gold_pool_id: UUID
    gold_pool_version: int = Field(ge=1)
    per_object: list[GoldObjectOutcome]
    # Aggregates. overall_dice + overall_hd95_mm NULL for bbox-only.
    overall_iou: Probability
    overall_dice: Probability | None = None
    overall_hd95_mm: float | None = Field(default=None, ge=0)
    class_match_rate: Probability
    # Quadratic-weighted Cohen's kappa for ordinal-rubric labels (BI-RADS etc.).
    # NULL when the rubric is not ordinal.
    cohen_kappa_quadratic: float | None = Field(default=None, ge=-1.0, le=1.0)
    accuracy_score: Probability
    annotator_disagreed: bool = False
    annotator_disagreed_note: str | None = None


class GoldOutcomeRead(GoldOutcomeIn):
    id: UUID
    submitted_at: datetime


# =============================================================================
# Adjudication
# =============================================================================

class AdjudicationOutcomeIn(Base):
    task_id: UUID
    reviewer_id: UUID
    disputed_label_ids: list[UUID]
    verdict: AdjudicationVerdict
    final_label_id: UUID | None = None
    promoted_to_gold: bool = False
    reviewer_notes: str | None = Field(default=None, max_length=4000)
    vlm_assist: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _final_label_required_unless_escalated(self) -> "AdjudicationOutcomeIn":
        if self.verdict == AdjudicationVerdict.escalated_to_spec:
            if self.final_label_id is not None:
                raise ValueError("final_label_id must be NULL when verdict is escalated_to_spec")
        else:
            if self.final_label_id is None:
                raise ValueError("final_label_id is required unless verdict is escalated_to_spec")
        return self


class AdjudicationOutcomeRead(AdjudicationOutcomeIn):
    id: UUID
    decided_at: datetime


# =============================================================================
# Telemetry events — payload sub-models (one per TelemetryEventType)
# =============================================================================

class SessionStartedPayload(Base):
    event_type: Literal["session.started"] = "session.started"
    device_class: Literal["desktop", "laptop", "tablet", "mobile"]
    input_device: Literal["mouse", "trackpad", "stylus", "touch"]
    screen_bucket: Literal["sub_1080", "1080_to_1440", "1440_to_4k", "4k_plus"]
    locale: NonEmptyStr
    rtt_ms: int | None = Field(default=None, ge=0)


class SessionEndedPayload(Base):
    event_type: Literal["session.ended"] = "session.ended"
    reason: Literal["submit", "idle", "logout", "crash"]


class TaskOpenedPayload(Base):
    event_type: Literal["task.opened"] = "task.opened"
    task_class: NonEmptyStr | None = None    # heuristic difficulty bucket, optional
    has_model_prelabel: bool
    prelabel_hash: str | None = None         # for change-detection across model versions


class TaskSubmittedPayload(Base):
    event_type: Literal["task.submitted"] = "task.submitted"
    duration_ms: int = Field(ge=0)
    active_ms: int = Field(ge=0)
    idle_ms: int = Field(ge=0)
    self_confidence: Probability | None = None


class TaskAbandonedPayload(Base):
    event_type: Literal["task.abandoned"] = "task.abandoned"
    duration_ms: int = Field(ge=0)
    last_state: Literal["nothing_drawn", "partial", "complete_unsubmitted"]


class FocusChangedPayload(Base):
    event_type: Literal["focus.changed"] = "focus.changed"
    state: Literal["lost", "gained"]


class ViewportChangedPayload(Base):
    event_type: Literal["viewport.changed"] = "viewport.changed"
    zoom: float = Field(gt=0)
    pan_x: float
    pan_y: float
    # [x, y, width, height] in image coordinates.
    viewport_rect: tuple[float, float, float, float]


class HoverObservedPayload(Base):
    event_type: Literal["hover.observed"] = "hover.observed"
    # Aggregated hover dwell — NOT raw mouse paths. Region is an object or
    # a label palette entry; do not log raw screen coordinates.
    target: Literal["object", "class_palette", "prelabel"]
    target_id: UUID | None = None
    duration_ms: int = Field(ge=0)


class HotkeyUsedPayload(Base):
    event_type: Literal["hotkey.used"] = "hotkey.used"
    key: NonEmptyStr                     # "1", "Enter", "Ctrl+Z"
    action: NonEmptyStr                  # "class_select", "submit", "undo"


class ReviewOutcomePayload(Base):
    event_type: Literal["review.outcome"] = "review.outcome"
    reviewer_id: UUID
    verdict: Literal["accept", "edit", "reject"]
    overturn: bool


class GoldOutcomePayload(Base):
    event_type: Literal["gold.outcome"] = "gold.outcome"
    gold_task_id: UUID
    iou: Probability
    class_match: bool
    accuracy_score: Probability


class ObjectFirstClickPayload(Base):
    """
    Captured for the click-precision proxy. Compares first click XY against
    final corner XY of the resulting object — a strong unsupervised accuracy
    signal that doesn't need gold tasks.
    """
    event_type: Literal["object.first_click"] = "object.first_click"
    client_object_id: UUID
    first_click_xy: tuple[float, float]


class UnsureRaisedPayload(Base):
    event_type: Literal["unsure.raised"] = "unsure.raised"
    reason: Literal[
        "ambiguous_class", "blurry_image", "edge_case",
        "taxonomy_gap", "needs_SME", "other"
    ]
    free_text: str | None = Field(default=None, max_length=1000)


TelemetryEventPayload = Annotated[
    Union[
        SessionStartedPayload,
        SessionEndedPayload,
        TaskOpenedPayload,
        TaskSubmittedPayload,
        TaskAbandonedPayload,
        FocusChangedPayload,
        ViewportChangedPayload,
        HoverObservedPayload,
        HotkeyUsedPayload,
        ReviewOutcomePayload,
        GoldOutcomePayload,
        ObjectFirstClickPayload,
        UnsureRaisedPayload,
    ],
    Field(discriminator="event_type"),
]


class TelemetryEventIn(Base):
    """POST /v1/events/telemetry — high-volume canvas/UX event stream."""
    event_id: UUID                       # client-generated; idempotent
    session_id: UUID
    annotator_id: UUID
    project_id: UUID | None = None
    task_id: UUID | None = None
    payload: TelemetryEventPayload
    ts_client: datetime
    schema_version: int = 1


class TelemetryEventRead(TelemetryEventIn):
    ts_server: datetime
    event_type: TelemetryEventType


# =============================================================================
# Batch ingestion envelope
# =============================================================================
# Canvas batches events on flush (e.g. every 250ms or on submit). Single
# request, many events, all-or-nothing per the application's transaction policy.

class LabelEventBatch(Base):
    events: list[LabelEventIn] = Field(min_length=1, max_length=500)


class TelemetryEventBatch(Base):
    events: list[TelemetryEventIn] = Field(min_length=1, max_length=1000)


class EventIngestResponse(Base):
    accepted: int
    deduplicated: int             # how many event_ids were already seen
    rejected: list[dict[str, Any]] = Field(default_factory=list)  # [{event_id, reason}]


__all__ = [
    # base
    "Base", "Slug", "NonEmptyStr", "HexColor", "Probability",
    # enums
    "AnnotatorRole", "TaskStatus", "LabelShape", "LabelOrigin",
    "GoldSource", "AdjudicationVerdict", "LabelEventType", "TelemetryEventType",
    "Modality", "AiAssistMode", "PixelPhiStatus", "ReaderParadigm", "BlindingMode",
    # medical
    "DicomMetadata", "LesionAttributes",
    # geometry
    "BBoxGeometry", "PolygonGeometry", "MaskGeometry", "KeypointGeometry", "Geometry",
    # project/class/annotator
    "ProjectCreate", "ProjectRead",
    "ClassCreate", "ClassRead",
    "RubricCreate", "RubricRead",
    "AnnotatorCreate", "AnnotatorRead",
    # media/task
    "MediaCreate", "MediaRead", "TaskRead", "TaskClaim",
    # label events
    "ObjectCreatedPayload", "ObjectEditedPayload", "ObjectDeletedPayload",
    "ClassChangedPayload", "AttributeChangedPayload",
    "ActionUndoPayload", "ActionRedoPayload",
    "LabelSubmittedPayload", "LabelUnsubmittedPayload",
    "LabelEventPayload", "LabelEventIn", "LabelEventRead",
    # labels
    "LabelRead",
    # proposed
    "ProposedObject", "ProposedLabelCreate", "ProposedLabelRead",
    # gold
    "GoldLabel", "GoldPoolCreate", "GoldPoolRead",
    "GoldObjectOutcome", "GoldOutcomeIn", "GoldOutcomeRead",
    # adjudication
    "AdjudicationOutcomeIn", "AdjudicationOutcomeRead",
    # telemetry
    "SessionStartedPayload", "SessionEndedPayload",
    "TaskOpenedPayload", "TaskSubmittedPayload", "TaskAbandonedPayload",
    "FocusChangedPayload", "ViewportChangedPayload",
    "HoverObservedPayload", "HotkeyUsedPayload",
    "ReviewOutcomePayload", "GoldOutcomePayload",
    "ObjectFirstClickPayload", "UnsureRaisedPayload",
    "TelemetryEventPayload", "TelemetryEventIn", "TelemetryEventRead",
    # batch
    "LabelEventBatch", "TelemetryEventBatch", "EventIngestResponse",
]
