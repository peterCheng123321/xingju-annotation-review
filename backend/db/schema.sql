-- =============================================================================
-- Xingju annotation platform — Postgres schema (v0.1)
-- Target: Postgres 16+
--
-- Design principles (load-bearing — see PLATFORM_PLAN.md §5):
--   1. Per-annotator label rows, NEVER collapsed. Aggregation is a view.
--   2. Append-only event logs for label mutations and telemetry. Replay = audit.
--   3. Idempotency keys on every write (client-generated UUID). Retries are safe.
--   4. Full provenance on every label: annotator_id, model_version_if_prelabeled,
--      adjudicated_by, created_at.
--   5. Gold-pool with provenance and versioning. Accuracy numbers must be replayable.
--   6. Schema-version on every event payload — JSONB shapes evolve.
--
-- What lives elsewhere (intentionally NOT in this DB):
--   - Media bytes → object store (MinIO/S3), referenced by URI.
--   - Annotator queue → Redis Streams.
--   - SAM image embeddings → Redis cache.
--   - Materialized rollups (annotator_scores) → recomputed nightly into views.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- text search on project/class names


-- =============================================================================
-- Enum types used by multiple tables — declared up-front so column references
-- never depend on declaration order. Table-local enums (annotator_role,
-- task_status, label_event_type, label_shape, label_origin, gold_source,
-- adjudication_verdict, telemetry_event_type) remain colocated with their
-- first-using table.
-- =============================================================================

-- How AI suggestions are disclosed to the annotator. Sequential is the
-- regulatory default (Dratsch 2023 Radiology: concurrent AI dropped accuracy
-- from 82% to 45% when wrong). Per-task because some QA tasks deliberately
-- run concurrent to measure automation-bias.
CREATE TYPE ai_assist_mode AS ENUM (
    'none',                            -- no pre-annotation shown
    'sequential_after_first_read',     -- AI revealed after annotator submits initial read
    'concurrent'                       -- AI overlay visible from task open
);

-- Pixel-data PHI scan status for burned-in text (US/MG screen captures, etc.).
-- "de-identified" at the tag level is NOT enough — pixels can leak.
CREATE TYPE pixel_phi_status AS ENUM (
    'pending',     -- not yet scanned; task creation blocked
    'clean',       -- OCR found no PHI
    'redacted',    -- PHI was found and masked/in-painted
    'failed',      -- scan errored; needs manual review
    'quarantined'  -- PHI confirmed and could not be removed
);

-- Reader paradigm at project level. Double-with-arbitration is regulatorily
-- mandated for some workflows (e.g., organised breast screening per IARC).
CREATE TYPE reader_paradigm AS ENUM (
    'single',                   -- one annotator per task
    'double_with_arbitration',  -- two annotators; third arbitrates if disagreement
    'tiered_jr_sr_adj',         -- junior → senior → adjudicator pipeline
    'panel_consensus'           -- N readers, all submissions go to consensus review
);

-- Blinding controls for research labelling.
CREATE TYPE blinding_mode AS ENUM (
    'unblinded',                -- demographics + history + priors visible
    'blinded_to_demographics',  -- modality only
    'fully_blinded'             -- no metadata; pixels only
);


-- =============================================================================
-- 1. projects
-- =============================================================================
-- A project owns a class taxonomy, a media pool, a workforce, and the
-- accuracy-infra policy (gold rate, overlap rate). Class taxonomy and policy
-- live here because they bound everything downstream.

CREATE TABLE projects (
    id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                  TEXT         NOT NULL UNIQUE,
    display_name          TEXT         NOT NULL,
    description           TEXT,

    -- Accuracy-infra policy. Changing these mid-project must be an explicit
    -- admin action — it invalidates per-annotator accuracy comparisons across
    -- the policy change.
    gold_injection_rate   NUMERIC(4,3) NOT NULL DEFAULT 0.100  CHECK (gold_injection_rate BETWEEN 0 AND 1),
    overlap_rate          NUMERIC(4,3) NOT NULL DEFAULT 0.150  CHECK (overlap_rate BETWEEN 0 AND 1),
    overlap_annotator_n   SMALLINT     NOT NULL DEFAULT 3      CHECK (overlap_annotator_n BETWEEN 1 AND 10),
    iou_threshold         NUMERIC(4,3) NOT NULL DEFAULT 0.700  CHECK (iou_threshold BETWEEN 0 AND 1),

    -- Pre-annotation model selected for this project (NULL = no pre-annotation).
    -- Versioned string like "medsam-2@2025-09-01" so we can join to model
    -- runs without a separate models table.
    prelabel_model        TEXT,

    -- Reader-paradigm policy. Encodes single vs. double-read-with-arbitration
    -- vs. tiered vs. panel. Drives queue producer behaviour.
    reader_paradigm       reader_paradigm NOT NULL DEFAULT 'single',
    blinding_mode         blinding_mode   NOT NULL DEFAULT 'unblinded',
    priors_visible        BOOLEAN         NOT NULL DEFAULT TRUE,
    ai_assist_default     ai_assist_mode  NOT NULL DEFAULT 'sequential_after_first_read',

    -- Guideline doc lives in object storage; we keep the URI + version here so
    -- a spec change can trigger an annotator-banner and a calibration batch.
    guideline_uri         TEXT,
    guideline_version     INT          NOT NULL DEFAULT 1,
    guideline_updated_at  TIMESTAMPTZ,

    -- Soft-delete. Hard DELETE requires explicit cleanup of all child rows
    -- (tasks, label_events, etc.) because we use RESTRICT below; in practice
    -- the operational pattern is is_active=FALSE which retains all history
    -- for the audit trail. See "Deletion semantics" comment at end of file.
    is_active             BOOLEAN      NOT NULL DEFAULT TRUE,
    deactivated_at        TIMESTAMPTZ,
    deactivated_by        UUID,

    created_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),
    created_by            UUID         NOT NULL  -- FK added after annotators table exists
);

