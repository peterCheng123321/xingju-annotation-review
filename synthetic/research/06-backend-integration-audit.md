# Synthetic-Data Integration Audit — Xingju Annotation Platform

## 1. What the Schema Already Gets Right

**`proposed_labels` table** (`schema.sql:726-744`)
Structurally sound for bootstrapping synthetic pre-annotations. `model_version TEXT` accepts arbitrary versioned strings (e.g., `"controlnet-sdxl@2026-01"`), `proposals JSONB` holds `{shape, geometry, class_slug, confidence}` exactly what a generator emits, and `UNIQUE (media_id, model_version)` prevents duplicate generation runs. **Gap:** no column distinguishing "proposal generated from a real image" from "proposal IS the conditioning label — true by construction." A `label_is_conditioning BOOLEAN DEFAULT FALSE` column is needed.

**`gold_pool` with versioning** (`schema.sql:763-791`)
Composite primary key `(id, version)` + `is_active` soft-retire pattern is exactly the right shape for a frozen eval anchor. PLATFORM_PLAN.md §4 demands a locked 100%-real eval set; the existing gold_pool structure can serve this role without modification — application layer enforces no synthetic image enters a task backed by frozen gold_pool rows.

**`labels.origin` enum** (`schema.sql:622-628`)
Current values: `human`, `human_edited`, `model_accepted`, `adjudicator`. None describes "this label was generated as a conditioning input — ground truth by construction." A new enum value `synthetic_conditioning` is required so training pipelines can filter on it. `ALTER TYPE ... ADD VALUE` is additive in Postgres 16.

**`labels.prelabel_model`** (`schema.sql:651`)
`TEXT` with no format constraint beyond convention. Synthetic labels can reuse this column unchanged to record generator model and version (`"controlnet-sdxl@2026-01-15"`). No schema change needed.

**`media` DICOM fields** (`schema.sql:329-414`)
Synthetic media can reuse `dicom`, `modality`, `frame_of_reference_uid`, and `parent_series_uid` cleanly. Synthetics do NOT have a real DICOM frame of reference — leave `frame_of_reference_uid` NULL. The `enforce_for_uid_project_scope` trigger fires only when the field is non-NULL, so synthetic media with NULL skips the tenant-isolation check entirely — correct behavior with zero modification.

**PHI scan, signed-URL ban, pixel-PHI gate.** Synthetic images have no PHI by definition, but `enforce_task_integrity` requires `m_de_identified = TRUE` and `m_phi_status IN ('clean', 'redacted')`. For synthetic this is semantically correct but never guaranteed unless the generation worker sets them at insert time. Better: a new `media.is_synthetic BOOLEAN` column that allows the scan worker to fast-path to `'clean'` without running OCR.

---

## 2. What's Missing — Concrete Schema Additions

### 2a. `media.is_synthetic` and `media.synthetic_batch_id`

```sql
ALTER TABLE media
    ADD COLUMN is_synthetic        BOOLEAN  NOT NULL DEFAULT FALSE,
    ADD COLUMN synthetic_batch_id  UUID     REFERENCES synthetic_batches(id) ON DELETE RESTRICT;

CREATE INDEX media_synthetic_idx ON media (synthetic_batch_id)
    WHERE is_synthetic = TRUE;
```

When `is_synthetic = TRUE`, the pixel-PHI scan worker skips OCR and directly sets `pixel_phi_status = 'clean'`.

### 2b. `synthetic_batches` table