CREATE INDEX projects_slug_trgm_idx ON projects USING gin (slug gin_trgm_ops);
CREATE INDEX projects_active_idx ON projects (is_active) WHERE is_active = TRUE;


-- =============================================================================
-- 2. annotators
-- =============================================================================
-- "Annotator" is the role used in storage; reviewer/admin distinguished by `role`.
-- pseudonym_id is what telemetry events reference, so we can rotate / delete
-- the email <-> pseudonym mapping for offboarding without losing aggregate stats.

CREATE TYPE annotator_role AS ENUM ('annotator', 'reviewer', 'admin');

CREATE TABLE annotators (
    id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Stable external identifier — safe to expose in telemetry exports, admin
    -- dashboards, and research deliveries without leaking email. ROTATES on
    -- erase_annotator_identity() so historical events become unlinkable to
    -- the current real-world person. The internal `id` never rotates; it
    -- stays as the join key inside the system.
    pseudonym_id    UUID            NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    email           TEXT            NOT NULL UNIQUE,
    display_name    TEXT            NOT NULL,
    role            annotator_role  NOT NULL DEFAULT 'annotator',

    -- Locale + device hints are stored at session level (telemetry_events), not
    -- here, because they change per session. Long-lived defaults only.
    locale_default  TEXT            NOT NULL DEFAULT 'zh-CN',

    -- Onboarding gate: annotator must hit this score on calibration gold tasks
    -- before being released to production queues. Tracked separately from
    -- production gold score (see annotator_score_view).
    onboarding_passed  BOOLEAN      NOT NULL DEFAULT FALSE,
    onboarding_passed_at TIMESTAMPTZ,

    is_active       BOOLEAN         NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ     NOT NULL DEFAULT now(),
    deactivated_at  TIMESTAMPTZ,
    deactivated_by  UUID,                       -- FK closed below

    -- Erasure audit: set by erase_annotator_identity(). The events authored
    -- by this annotator are retained for the medical-records audit trail,
    -- but the identity → person mapping is severed.
    identity_erased_at  TIMESTAMPTZ,
    identity_erased_by  UUID,                    -- FK closed below
    identity_erased_reason TEXT
);

CREATE INDEX annotators_email_idx ON annotators (email);
CREATE INDEX annotators_role_active_idx ON annotators (role, is_active);
CREATE INDEX annotators_erased_idx ON annotators (identity_erased_at) WHERE identity_erased_at IS NOT NULL;

-- Now close the projects.created_by + projects.deactivated_by + annotators.identity_erased_by FKs.
ALTER TABLE projects
    ADD CONSTRAINT projects_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES annotators(id) ON DELETE RESTRICT;

ALTER TABLE projects
    ADD CONSTRAINT projects_deactivated_by_fkey
    FOREIGN KEY (deactivated_by) REFERENCES annotators(id) ON DELETE RESTRICT;

ALTER TABLE annotators
    ADD CONSTRAINT annotators_erased_by_fkey
    FOREIGN KEY (identity_erased_by) REFERENCES annotators(id) ON DELETE RESTRICT;

ALTER TABLE annotators
    ADD CONSTRAINT annotators_deactivated_by_fkey
    FOREIGN KEY (deactivated_by) REFERENCES annotators(id) ON DELETE RESTRICT;

-- =============================================================================
-- Erasure function — GDPR Art. 17 / PIPL Art. 47 right-to-be-forgotten
-- =============================================================================
-- Severs the link between the annotator's real-world identity and the events
-- they authored. Events are retained per medical-records audit obligation
-- (the lawful-basis carve-out for archival in public interest / scientific
-- research / legal defence). Identity fields are overwritten with placeholders.
--
-- SECURITY DEFINER means the function runs with owner privileges, not the
-- caller's — required because the calling role may not own the table.
-- The function records who triggered erasure and why, in the annotators row
-- itself, for the irreducible audit trail of the erasure event.

CREATE OR REPLACE FUNCTION erase_annotator_identity(
    target_id     UUID,
    actor_id      UUID,
    reason        TEXT
) RETURNS UUID                                          -- the new pseudonym
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    new_pseudonym UUID := gen_random_uuid();
BEGIN
    IF target_id IS NULL OR actor_id IS NULL OR reason IS NULL OR reason = '' THEN
        RAISE EXCEPTION 'erase_annotator_identity requires target_id, actor_id, and a non-empty reason';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM annotators WHERE id = target_id) THEN
        RAISE EXCEPTION 'annotator % does not exist', target_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM annotators WHERE id = actor_id AND role IN ('admin', 'reviewer')) THEN
        RAISE EXCEPTION 'actor % is not authorised to erase identity (needs admin/reviewer role)', actor_id;
    END IF;
    IF EXISTS (SELECT 1 FROM annotators WHERE id = target_id AND identity_erased_at IS NOT NULL) THEN
        RAISE EXCEPTION 'annotator % already erased', target_id;
    END IF;

    UPDATE annotators SET
        email                  = 'erased+' || target_id::text || '@redacted.invalid',
        display_name           = 'Erased Annotator',
        pseudonym_id           = new_pseudonym,
        is_active              = FALSE,
        deactivated_at         = COALESCE(deactivated_at, now()),
        deactivated_by         = COALESCE(deactivated_by, actor_id),
        identity_erased_at     = now(),
        identity_erased_by     = actor_id,
        identity_erased_reason = reason
    WHERE id = target_id;

    RETURN new_pseudonym;
END;
$$;

-- Lock it down: only admins/reviewers (via app role) should call this. The
-- application layer enforces caller authentication; the function itself
-- enforces target/actor existence and role.
REVOKE ALL ON FUNCTION erase_annotator_identity(UUID, UUID, TEXT) FROM PUBLIC;
-- GRANT EXECUTE ON FUNCTION erase_annotator_identity(UUID, UUID, TEXT) TO app_role; -- set per deployment


-- =============================================================================
-- 3. classes
-- =============================================================================
-- Class taxonomy is per-project. Parent_id supports hierarchy (e.g.
-- "vehicle" → "car" → "sedan"). We store this as a table rather than JSONB on
-- projects because spec-drift detection joins to it per class and metric.

CREATE TABLE classes (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id    UUID         NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    slug          TEXT         NOT NULL,
    display_name  TEXT         NOT NULL,
    description   TEXT,         -- The spec — the *prose* of "what counts as this class"
    color_hex     CHAR(7)      NOT NULL DEFAULT '#1a56db',
    parent_id     UUID         REFERENCES classes(id) ON DELETE SET NULL,

    -- Hot-reload-able example image URIs (canonical positives + hard negatives).
    -- Displayed in-canvas on hover. Stored as JSONB array of {uri, kind}.
    examples      JSONB        NOT NULL DEFAULT '[]'::jsonb,

    sort_order    SMALLINT     NOT NULL DEFAULT 0,
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),

    UNIQUE (project_id, slug)
);

CREATE INDEX classes_project_active_idx ON classes (project_id, is_active);


-- =============================================================================
-- 3b. rubrics
-- =============================================================================
-- A rubric is a versioned JSON-Schema definition for label.attributes that
-- corresponds to a clinical scoring system: BI-RADS, Lung-RADS, RECIST 1.1,
-- BraTS region map, etc. We keep them as data (not code) so spec updates do
-- not require a deployment, and so labels can be queried by their conformant
-- rubric+version.
--
-- A project may have multiple rubrics (e.g., mammography project uses BI-RADS
-- for diagnostic labels AND a separate BraTS-style rubric for any brain
-- finding). Tying rubric to label, not to project, supports this.

CREATE TABLE rubrics (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id       UUID         NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    slug             TEXT         NOT NULL,          -- "bi-rads", "recist", "brats-regions"
    version          TEXT         NOT NULL,          -- "5.1", "2025", "1.1" — string for flexibility
    display_name     TEXT         NOT NULL,

    -- JSON-Schema (draft 2020-12) that label.attributes must validate against
    -- when label.rubric_id = this row. Validated at API ingest time.
    json_schema      JSONB        NOT NULL,

    -- Modality / shape filter — only labels on matching media + shape can use
    -- this rubric. Stored as JSONB array of {modality, shape} pairs.
    -- Example: [{"modality": "MG", "shape": "polygon"}, {"modality": "US"}]
    applicability    JSONB        NOT NULL DEFAULT '[]'::jsonb,

    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    created_by       UUID         NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,

    UNIQUE (project_id, slug, version)
);

CREATE INDEX rubrics_project_active_idx ON rubrics (project_id, is_active);


-- =============================================================================
-- 4. media
-- =============================================================================
-- An image (or future: video frame) in object storage. One media item produces
-- one OR MORE tasks — for overlap consensus a single media produces N tasks
-- (one per annotator). Keeping media and tasks separate is the cleanest way to
-- model overlap without UPDATE-heavy task rows.

CREATE TABLE media (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      UUID         NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,

    -- s3://bucket/key — never a signed URL with TTL (lesson learned from the
    -- existing index.html where ByteDance signed URLs already 403'd in prod).
    storage_uri     TEXT         NOT NULL,

    -- Content-addressable hex digest (matches Pydantic Field pattern). TEXT +
    -- CHECK is symmetric with the API model; CHAR(64) pads-with-spaces on
    -- equality which would be a footgun on hash comparisons.
    sha256          TEXT         NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    width_px        INT          NOT NULL CHECK (width_px > 0),
    height_px       INT          NOT NULL CHECK (height_px > 0),
    depth_slices    INT          NOT NULL DEFAULT 1 CHECK (depth_slices > 0),  -- 3D: number of slices
    mime_type       TEXT         NOT NULL,
    bytes           BIGINT       NOT NULL CHECK (bytes > 0),

    -- Structured DICOM metadata (validated by Pydantic DicomMetadata on write).
    -- Pulled out from source_metadata because we query on these fields:
    -- frame_of_reference_uid for cross-series registration, parent_series_uid
    -- to group slices, modality for cohort filtering.
    dicom           JSONB,                              -- DicomMetadata shape; NULL for non-DICOM uploads
    -- Direct columns for the fields we actually index on (the rest stays in `dicom` JSONB).
    modality                  TEXT,
    frame_of_reference_uid    TEXT,                     -- groups co-registerable series
    parent_series_uid         TEXT,                     -- groups slices of one series

    -- PHI status. Tag-level de-id is asserted by uploader (de_identified=true);
    -- pixel-level burned-in PHI is verified by an async scan worker.
    de_identified          BOOLEAN          NOT NULL DEFAULT FALSE,
    pixel_phi_status       pixel_phi_status NOT NULL DEFAULT 'pending',
    pixel_phi_scanned_at   TIMESTAMPTZ,

    -- Tile pyramid status. Tasks cannot be created until ready.
    tile_pyramid_ready     BOOLEAN          NOT NULL DEFAULT FALSE,
    tile_levels            SMALLINT,                    -- e.g. 4 levels: 1×, 2×, 4×, 8×
    tile_size_px           SMALLINT         DEFAULT 512,

    -- Free-form metadata from the uploader (research cohort, source dataset, etc.).
    -- NOT for indexed queries; use the structured columns above.
    source_metadata JSONB        NOT NULL DEFAULT '{}'::jsonb,

    uploaded_by     UUID         NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    uploaded_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),

    UNIQUE (project_id, sha256),  -- a project never sees the same media twice

    -- Defence-in-depth: reject signed/TTL URLs at the DB layer, not only the
    -- API. The existing index.html debt (ByteDance URLs already 403-ing in
    -- prod) is the reason this lives in the schema, not application code.
    CONSTRAINT media_no_signed_url_check CHECK (
        storage_uri NOT ILIKE '%x-expires%'
        AND storage_uri NOT ILIKE '%x-signature%'
        AND storage_uri NOT ILIKE '%x-amz-signature%'
    )
);