```sql
CREATE TYPE synth_batch_status AS ENUM (
    'queued', 'generating', 'verifying', 'spot_check', 'eval_pending',
    'admitted', 'quarantined', 'cancelled'
);

CREATE TYPE synth_conditioning_source AS ENUM (
    'real_masks', 'gold_pool', 'public_atlas', 'text_prompt'
);

CREATE TABLE synthetic_batches (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    triggered_by          UUID NOT NULL REFERENCES annotators(id) ON DELETE RESTRICT,
    triggered_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

    generator_model       TEXT NOT NULL,    -- "controlnet-sdxl@2026-01-15"
    generator_version     TEXT NOT NULL,    -- semantic version of generator codebase
    seed                  BIGINT,            -- NULL = random
    prompt_template       TEXT,

    conditioning_source   synth_conditioning_source NOT NULL,
    conditioning_media_ids JSONB,            -- if real_masks
    public_atlas_ref      TEXT,              -- if public_atlas

    target_count_per_class JSONB NOT NULL DEFAULT '{}'::jsonb,
    target_total          INT   NOT NULL CHECK (target_total > 0),

    generated_count       INT,
    accepted_count        INT,
    human_review_count    INT,
    rejected_count        INT,

    status                synth_batch_status NOT NULL DEFAULT 'queued',
    status_updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    status_reason         TEXT,

    memorization_check_run        BOOLEAN NOT NULL DEFAULT FALSE,
    memorization_check_flagged_n  INT,
    memorization_check_run_at     TIMESTAMPTZ,

    notes                 TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 2c. `synthetic_outcomes` table (four-gate results)

```sql
CREATE TABLE synthetic_outcomes (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id              UUID NOT NULL REFERENCES synthetic_batches(id) ON DELETE CASCADE,

    real_map_baseline     NUMERIC(6,4),
    real_map_with_synth   NUMERIC(6,4),
    gate1_pass            BOOLEAN,

    per_class_map         JSONB,
    gate2_pass            BOOLEAN,

    spot_check_n          INT,
    spot_check_pass_n     INT,
    gate3_pass            BOOLEAN,

    clip_spread_real      NUMERIC(8,6),
    clip_spread_synth     NUMERIC(8,6),
    clip_spread_threshold NUMERIC(8,6),
    gate4_pass            BOOLEAN,

    all_gates_pass        BOOLEAN GENERATED ALWAYS AS (
        gate1_pass AND gate2_pass AND gate3_pass AND gate4_pass
    ) STORED,

    eval_model_version    TEXT,
    evaluated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    evaluated_by          UUID REFERENCES annotators(id) ON DELETE SET NULL
);
```

### 2d. `labels.origin` enum addition

```sql
ALTER TYPE label_origin ADD VALUE 'synthetic_conditioning' AFTER 'adjudicator';
```

Means: this label was the conditioning input that constrained the generator; ground truth by construction; never feeds annotator-quality scorer.

### 2e. `proposed_labels` flag conditioning labels

```sql
ALTER TABLE proposed_labels
    ADD COLUMN label_is_conditioning BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN synthetic_batch_id    UUID    REFERENCES synthetic_batches(id) ON DELETE SET NULL;