CREATE INDEX media_project_uploaded_idx ON media (project_id, uploaded_at);

-- Tenant isolation: two media in different projects must not share a
-- frame_of_reference_uid (they'd appear "co-registerable" but belong to
-- different cohorts — a subtle data-leak pathway in multi-tenant deployments).
CREATE OR REPLACE FUNCTION enforce_for_uid_project_scope() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.frame_of_reference_uid IS NULL THEN RETURN NEW; END IF;
    IF EXISTS (
        SELECT 1 FROM media
         WHERE frame_of_reference_uid = NEW.frame_of_reference_uid
           AND project_id <> NEW.project_id
           AND id <> NEW.id
    ) THEN
        RAISE EXCEPTION 'frame_of_reference_uid % already used in another project (tenant isolation)',
            NEW.frame_of_reference_uid;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER media_for_uid_scope
    BEFORE INSERT OR UPDATE OF frame_of_reference_uid, project_id ON media
    FOR EACH ROW EXECUTE FUNCTION enforce_for_uid_project_scope();

CREATE INDEX media_parent_series_idx ON media (parent_series_uid) WHERE parent_series_uid IS NOT NULL;
CREATE INDEX media_for_reg_idx ON media (frame_of_reference_uid) WHERE frame_of_reference_uid IS NOT NULL;
CREATE INDEX media_ready_idx ON media (project_id, tile_pyramid_ready, pixel_phi_status)
    WHERE tile_pyramid_ready = TRUE AND pixel_phi_status IN ('clean', 'redacted');


-- =============================================================================
-- 5. tasks
-- =============================================================================
-- A task = "annotator X should label media Y in project P". The queue produces
-- tasks; one media can spawn N tasks for overlap. Gold tasks reuse an existing
-- task row with is_gold=TRUE and a pointer to the gold_pool entry.
--
-- Task assignment is NULLABLE so we can model two queue models:
--   (a) pull-based: assigned_to is NULL until an annotator claims it
--   (b) push-based: assigned_to is set at task creation
-- Both work with the same row shape.

CREATE TYPE task_status AS ENUM (
    'open',           -- in queue, unassigned or unclaimed
    'in_progress',    -- annotator has it open
    'submitted',      -- annotator submitted; may still need review
    'adjudicating',   -- routed to adjudication queue
    'completed',      -- final label committed
    'skipped',        -- annotator skipped with reason
    'abandoned'       -- timed out without submit
);

CREATE TABLE tasks (
    id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id        UUID         NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    media_id          UUID         NOT NULL REFERENCES media(id) ON DELETE RESTRICT,

    status            task_status  NOT NULL DEFAULT 'open',
    priority          SMALLINT     NOT NULL DEFAULT 0,  -- higher = serve first (active-learning bumps)

    assigned_to       UUID         REFERENCES annotators(id) ON DELETE SET NULL,
    reserved_until    TIMESTAMPTZ,                       -- queue lease; null = not reserved

    -- Gold-task flag. A "gold task" is a task that shows the annotator a media
    -- whose correct labels we already know (from gold_pool). Indistinguishable
    -- visually from a regular task — that's the point.
    is_gold           BOOLEAN      NOT NULL DEFAULT FALSE,
    gold_pool_id      UUID,                              -- FK added after gold_pool exists
    gold_pool_version INT,                               -- which version of the gold the annotator saw

    -- Active-learning provenance: which ensemble model+round bumped this task's
    -- priority? Lets us evaluate the sampler's effectiveness.
    bumped_by_model   TEXT,
    bumped_at         TIMESTAMPTZ,

    -- AI-assist disclosure policy for this task. Defaults from project but can
    -- be overridden (e.g. concurrent for QA-on-AI tasks).
    ai_assist_mode    ai_assist_mode  NOT NULL DEFAULT 'sequential_after_first_read',

    -- Slice subset for 3D media: if non-null, this task is only for these
    -- slice indices of the parent media. Empty/null = full volume.
    slice_indices     INT[],

    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ,

    CHECK ((is_gold = FALSE) OR (gold_pool_id IS NOT NULL AND gold_pool_version IS NOT NULL))
);

CREATE INDEX tasks_queue_idx ON tasks (project_id, status, priority DESC, created_at)
    WHERE status IN ('open', 'in_progress');
CREATE INDEX tasks_assigned_idx ON tasks (assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX tasks_media_idx ON tasks (media_id);

-- Enforce three medical-data integrity invariants on every task INSERT/UPDATE:
--   (a) referenced media belongs to the same project as the task
--   (b) referenced media has been tag-de-identified by the uploader
--   (c) pixel-PHI scan has cleared the media (clean or redacted; pending blocks)
-- Without this trigger the corresponding Pydantic validators are bypassable
-- by any worker/migration writing raw SQL — for medical data that's a PHI leak.
-- Same trigger also enforces gold_pool project membership.
CREATE OR REPLACE FUNCTION enforce_task_integrity() RETURNS TRIGGER AS $$
DECLARE
    m_project_id      UUID;
    m_de_identified   BOOLEAN;
    m_phi_status      pixel_phi_status;
    g_project_id      UUID;
BEGIN
    -- Media checks
    SELECT project_id, de_identified, pixel_phi_status
        INTO m_project_id, m_de_identified, m_phi_status
        FROM media WHERE id = NEW.media_id;

    IF m_project_id IS NULL THEN
        -- FK constraint will raise on actually-missing media; let it.
        RETURN NEW;
    END IF;

    IF m_project_id <> NEW.project_id THEN
        RAISE EXCEPTION 'cross-project leak: task.project_id % does not match media.project_id %',
            NEW.project_id, m_project_id;
    END IF;

    IF NOT m_de_identified THEN
        RAISE EXCEPTION 'PHI gate: media % is not tag-de-identified', NEW.media_id;
    END IF;

    IF m_phi_status NOT IN ('clean', 'redacted') THEN
        RAISE EXCEPTION 'PHI gate: media % pixel scan is %, must be clean or redacted',
            NEW.media_id, m_phi_status;
    END IF;

    -- Gold-pool project membership (if this task references one)
    IF NEW.gold_pool_id IS NOT NULL THEN
        SELECT project_id INTO g_project_id
            FROM gold_pool WHERE id = NEW.gold_pool_id AND version = NEW.gold_pool_version;
        IF g_project_id IS NOT NULL AND g_project_id <> NEW.project_id THEN
            RAISE EXCEPTION 'cross-project leak: task.project_id % does not match gold_pool.project_id %',
                NEW.project_id, g_project_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tasks_integrity_check
    BEFORE INSERT OR UPDATE OF project_id, media_id, gold_pool_id, gold_pool_version
    ON tasks
    FOR EACH ROW EXECUTE FUNCTION enforce_task_integrity();


-- =============================================================================
-- 6. label_events  (APPEND-ONLY)
-- =============================================================================
-- The source of truth for every label mutation. Never UPDATE, never DELETE.
-- The `labels` table (next) is a *projection* derived from this stream.
--
-- Idempotency: event_id is client-generated. The UNIQUE constraint means a
-- retry of the same event is a no-op. The application must surface this to
-- the client as success (HTTP 200), not error.
--
-- Partitioning note: at ~100k events/day this is single-table fine. Add
-- monthly RANGE partitioning on ts_server when volume exceeds ~5M/month.

CREATE TYPE label_event_type AS ENUM (
    'object.created',
    'object.edited',
    'object.deleted',
    'class.changed',
    'attribute.changed',
    'action.undo',
    'action.redo',
    'label.submitted',     -- annotator's final commit on a task
    'label.unsubmitted'    -- reviewer reopened, rare
);

CREATE TABLE label_events (
    event_id        UUID              PRIMARY KEY,                -- client-generated for idempotency
    task_id         UUID              NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
    annotator_id    UUID              NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    event_type      label_event_type  NOT NULL,

    -- Shape of the payload depends on event_type. Documented in API
    -- Pydantic models, not enforced at DB level. schema_version lets us
    -- migrate payload shape without breaking replay.
    payload         JSONB             NOT NULL,
    schema_version  SMALLINT          NOT NULL DEFAULT 1,

    ts_client       TIMESTAMPTZ       NOT NULL,                   -- annotator's browser clock
    ts_server       TIMESTAMPTZ       NOT NULL DEFAULT now(),     -- our clock

    -- Defence-in-depth: payload.event_type must match the event_type column.
    -- Without this, a worker could write payload as object.edited shape under
    -- event_type='object.created', and the Pydantic discriminator would
    -- silently dispatch the wrong class on read.
    CONSTRAINT label_events_discriminator_match CHECK (
        payload->>'event_type' = event_type::text
    )
);

-- Read patterns: (a) replay one task's history, (b) all events by one annotator
-- in a time window, (c) global event firehose for the quality scorer.
CREATE INDEX label_events_task_ts_idx ON label_events (task_id, ts_server);
CREATE INDEX label_events_annotator_ts_idx ON label_events (annotator_id, ts_server);
CREATE INDEX label_events_ts_idx ON label_events (ts_server);

-- Block destructive operations at the DB level. Belt and suspenders; the
-- application also enforces this. Used by both label_events and
-- telemetry_events — TG_TABLE_NAME makes the error message accurate.
CREATE OR REPLACE FUNCTION block_append_only_mutation() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION '% is append-only (event_id=%)', TG_TABLE_NAME, OLD.event_id;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER label_events_no_update
    BEFORE UPDATE OR DELETE ON label_events
    FOR EACH ROW EXECUTE FUNCTION block_append_only_mutation();


-- =============================================================================
-- 7. labels  (PROJECTION of label_events; per-annotator, NEVER collapsed)
-- =============================================================================
-- The current state of each object an annotator has placed on a task. This is
-- what the canvas reads/writes for the active session. Updated by the
-- application as label_events are ingested.
--
-- One row per (task, annotator, object). For overlap consensus there are
-- multiple rows per task (one annotator each). For single-annotator tasks
-- there is exactly one annotator's worth of rows. The aggregator (Dawid-Skene,
-- consensus) reads N rows and produces an opinion — but never overwrites them.

CREATE TYPE label_shape AS ENUM ('bbox', 'polygon', 'mask', 'keypoint');

CREATE TYPE label_origin AS ENUM (
    'human',           -- drawn from scratch by an annotator
    'human_edited',    -- model proposal that an annotator modified
    'model_accepted',  -- model proposal accepted unchanged
    'adjudicator'      -- drawn by reviewer during adjudication
);