```

### 2f. Provenance chain for conditioning sources

Handled by `synthetic_batches.conditioning_media_ids` (JSONB array of media IDs for real_masks case), `public_atlas_ref` and `prompt_template`. No separate table needed.

### 2g. Training-set composition tracking

```sql
CREATE TABLE training_runs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    model_version     TEXT NOT NULL UNIQUE,
    base_model        TEXT NOT NULL,
    triggered_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    triggered_by      UUID REFERENCES annotators(id) ON DELETE SET NULL,

    real_label_count  INT,
    real_media_ids    JSONB,

    synthetic_batch_ids JSONB,
    synthetic_label_count INT,

    real_loss_weight  NUMERIC(4,2) NOT NULL DEFAULT 1.5,
    synth_loss_weight NUMERIC(4,2) NOT NULL DEFAULT 1.0,

    outcome_batch_id  UUID REFERENCES synthetic_outcomes(id) ON DELETE SET NULL,
    status            TEXT NOT NULL DEFAULT 'pending',
    completed_at      TIMESTAMPTZ
);
```

---

## 3. What's Missing — API Endpoints

`api/main.py:26` currently mounts only `events_router`. Add `api/synthetic.py` with router prefix `/v1/synthetic`:

- `POST /v1/synthetic/batches` — admin-only. Body: project_id, generator_model, seed, conditioning_source, target_count_per_class, prompt_template. Writes to `synthetic_batches` with status `queued`, enqueues job to Redis Streams. Returns batch_id.
- `GET /v1/synthetic/batches/{id}/status` — polls `synthetic_batches.status` + counts. Pure read. Cache 5s.
- `POST /v1/synthetic/spot-check/{batch_id}` — body: `{sample_ids: [UUID], outcomes: [{media_id, pass: bool, notes: str}]}`. Writes spot-check pass/fail counts. Transitions batch to `eval_pending` when complete.
- `GET /v1/synthetic/batches/{id}/audit` — full provenance join: batch + conditioning_media metadata + outcomes + per-gate detail. Required for regulatory disclosure.
- `GET /v1/synthetic/batches` with `project_id` filter and status pagination.

---

## 4. What's Missing — Worker Architecture

Schema comment at `schema.sql:15-18` states intent: "Annotator queue → Redis Streams. SAM image embeddings → Redis cache." Synthetic pipeline should follow same pattern.

Four worker processes:

**Generator worker** — subscribes to stream `synth:generate`. On message: pulls conditioning masks from Postgres, runs ControlNet-SDXL / MAISI, writes images to S3, inserts `media` rows with `is_synthetic = TRUE` and `synthetic_batch_id`. Publishes to `synth:verify`. Separate process (GPU-bound).

**Verifier worker** — subscribes to `synth:verify`. Per synthetic media: runs Grounded-SAM 2 / MedSAM-2, compares output to conditioning label (IoU threshold), classifies each image as ACCEPT / HUMAN_REVIEW / REJECT. Writes `proposed_labels`. Updates `synthetic_batches.accepted_count`. Publishes to `synth:memcheck`.

**Memorization-check worker** — subscribes to `synth:memcheck`. Nearest-neighbor LPIPS / RadDINO-feature distance from each synthetic image to real training set (FAISS index on Redis embedding cache). Flag any below threshold. Sets batch status to `spot_check`.

**Eval worker** — triggered after spot-check passes. Short fine-tune run with the synthetic images, evaluates on frozen gold_pool eval set, writes four gate results.

Inter-worker comms: Redis Streams with consumer groups. Do NOT use Postgres LISTEN/NOTIFY for generator/verifier handoffs — high-latency GPU jobs need durable replay.

---

## 5. Interaction with the 4 Existing Triggers

**`enforce_task_integrity`** (`schema.sql:489-537`)
Checks `m_de_identified = TRUE` and `m_phi_status IN ('clean', 'redacted')` — semantically correct for synthetic but never guaranteed unless generator worker sets them explicitly at insert. **Fix:** generator worker must write `de_identified = TRUE, pixel_phi_status = 'clean', pixel_phi_scanned_at = now()` when inserting synthetic `media` rows. No trigger change.

**`block_append_only_mutation`** (`schema.sql:598-606`)
Synthetic-data audit events (batch status, gate results) should NOT go through `label_events`. They belong in `synthetic_batches` and `synthetic_outcomes` — normal mutable rows. The audit trail is `status` + `status_updated_at` progression, not an event log. **Exception:** spot-check reviewer decisions should be append-only in a new `synth_spot_check_events` table (same pattern as `label_events`) so reviewer decision is immutable.

**`enforce_for_uid_project_scope`** (`schema.sql:392-410`)
Synthetic media with `frame_of_reference_uid = NULL` bypasses this trigger (line 395). Correct — no change.

**`media_for_uid_scope`** trigger calling the above. No change.

---

## 6. Schema Migration Plan (Dependency Order)

All changes are additive-only.

| Step | Change | Size | Breaking? |
|------|--------|------|-----------|
| 1 | `ALTER TYPE label_origin ADD VALUE 'synthetic_conditioning'` | Tiny | No — enum addition |
| 2 | `CREATE TYPE synth_batch_status, synth_conditioning_source` | Tiny | No |
| 3 | `CREATE TABLE synthetic_batches` | Small | No |
| 4 | `ALTER TABLE media ADD COLUMN is_synthetic, synthetic_batch_id` | Small | No |
| 5 | `ALTER TABLE proposed_labels ADD COLUMN label_is_conditioning, synthetic_batch_id` | Small | No |
| 6 | `CREATE TABLE synthetic_outcomes` | Small | No |
| 7 | `CREATE TABLE training_runs` | Small | No |
| 8 | `CREATE TABLE synth_spot_check_events` (append-only) | Small | No |
| 9 | `INSERT INTO schema_version (version) VALUES (2)` | Tiny | No |
| 10 | Add `SyntheticBatch`, `SyntheticOutcome`, `TrainingRun` Pydantic models | Medium | No |
| 11 | Add `api/synthetic.py` router, mount in `main.py` | Medium | No |

Steps 1–9 run in a single migration transaction. The enum addition (step 1) requires updating `LabelOrigin` Pydantic enum **first** (to include `synthetic_conditioning = "synthetic_conditioning"`), otherwise the `label_events_discriminator_match` CHECK will reject. No breaking change for existing clients.

---

## 7. Pre-Data-State: Surrogate Gates

The four-gate pipeline requires held-out real mAP baseline (Gate 1) and per-class real mAP baseline (Gate 2). Neither exists yet.

**Surrogate gates:**

1. **Foundation-model agreement.** Run two independent VLMs (Grounded-SAM 2 + MedSAM-2) on each synthetic image, measure cross-model IoU on classes of interest. Mean cross-IoU > 0.75 per class. Weaker than held-out real eval but honest about what it measures.
2. **Public-dataset eval split.** For CT/MR there are public datasets with expert labels (TotalSegmentator for CT segmentation, BraTS for brain MR). Evaluate on frozen public splits with known baselines.

**Backend support to make the transition seamless:**

`synthetic_outcomes` stores all four gate results independently. Gates 1 and 2 can be NULL while Gates 3 and 4 are populated. `all_gates_pass` generated column returns NULL (not FALSE) when any component is NULL in Postgres — meaning a batch with only Gate 3 and Gate 4 never becomes `all_gates_pass = TRUE`. Correct conservative behavior.

The transition is seamless: when real labels accumulate and a baseline model is trained, the eval worker writes `real_map_baseline` to future `synthetic_outcomes` rows. Historical rows stay with NULL gate results and remain quarantined.

---

## 8. Reusing What's Already Built

**Append-only event log pattern.** Synthetic batch operations should NOT follow event-log pattern for operational state (status transitions, counts). These are mutable operational records. Exception: spot-check reviewer decisions — append-only in `synth_spot_check_events` table because reviewer judgment is an attestation. Use the same `event_id UUID PRIMARY KEY` + `ON CONFLICT DO NOTHING` idempotency pattern from `events.py:37-43`.

**Pseudonym rotation / erasure function** (`schema.sql:203-248`). Does not apply to synthetic media. Synthetic images contain no PHI. The `triggered_by UUID` in `synthetic_batches` references an annotator but is not erased on departure — it becomes a dangling reference to a now-erased annotator record (whose identity fields have been replaced).

**Rubric registry** (`schema.sql:294-318`). Synthetic labels absolutely can and should conform to rubrics. `labels.rubric_id` FK and `labels.protocol_version` snapshot work identically for synthetic-conditioning labels. The `labels_geometry_shape_match` CHECK applies equally. **The generator worker should look up the project's `is_default = TRUE` rubric and write `rubric_id` into synthetic labels.**

---

## Essential Files

- `/Users/peter/Downloads/project/projects/backend/db/schema.sql` — all 14 tables
- `/Users/peter/Downloads/project/projects/backend/api/models.py` — `LabelOrigin` (line 78), `MediaCreate`/`MediaRead` (lines 406-455), `ProposedLabelCreate` (line 641), `GoldPoolCreate` (line 666)
- `/Users/peter/Downloads/project/projects/backend/api/events.py` — the idempotency pattern (lines 37-43, 91-127) that `synth_spot_check_events` should replicate
- `/Users/peter/Downloads/project/projects/backend/api/main.py` — line 26 is where the synthetic router gets mounted
- `/Users/peter/Downloads/project/projects/PLATFORM_PLAN.md` — §4 (eight requirements), §3 Phase 4 (four gates), Flow F (admin-triggered generation)