CREATE TABLE labels (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id         UUID          NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    annotator_id    UUID          NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    class_id        UUID          NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,

    -- Stable client-side identifier for this object across edits. The canvas
    -- generates it on object.created and reuses it for every later object.*
    -- event. This is what lets the projection apply edits in place rather than
    -- creating a new labels row per event.
    client_object_id  UUID        NOT NULL,

    shape           label_shape   NOT NULL,
    geometry        JSONB         NOT NULL,                -- shape-specific; see API models
    attributes      JSONB         NOT NULL DEFAULT '{}'::jsonb,

    -- Provenance: where did this label come from? Required for all training-data
    -- decisions downstream (synthetic-data gating, annotator scoring,
    -- model-disagreement-net-of-overturn metric).
    origin                       label_origin NOT NULL,
    prelabel_model               TEXT,                     -- if origin in (model_*, human_edited): model+version
    prelabel_confidence          NUMERIC(4,3) CHECK (prelabel_confidence BETWEEN 0 AND 1),

    -- Annotator self-reported confidence (UI: optional slider).
    self_confidence              NUMERIC(4,3) CHECK (self_confidence BETWEEN 0 AND 1),

    -- "I'm unsure" signal — distinct from skip. Drives soft-label training and
    -- routing to adjudication.
    self_unsure                  BOOLEAN      NOT NULL DEFAULT FALSE,
    self_unsure_reason           TEXT,

    -- CheXpert-style three-state presence: TRUE = present, FALSE = absent,
    -- NULL = uncertain. Distinct from self_unsure (which is about the entire
    -- label decision). presence applies to "is this finding here?" style
    -- categorical labels; geometry+class still always required.
    presence                     BOOLEAN,

    -- Rubric conformance + protocol version snapshot. Required for replayable
    -- audit (a BI-RADS 5.1 label is not a BI-RADS 2025 label, and the platform
    -- must prove which definition was in force).
    rubric_id                    UUID         REFERENCES rubrics(id) ON DELETE RESTRICT,
    protocol_version             INT          NOT NULL DEFAULT 1,
    guideline_version_at_write   INT          NOT NULL,    -- snapshot of project.guideline_version

    -- Longitudinal identity (RECIST / iRECIST). Stable across timepoints so
    -- the same lesion at baseline → wk8 → wk16 can be tracked.
    lesion_uid                   UUID,
    timepoint                    TEXT,                     -- "baseline", "wk8", custom string

    -- AI-assist disclosure timing (Dratsch automation-bias evidence base).
    -- ms relative to task open when the AI proposal first became visible.
    -- NULL = no AI shown. 0 = visible from open (concurrent).
    ai_assist_disclosed_at_ms    INT,
    ai_assist_accepted_unchanged BOOLEAN,                  -- TRUE if label == prelabel

    -- Adjudication outcome (set when this label was reviewed and superseded).
    superseded_by                UUID         REFERENCES labels(id) ON DELETE SET NULL,
    superseded_at                TIMESTAMPTZ,
    adjudicated_by               UUID         REFERENCES annotators(id) ON DELETE SET NULL,

    -- The event that created/last-edited this row, for replay.
    last_event_id                UUID         NOT NULL REFERENCES label_events(event_id),

    created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),

    -- Uniqueness: an annotator's drawing of object O on task T is one row.
    -- Edits update geometry/class/etc. in place; the row is created on
    -- object.created and removed on object.deleted.
    UNIQUE (task_id, annotator_id, client_object_id),

    -- Defence-in-depth: the geometry JSONB's 'shape' field must match the
    -- shape column. Prevents the wrong Pydantic Geometry subclass from being
    -- dispatched when the row is read back.
    CONSTRAINT labels_geometry_shape_match CHECK (
        geometry->>'shape' = shape::text
    )
);

CREATE INDEX labels_task_idx ON labels (task_id);
CREATE INDEX labels_annotator_class_idx ON labels (annotator_id, class_id);
CREATE INDEX labels_class_created_idx ON labels (class_id, created_at);
CREATE INDEX labels_lesion_uid_idx ON labels (lesion_uid) WHERE lesion_uid IS NOT NULL;
CREATE INDEX labels_rubric_version_idx ON labels (rubric_id, protocol_version) WHERE rubric_id IS NOT NULL;


-- =============================================================================
-- 8. proposed_labels
-- =============================================================================
-- Pre-annotation output from a background model (Grounded-SAM 2, etc.) for a
-- media item. Read by the canvas to render faded overlays before the annotator
-- touches anything. NOT a label — until an annotator accepts/edits, it does
-- not enter the `labels` table.
--
-- One row per media per model version. New model version = new row, old kept.

CREATE TABLE proposed_labels (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    media_id        UUID         NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    model_version   TEXT         NOT NULL,                  -- e.g. "grounded-sam-2@2025-11-20"

    -- Array of {shape, geometry, class_slug, confidence}. class_slug is a
    -- string here (not class_id FK) because the model may propose a class
    -- name not yet in the project taxonomy — surface it for ontology evolution.
    proposals       JSONB        NOT NULL,
    n_proposals     INT          GENERATED ALWAYS AS (jsonb_array_length(proposals)) STORED,

    -- Latency tracking so we can spot model serving degradation.
    inference_ms    INT,
    generated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),

    UNIQUE (media_id, model_version)
);

CREATE INDEX proposed_labels_media_idx ON proposed_labels (media_id, generated_at DESC);


-- =============================================================================
-- 9. gold_pool
-- =============================================================================
-- Reference labels for gold tasks. Versioned because gold can be updated when
-- spec drifts. version is the load-bearing field for replaying accuracy
-- numbers: an annotator's gold_outcome from 2026-Q1 references gold_pool
-- version 3; gold_pool version 4 in Q2 doesn't retroactively change the score.
--
-- Sources of gold:
--   - 'curated':  authored by admin/expert
--   - 'promoted': originated as an adjudicated label that the reviewer
--                 marked promote_to_gold = TRUE
--   - 'consensus': promoted from N annotators agreeing with IoU > threshold

CREATE TYPE gold_source AS ENUM ('curated', 'promoted', 'consensus');

CREATE TABLE gold_pool (
    id              UUID         NOT NULL,           -- stable across versions
    version         INT          NOT NULL,           -- bumped on each change
    project_id      UUID         NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    media_id        UUID         NOT NULL REFERENCES media(id) ON DELETE RESTRICT,

    -- The correct labels: same shape as `labels.geometry` but stored as an
    -- array, since one media may have many objects.
    correct_labels  JSONB        NOT NULL,           -- [{class_slug, shape, geometry, attributes}]

    source          gold_source  NOT NULL,
    created_by      UUID         NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,    -- retire = set FALSE, never delete

    notes           TEXT,        -- why this gold exists / what it tests

    PRIMARY KEY (id, version)
);

CREATE INDEX gold_pool_project_active_idx ON gold_pool (project_id, is_active)
    WHERE is_active = TRUE;
CREATE INDEX gold_pool_media_idx ON gold_pool (media_id);

-- Close the tasks → gold_pool FK now that gold_pool exists.
ALTER TABLE tasks
    ADD CONSTRAINT tasks_gold_pool_fkey
    FOREIGN KEY (gold_pool_id, gold_pool_version)
    REFERENCES gold_pool(id, version) ON DELETE RESTRICT;


-- =============================================================================
-- 10. gold_outcomes
-- =============================================================================
-- The result of an annotator submitting a gold task. Per-object IoU, class
-- match, derived accuracy score. Source of truth for the per-annotator Beta
-- posterior used in annotator_score_view.
--
-- annotator_disagreed: the "I disagree with the reference" button. When TRUE
-- this is a spec-drift signal, not a quality signal — feed to the drift watcher.

CREATE TABLE gold_outcomes (
    id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id              UUID         NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    annotator_id         UUID         NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    gold_pool_id         UUID         NOT NULL,
    gold_pool_version    INT          NOT NULL,

    -- Per-object metrics array — one entry per gold object.
    -- Shape: [{gold_class_slug, predicted_class_slug, class_match,
    --          dice, iou, hd95_mm, assd_mm, nsd}].
    -- For bbox-only labels, dice/hd95/assd/nsd are NULL and iou is the metric.
    -- For segmentation, all are computed (medical practice = Dice + HD95 + ASSD/NSD,
    -- not IoU alone — boundary sensitivity matters clinically).
    per_object           JSONB        NOT NULL,

    -- Aggregated scores (computed at write time by the quality-scorer worker).
    overall_dice         NUMERIC(5,4) CHECK (overall_dice BETWEEN 0 AND 1),  -- NULL for bbox-only
    overall_iou          NUMERIC(5,4) NOT NULL CHECK (overall_iou BETWEEN 0 AND 1),
    overall_hd95_mm      NUMERIC(7,3),                                       -- mm; NULL for bbox-only
    class_match_rate     NUMERIC(5,4) NOT NULL CHECK (class_match_rate BETWEEN 0 AND 1),
    -- Quadratic-weighted Cohen's kappa for ordinal-rubric labels (BI-RADS etc.).
    -- NULL when the rubric is not ordinal.
    cohen_kappa_quadratic NUMERIC(5,4) CHECK (cohen_kappa_quadratic BETWEEN -1 AND 1),

    accuracy_score       NUMERIC(5,4) NOT NULL CHECK (accuracy_score BETWEEN 0 AND 1),

    annotator_disagreed       BOOLEAN NOT NULL DEFAULT FALSE,
    annotator_disagreed_note  TEXT,

    submitted_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),

    FOREIGN KEY (gold_pool_id, gold_pool_version)
        REFERENCES gold_pool(id, version) ON DELETE RESTRICT,
    UNIQUE (task_id)  -- one task = one outcome
);

CREATE INDEX gold_outcomes_annotator_idx ON gold_outcomes (annotator_id, submitted_at);
CREATE INDEX gold_outcomes_drift_idx ON gold_outcomes (gold_pool_id, gold_pool_version)
    WHERE annotator_disagreed = TRUE;


-- =============================================================================
-- 11. adjudication_outcomes
-- =============================================================================
-- Result of a reviewer resolving multi-annotator disagreement. The reviewer
-- either picks one annotator's label, picks another's, draws their own, or
-- escalates ("the spec is the problem, not the annotators").

CREATE TYPE adjudication_verdict AS ENUM (
    'picked_annotator',   -- one of the existing labels wins; final_label_id set
    'drew_own',           -- reviewer drew a new label; final_label_id set to it
    'escalated_to_spec'   -- the disagreement reveals a spec problem; spec-drift watcher input
);

CREATE TABLE adjudication_outcomes (
    id                  UUID                  PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id             UUID                  NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    reviewer_id         UUID                  NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,

    -- Snapshot of which labels were in dispute, captured at adjudication time
    -- so the audit trail survives later edits.
    disputed_label_ids  UUID[]                NOT NULL,

    verdict             adjudication_verdict  NOT NULL,
    final_label_id      UUID                  REFERENCES labels(id) ON DELETE RESTRICT,
    -- final_label_id NULL only when verdict = 'escalated_to_spec'.
    CHECK (
        (verdict <> 'escalated_to_spec' AND final_label_id IS NOT NULL)
        OR (verdict = 'escalated_to_spec' AND final_label_id IS NULL)
    ),

    promoted_to_gold    BOOLEAN               NOT NULL DEFAULT FALSE,
    reviewer_notes      TEXT,

    -- Optional VLM-generated diff summary (Qwen2-VL / GPT-4o) shown to reviewer.
    -- Stored for the future "was the assist helpful?" analysis.
    vlm_assist          JSONB,

    decided_at          TIMESTAMPTZ           NOT NULL DEFAULT now()
);

CREATE INDEX adjudication_task_idx ON adjudication_outcomes (task_id);
CREATE INDEX adjudication_reviewer_idx ON adjudication_outcomes (reviewer_id, decided_at);


-- =============================================================================
-- 12. telemetry_events  (APPEND-ONLY)
-- =============================================================================
-- UX / canvas event stream. Separate table from label_events because the write
-- volume is 10–100x higher (viewport changes, hovers, hotkey presses) and the
-- read patterns are different (mostly analytical aggregates, not per-task
-- replay).
--
-- Partitioning: monthly RANGE partitions when volume exceeds ~5M/month.
-- For v1 a single table is fine; the partition migration is mechanical.

CREATE TYPE telemetry_event_type AS ENUM (
    'session.started',
    'session.ended',
    'task.opened',
    'task.submitted',
    'task.abandoned',
    'focus.changed',
    'viewport.changed',
    'hover.observed',
    'hotkey.used',
    'review.outcome',
    'gold.outcome',
    'object.first_click',    -- captured separately for the precision-proxy metric
    'unsure.raised'
);

CREATE TABLE telemetry_events (
    event_id        UUID                   PRIMARY KEY,    -- client-generated; idempotent
    session_id      UUID                   NOT NULL,       -- groups events into a continuous work block
    annotator_id    UUID                   NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    project_id      UUID                   REFERENCES projects(id) ON DELETE SET NULL,
    task_id         UUID                   REFERENCES tasks(id) ON DELETE SET NULL,

    event_type      telemetry_event_type   NOT NULL,
    payload         JSONB                  NOT NULL,
    schema_version  SMALLINT               NOT NULL DEFAULT 1,

    ts_client       TIMESTAMPTZ            NOT NULL,
    ts_server       TIMESTAMPTZ            NOT NULL DEFAULT now(),

    -- Same discriminator-match defence as label_events.
    CONSTRAINT telemetry_events_discriminator_match CHECK (
        payload->>'event_type' = event_type::text
    )
);

CREATE INDEX telemetry_session_idx ON telemetry_events (session_id, ts_client);
CREATE INDEX telemetry_annotator_ts_idx ON telemetry_events (annotator_id, ts_server);
CREATE INDEX telemetry_type_ts_idx ON telemetry_events (event_type, ts_server);
CREATE INDEX telemetry_task_idx ON telemetry_events (task_id) WHERE task_id IS NOT NULL;

-- Block destructive operations.
CREATE TRIGGER telemetry_events_no_update
    BEFORE UPDATE OR DELETE ON telemetry_events
    FOR EACH ROW EXECUTE FUNCTION block_append_only_mutation();


-- =============================================================================
-- Derived view: annotator_score_view
-- =============================================================================
-- Rolling Beta-posterior accuracy per annotator per project per class, derived
-- from gold_outcomes. Recomputed by query, not materialized in v1 — at the
-- scale of "thousands of gold outcomes per annotator" this is sub-second.
-- Materialize as a TABLE refreshed nightly when annotators exceed ~10k each.

CREATE OR REPLACE VIEW annotator_score_view AS
SELECT
    a.id                                  AS annotator_id,
    a.display_name,
    t.project_id,
    COUNT(*)                              AS gold_n,
    AVG(go.accuracy_score)::NUMERIC(5,4)  AS mean_accuracy,
    -- Beta(alpha, beta) posterior parameters with Jeffreys prior (0.5, 0.5).
    -- alpha = successes + 0.5; beta = failures + 0.5
    -- "Success" = accuracy_score above project iou_threshold.
    (SUM(CASE WHEN go.accuracy_score >= p.iou_threshold THEN 1 ELSE 0 END) + 0.5)::NUMERIC AS beta_alpha,
    (SUM(CASE WHEN go.accuracy_score <  p.iou_threshold THEN 1 ELSE 0 END) + 0.5)::NUMERIC AS beta_beta,
    MAX(go.submitted_at)                  AS last_gold_at
FROM annotators a
JOIN gold_outcomes go ON go.annotator_id = a.id
JOIN tasks t          ON t.id = go.task_id
JOIN projects p       ON p.id = t.project_id
WHERE go.submitted_at > now() - INTERVAL '90 days'
GROUP BY a.id, a.display_name, t.project_id, p.iou_threshold;


-- =============================================================================
-- Schema version marker
-- =============================================================================
CREATE TABLE schema_version (
    version     INT          PRIMARY KEY,
    applied_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

INSERT INTO schema_version (version) VALUES (1);


-- =============================================================================
-- Deletion semantics
-- =============================================================================
-- Projects use SOFT DELETE (UPDATE projects SET is_active=FALSE). Hard DELETE
-- on a project will fail at the first child table that contains rows, because
-- all project-scoped FKs use ON DELETE RESTRICT — chosen so:
--
--   (a) Medical audit trails (label_events, telemetry_events, gold_outcomes)
--       are retained indefinitely; append-only triggers also block UPDATE/DELETE.
--   (b) GDPR / PIPL right-to-erasure for an *annotator* uses the pseudonym
--       rotation pattern (rotate pseudonym_id; events stay but are no longer
--       attributable). NOT implemented in v1 — TODO before production.
--   (c) Test cleanup uses DROP SCHEMA public CASCADE; CREATE SCHEMA public;
--       not row-by-row DELETE.
--
-- To genuinely tear down a project's data:
--   1. Archive label_events / telemetry_events to cold storage (out of band).
--   2. Disable append-only triggers in a SECURITY DEFINER function.
--   3. DELETE rows bottom-up (events → labels → tasks → media → classes/rubrics → project).
--   4. Re-enable triggers.
-- This is a deliberate friction point. Routine cleanup is soft-delete.
-- =============================================================================
