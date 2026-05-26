# Platform Plan — Medical Image Annotation, Accuracy & Synthetic Data

**Product:** 星聚 (Xingju) — a medical-imaging annotation platform that captures the
right data from day one, drives annotator accuracy with closed-loop quality
infrastructure, and graduates into synthetic-data generation only once it has
earned the right to.

**Scope:** CV annotation of medical images — bounding box, polygon, mask, and
keypoint — across CT (priority modality), MR, CXR, mammography (MG), ultrasound
(US), and pathology WSI. 3D volumetric media is in scope at the data layer
(`media.depth_slices`, `tasks.slice_indices`) and at the UI layer from Phase 2.

**Priorities, in strict order:** `accuracy → robustness → speed → synthetic data`.
Every trade-off in this document resolves in that order. Speed is never bought
with accuracy; synthetic data never ships before robustness is proven.

---

## How to read this document

1. **§0 Status** — what already exists in the repo, so the plan is not aspirational fiction.
2. **§1 Locked decisions** — the Phase-0 calls, now made. Plus the few still open, each with a recommendation and an owner.
3. **§2 Success-criteria framework** — how every phase is judged. No phase is "done" on vibes.
4. **§3 Phases 0–5** — each with Goal, Workstreams, and **Exit Criteria** (numeric, checkable, owned).
5. **§4–§7** — the four priority dimensions in depth: Accuracy, Robustness, Speed, Security/PHI.
6. **§8–§11** — Data collection, Model catalog, Synthetic data, Budget & staffing.
7. **§12 Risk register.** **§13 User flows.** **§14 Open decisions.**

A phase **may not start** until the previous phase's Exit Criteria are signed off
by the named owner. Exit Criteria are the contract.

---

## §0 — Current status (as of this revision)

This is not a greenfield plan. The following already exist in the repo and the
plan is written around them:

| Area | State | Location |
|---|---|---|
| **Database schema** | `v0.1` live — 12 tables, append-only event logs, per-annotator label rows, PHI gates, medical rubrics (BI-RADS/RECIST/BraTS), gold pool, adjudication, erasure function | `backend/db/schema.sql` |
| **Event ingest API** | `POST /v1/events/{label,telemetry}` — idempotent, per-event transactions, Pydantic discriminated unions | `backend/api/events.py`, `models.py` |
| **Backend tests** | `pytest` suite on event ingest | `backend/tests/` |
| **Synthetic research** | Six completed research streams + a synthesis with five load-bearing decisions | `synthetic/` |
| **Frontend** | `index.html` — a static prototype/mockup. **Captures no data.** Canvas is non-functional. | `index.html` |

**Implication:** Phase 0's hardest decision — label storage shape — is **already
made and frozen** (`schema_version = 1`). Phase 1 is partially de-risked: the
data contract exists. What does *not* exist is a working canvas, model serving,
the queue, or any of the quality/AL/drift machinery. The frontend is a
throwaway prototype and will be rewritten.

---

## §1 — Locked decisions (Phase 0, resolved)

The previous revision listed these as "decide this week" and *also* as open
questions, then assumed answers anyway. They are now decided. Evidence and
rationale below.

### 1.1 Domain — **Medical imaging, CT-priority** `LOCKED`

The synthetic research corpus (`synthetic/00-SYNTHESIS.md` and its six reports)
is entirely medical: MAISI, MedSAM-2, TotalSegmentator, Hounsfield-unit
calibration, BI-RADS/RECIST rubrics, DICOM metadata, pixel-PHI scanning. The
schema encodes `reader_paradigm`, `blinding_mode`, `ai_assist_mode`, and a
`pixel_phi_status` enum. The domain is medical imaging; CT is the lead modality.
This decision drives the default pre-annotation model (MedSAM-2 / Grounded-SAM),
the regulatory posture (§7), and the synthetic pipeline (§10).

### 1.2 Build vs. fork CVAT — **Build from scratch** `LOCKED`

A bespoke Postgres schema with append-only event logs, medical rubrics, and PHI
gates already exists. CVAT's data model collapses per-annotator labels and has
no telemetry event log — adopting it would mean discarding the one schema
decision that cannot be retrofitted (§1.3). Build-from-scratch is confirmed by
the work already done. Cost accepted: ~6–8 weeks slower than a fork.

### 1.3 Label storage shape — **Event log + per-annotator rows** `LOCKED & FROZEN`

`label_events` is append-only and immutable (enforced by DB trigger
`block_append_only_mutation`). `labels` is a *projection*, one row per
`(task, annotator, object)`, **never collapsed**. Aggregation (Dawid-Skene,
consensus) is a read-time operation that never overwrites source rows. This is
`schema_version = 1` and is the contract for everything downstream. The
**load-bearing shape** — append-only event log, per-annotator rows that are never
collapsed, projection-on-read — is frozen; changing *that* is not a migration but
a rebuild. *Additive* migrations (new tables, nullable columns, enum values)
remain possible and are expected — Phase 4 needs exactly that (§10). The shape is
frozen, not the column count.

### 1.4 Compute footprint — **1× H100-class for serving, decided** `LOCKED`

v1 needs one H100-equivalent for SAM/MedSAM serving plus ~50 GPU-hours/month for
active-learning retraining. Synthetic generation (Phase 4) adds 50–200
GPU-hours per batch. The *provider* is still open (§1.6).

### 1.5 Still open — **Annotator pool model** `DECISION NEEDED — owner: Product lead`

For medical imaging, annotation requires qualified clinical readers
(radiologists, residents, trained technicians). A general crowdsourcing
marketplace **does not work** for diagnostic labels. **Recommendation: in-house
or contracted clinical-reader pool**, with a tiered junior→senior→adjudicator
paradigm (`reader_paradigm = 'tiered_jr_sr_adj'`). This drives auth, telemetry
consent boundaries (§7), and cost (§11). **Must be confirmed before Phase 1
week 1** because it changes the onboarding flow and the budget.

### 1.6 Still open — **Compute provider** `DECISION NEEDED — owner: Eng lead`

Lambda / Together / Modal / RunPod / on-prem. Drives whether the embedding
warmer is economical (it needs cheap, always-on GPU). **Recommendation:** a
reserved-instance provider for the always-on SAM server, burst capacity for
retraining. Confirm before Phase 1 week 3 (when model serving stands up).

---

## §2 — Success-criteria framework

Every phase below has **Exit Criteria**: a numbered list of conditions, each
either a measured number against a threshold or a verified binary fact. Rules:

- **Measured, not asserted.** "Embedding cache works" is not a criterion;
  "embedding cache hit rate ≥ 90%, measured over 7 consecutive days on a live
  pilot project" is.
- **Owned.** Each phase has one accountable owner who signs off.
- **Gated.** The next phase does not start until sign-off. No partial credit.
- **Instrumented.** If a criterion cannot be measured with the telemetry we
  already collect, building that measurement is part of the phase.

Three program-level criteria hold across all phases:

| # | Program criterion | Threshold |
|---|---|---|
| P1 | **Zero silent label loss.** Every `object.created`/`object.edited` event is durably persisted or surfaced to the client for retry. | 0 lost events; verified by replay audit each phase |
| P2 | **Zero PHI leak.** No task is ever served on media that has not cleared the pixel-PHI scan. | 0 tasks on `pixel_phi_status NOT IN ('clean','redacted')`; DB trigger `enforce_task_integrity` enforces |
| P3 | **Replayability.** Any accuracy number can be reconstructed from the event log + the `gold_pool` version in force at the time. | Spot-audit passes each phase |

---

## §3 — The phased plan

### Phase 0 — Decisions & funding `(this week)`
**Owner:** Founder / Product lead.

**Workstreams**
- Confirm §1.5 (annotator pool) and §1.6 (compute provider).
- Approve the §11 budget and staffing plan.
- Stand up the pilot-project definition: which modality, which class taxonomy,
  which clinical partner supplies de-identified media.

**Exit Criteria**
1. §1.5 and §1.6 decided and recorded in a signed decision log.
2. Budget approved with a named figure for engineering, compute, and clinical-reader labor (§11).
3. Staffing plan approved; at least the Phase-1 critical roles (§11) have named owners or reqs open.
4. One pilot project scoped: modality, ~10-class taxonomy drafted, a source of ≥ 5,000 de-identified images identified with a written license/DUA confirming commercial-use rights.

---

### Phase 1 — v1 build floor `(weeks 1–12)`
**Owner:** Eng lead.
**Goal:** a credible labeling platform that captures the right data from the
first click and lets a clinical reader label a real pilot project end-to-end.

**Workstreams**
- **Backend:** Postgres (schema v1, exists) + S3/MinIO object store + Redis
  Streams queue + WebSocket task channel. Queue producer implementing pull-based
  leasing (`tasks.reserved_until`).
- **Canvas (full rewrite — `index.html` is discarded):** Konva or Fabric canvas;
  bbox, polygon, mask-brush, keypoint tools; pan/zoom; tile-pyramid rendering for
  >4K media; multi-slice scroll for 3D.
- **Model serving:** MedSAM-2 / SAM 2 click-to-segment with hover-preview;
  image-encoder embeddings cached in Redis; 2-task prefetch.
- **Hotkeys:** 1–9 class select, WASD pan, Enter submit, `\` skip-with-reason,
  `U` unsure-with-reason, `H` peek/hide overlay.
- **Resilience:** IndexedDB autosave + draft-restore; optimistic submit with
  async server reconciliation.
- **Accuracy infra:** gold-task injection at the project `gold_injection_rate`
  (default 0.10); automatic `gold_outcomes` computation (Dice/IoU/HD95);
  non-blocking diff overlay; adjudication queue as a filtered task view;
  incremental Dawid-Skene quality scorer feeding `annotator_score_view`.
- **Admin dashboard:** the 8 core metrics (§4.3) on live pilot data.

**Exit Criteria**
1. **Event capture complete:** all 9 `label_event_type` and all 13
   `telemetry_event_type` values are emitted by the canvas and land in the DB;
   a replay test reconstructs a task's full label state from `label_events` alone.
2. **Canvas functional:** a clinical reader draws bbox, polygon, and mask labels;
   MedSAM-2 click-to-segment produces a mask in **p95 ≤ 80 ms** (embedding cached).
3. **Embedding cache hit rate ≥ 90%**, measured over 7 consecutive days of pilot use.
4. **Pilot completed:** ≥ 2,000 pilot images labeled end-to-end by ≥ 3 clinical readers.
5. **Accuracy baseline established:** mean gold Dice ≥ **0.80** on segmentation
   gold and mean IoU ≥ **0.85** on bbox gold across production-graduated readers
   (this number becomes the §4 baseline for all later phases).
6. **Quality scorer live:** `annotator_score_view` returns a Beta posterior per
   reader/project/class; the admin dashboard renders all 8 metrics on real data.
7. **Adjudication works:** a multi-reader disagreement above `iou_threshold` is
   routed, resolved, and recorded in `adjudication_outcomes`.
8. **No data loss under failure:** killing the browser tab mid-task and reopening
   restores the draft within 1 task; program criterion P1 audit passes.
9. **API availability ≥ 99.0%** over the pilot window.

---

### Phase 2 — Pre-annotation & active learning `(weeks 12–20)`
**Owner:** ML lead.
**Goal:** the model does the first pass; humans correct. Throughput multiplies.

**Workstreams**
- Grounded-SAM 2 / MedSAM-2 pre-annotation worker on image ingest; output stored
  in `proposed_labels` with `model_version`.
- Canvas renders proposals as faded overlays governed by the project
  `ai_assist_mode` (default `sequential_after_first_read` — the AI is revealed
  only *after* the reader's initial read, to limit automation bias; see §7).
- Headline metric: **corrections-per-image** and **prelabel acceptance rate**.
- Ensemble of ≥ 3 small specialist models per high-volume class, trained on
  accumulated real labels; produces a per-image variance score.
- Active-learning sampler bumps high-variance unlabeled images to the queue front
  via `tasks.priority` + `bumped_by_model`.

**Exit Criteria**
1. Pre-annotation worker runs on **100%** of ingested pilot media; ingest→proposal
   latency **p95 ≤ 60 s**.
2. **Prelabel acceptance rate ≥ 70%** (proposal accepted with edit ≤ 5 px or
   ≤ 0.05 Dice change), measured over ≥ 1,000 images.
3. **Throughput ≥ 2.5×** the Phase-1 manual baseline on the same common-class set
   (measured as labeled-objects/hour on matched tasks).
4. **Accuracy did not regress:** gold Dice/IoU ≥ the Phase-1 baseline (criterion
   1.5) — pre-annotation must not drag accuracy down.
5. Ensemble trained for every class with ≥ 200 accumulated labels; variance score
   produced for every unlabeled pilot image.
6. **Sampler proven informative:** AL-selected images show ≥ **1.5×** the
   human-correction rate of randomly-selected images (evidence the sampler picks
   genuinely informative items, not noise).

---

### Phase 3 — Spec-drift loop `(weeks 20–30)`
**Owner:** Product lead + ML lead.
**Goal:** detect when the annotation guideline and the annotators' mental models
diverge — before it silently corrupts the dataset. *No commercial platform ships
this; it is the differentiator.*

**Workstreams**
- Weekly cron: pairwise Dice among the stable reader pool (≥ 100 labels in the
  last 30 days), EWMA-smoothed per class.
- Drift-alert UI card; the `gold_outcomes.annotator_disagreed` signal (the "I
  disagree with the reference" button) feeds the same watcher.
- Guideline-change workflow: updated `guideline_version` triggers a next-login
  banner, a "what changed" diff view, and auto-injected recalibration gold tasks.
- Taxonomy-migration tooling (§4.4): audit-logged class merge/split/deprecate as
  explicit admin actions, with the dashboard marking the change boundary.

**Exit Criteria**
1. Spec-drift watcher runs weekly; per-class pairwise-Dice EWMA is visible on the
   admin dashboard.
2. **Detection validated:** an artificially injected drift (one class's gold
   deliberately degraded) raises an alert within **one cron cycle** — proven by test.
3. **False-alarm rate acceptable:** ≤ 1 false drift alert over 8 consecutive
   weeks of stable-pool operation.
4. Guideline-change → banner → recalibration-gold pipeline works end-to-end,
   verified on the pilot project.
5. At least one real or injected drift is caught, routed to a guideline update,
   and shown to recover (post-recalibration pairwise Dice returns to baseline).

---

### Phase 4 — Synthetic data `(months 8–12)`
**Owner:** ML lead.
**Goal:** generate synthetic medical images that *measurably improve* a real
model — without contaminating the real eval set or triggering model collapse.
Gated on Phases 1–3 being live. See `synthetic/00-SYNTHESIS.md` for the stack.

**Prerequisites (all eight, none skippable — see §10).**

**Workstreams**
- Generator stack per `synthetic/00-SYNTHESIS.md`: MONAI Generative + MAISI for
  CT, ControlNet-SDXL + medical LoRAs for 2D modalities.
- Synthetic label verifier: Grounded-SAM 2 / MedSAM-2 re-labels every generated
  image; mismatches dropped or routed to the Phase-1 adjudication queue.
- Schema migration: additive only — 2 new tables, 3 new columns, 1 enum value
  (`provenance: synthetic_v{N}`), per the backend integration audit.
- Six-metric evaluation panel (`synthetic/00-SYNTHESIS.md §3`).

**Exit Criteria**
1. **Frozen real eval set exists:** ≥ **500 human-verified images per target
   class**, locked, with a written guarantee that no synthetic image can enter it
   (audited).
2. **Per-class real baseline recorded:** known mAP / mask-AP on the eval set with
   the current production model.
3. The six-metric eval panel runs on every generator release; **real-vs-synthetic
   detector AUC < 0.65** and **memorization NN-distance above the reject threshold**.
4. **Four-gate pipeline live and enforced** — a batch is quarantined automatically
   if any gate fails:
   - (a) held-out real mAP ≥ baseline + 1.0;
   - (b) no per-class real mAP regresses > 2.0;
   - (c) ≥ 90% human spot-check pass on 100 random synthetic samples;
   - (d) generated-set CLIP-embedding spread ≥ the diversity threshold.
5. **At least one synthetic batch passes all four gates** and is promoted to the
   training set, with the eval improvement recorded.

---

### Phase 5 — Closed loop `(month 12+)`
**Owner:** ML lead.
**Goal:** synthetic batches feed training; trained models feed pre-annotation;
cheaper pre-annotation funds more gold; better gold sharpens the verifier.

**Workstreams**
- Wire the loop: training → pre-annotation worker → cost saving → gold budget.
- Enforce golden-ratio weighting (real ≈ 0.618 when real and synthetic volumes
  are comparable) in the training loop.

**Exit Criteria**
1. One full loop cycle completes: a model trained with synthetic data ships to the
   pre-annotation worker and **improves measured prelabel acceptance rate** vs. the
   prior model, on the frozen eval set.
2. **No recursive degradation:** the loop never runs generator → trainer →
   generator without fresh real data and human verification at every cycle;
   enforced by a pipeline guard, not a convention.
3. Eval-set contamination audit passes: 0 synthetic images in the frozen real
   eval set.

---

## §4 — Accuracy (priority #1)

Accuracy is priority #1 and therefore gets the most concrete targets in this
document. "Accurate" means: a label, once committed, matches what a qualified
senior reader would have drawn — and we can *prove* it.

### 4.1 Accuracy budget — the targets

| Metric | Target | Where measured |
|---|---|---|
| Onboarding gate | ≥ **85%** rolling gold accuracy over the last 20 gold tasks (within the first 50, all-gold) before release to production | `annotators.onboarding_passed`; gate logic |
| Production gold accuracy | mean Dice ≥ **0.85** (segmentation) / IoU ≥ **0.90** (bbox) per graduated reader | `gold_outcomes` |
| Inter-reader agreement | pairwise Dice ≥ **0.80** per class within the stable pool | spec-drift watcher |
| Adjudication overturn rate | < **8%** of submitted labels overturned at review | `adjudication_outcomes` |
| Boundary quality (segmentation) | HD95 reported alongside Dice; clinically-reviewed per class | `gold_outcomes.overall_hd95_mm` |
| Quality-scorer flag | reader flagged when `P(accuracy < project iou_threshold) > 0.5` under the Beta posterior | `annotator_score_view` |

Medical practice measures segmentation with **Dice + HD95 + ASSD/NSD**, not IoU
alone — boundary error matters clinically. The schema's `gold_outcomes` already
stores all of these; the scorer must populate them.

### 4.2 Accuracy mechanisms

- **Gold tasks** at `gold_injection_rate` (default 0.10), visually indistinguishable.
- **Overlap consensus** at `overlap_rate` (default 0.15) with `overlap_annotator_n`
  (default 3) — one media → N tasks, N independent labels, Dawid-Skene aggregation.
- **Reader paradigm** per project: `single`, `double_with_arbitration`,
  `tiered_jr_sr_adj`, or `panel_consensus`. Diagnostic projects default to tiered.
- **The `U` (unsure) key** routes uncertain labels to overlap + the drift watcher
  instead of letting readers fall back to base-rate guessing.
- **Sequential AI disclosure** (`ai_assist_mode`) — see §7.

### 4.3 The 8 admin-dashboard metrics
Gold accuracy · peer-IoU/Dice · adjudication overturn rate · active objects/hour ·
fatigue curve (accuracy vs. session minute) · model-disagreement-net-of-overturn ·
edit-shape signature · zoom-coverage rate.

### 4.4 Taxonomy evolution & label remapping

The spec-drift loop (§3 Phase 3) *guarantees* the class taxonomy changes
mid-project — a class gets merged, split, deprecated, or renamed. `guideline_version`
snapshots the *prose* of the spec, but it does **not** remap `class_id` across the
millions of rows in `labels`. That is a migration, and it needs a policy:

- **Rename / re-describe** — same `classes.id`, edit `display_name`/`description`,
  bump `projects.guideline_version`. No label rewrite. The cheapest case.
- **Deprecate** — `classes.is_active = FALSE`. Existing labels keep the old
  `class_id` (it is `ON DELETE RESTRICT` — the row is never deleted); the class
  just stops being offered for new labels.
- **Split** (one class → two) — create the two new `classes` rows; existing labels
  of the old class are **not auto-rewritten** (the platform cannot know which
  child each belongs to). They are routed back through adjudication as a
  re-labeling batch, or retired from the training set. Never guess the mapping.
- **Merge** (two classes → one) — create the merged class; old labels are remapped
  by an explicit, logged admin migration (a recorded `label_events` batch, never a
  raw `UPDATE`), preserving the per-annotator row identity.
- **Accuracy comparability** — any taxonomy change **invalidates per-annotator
  accuracy comparisons across the change boundary**, exactly as the schema already
  says for `gold_injection_rate`/`overlap_rate`. The dashboard must mark the
  change boundary so trend lines are not read across it.

**Rule:** a class merge/split/deprecation is an explicit, audit-logged admin
action — never an ambient consequence of editing a guideline. *Owner: Product
lead. The migration tooling for split/merge is a Phase 3 deliverable* (the phase
that first makes taxonomy change routine).

---

## §5 — Robustness (priority #2)

Robustness is priority #2 and previously had no section at all. It does now.
Robustness = the system degrades gracefully and never loses data.

### 5.1 Service-level objectives (v1)

| SLO | Target |
|---|---|
| API availability | ≥ 99.5% monthly (Phase 1 pilot: ≥ 99.0%) |
| Event ingest durability | 100% — no accepted event ever lost |
| Label-draft loss on client crash | 0 — IndexedDB restore within 1 task |
| SAM-serving outage recovery | < 60 s to degraded mode; 0 tasks lost |
| Queue double-assignment | 0 — lease via `reserved_until` + atomic claim |

### 5.2 Failure modes and required handling

| Failure | Required behavior |
|---|---|
| SAM/MedSAM server down | Canvas falls back to manual tools; a banner says "AI assist offline"; no task is blocked; embeddings retried on recovery |
| Embedding cache miss | Synchronous encoder pass with a visible spinner; task still completable |
| Event-ingest rejection (FK/CHECK/trigger) | Event lands in a `rejected` set with a reason; the **rest of the batch proceeds** (per-event transactions, already implemented); client is notified |
| WebSocket drop | Auto-reconnect with backoff; counters resync on reconnect; submit path falls back to HTTP |
| Optimistic submit fails server reconciliation | Client is notified, the task is re-queued, the local draft is preserved |
| Object-store unavailable at ingest | Media stays `tile_pyramid_ready = FALSE`; no task is created; retried |
| Bad/abusive annotator | Quality scorer flags low Beta posterior; fraud signals (low edit count, no zoom on small-object tasks, low hover) surface on the dashboard |

### 5.3 Robustness exit gate
Robustness handling for §5.2 rows relevant to Phase 1 (SAM outage, ingest
rejection, WebSocket drop, optimistic-submit failure, client crash) is **part of
Phase 1 Exit Criteria 8** and must be demonstrated by fault injection, not
assumed.

---

## §6 — Speed (priority #3)

Speed matters, but only after accuracy and robustness. Targets:

### 6.1 Latency budget (per labeled image)

| Step | Naive | Target | How |
|---|---|---|---|
| Image fetch + decode | 400–1200 ms | < 100 ms perceived | Prefetch next 2 tasks |
| MedSAM/SAM image-encoder pass | 60–120 ms | 0 ms perceived | Background warmer before task open; embedding cached by image hash |
| Click → mask | 20–40 ms | unchanged | Fast once embeddings cached |
| Pre-annotation overlay | 300–800 ms | 0 ms perceived | Worker runs at ingest; result in DB before queue serves it |
| Submit → next image | 500–2000 ms | < 100 ms perceived | Optimistic submit; async reconcile |
| Tool/class pick | 800–1500 ms (mouse) | ~50 ms | Hotkey-first UX |

### 6.2 Throughput multipliers (compounding)
Pre-annotation correct out-of-box (3–5× on common classes) · SAM
hover-preview-before-commit (5–10× on segmentation) · hotkey nav (~2× on
>3-class projects) · auto-advance + 2-task prefetch · optimistic submit · warm
embedding cache.

### 6.3 Speed levers we pay for
Embedding-cache warmer (hit-rate target > 95% steady-state) · WebSocket task
channel · WebGL canvas above ~1000 polygons · pyramidal image tiling above 4K
(schema: `media.tile_levels`, `tile_size_px`) · CDN-fronted static assets ·
per-reader preference cache.

### 6.4 Speed levers we do NOT pay for in v1
Server-side canvas rendering · multi-region model-server replicas · WASM SAM in
the browser (revisit when SAM 2/3 WASM matures).

---

## §7 — Security, PHI & regulatory

Medical imaging means PHI. This is a hard constraint, not a feature.

### 7.1 PHI handling (already in the schema)
- **Tag-level de-identification** asserted by the uploader (`media.de_identified`).
- **Pixel-level PHI scan** for burned-in text — `media.pixel_phi_status`; a task
  **cannot be created** until status is `clean` or `redacted` (DB trigger
  `enforce_task_integrity`). Program criterion P2.
- **Tenant isolation:** media in different projects may not share a
  `frame_of_reference_uid` (trigger `enforce_for_uid_project_scope`) — closes a
  cross-cohort data-leak path.
- **No signed/TTL URLs** in `storage_uri` (DB CHECK) — a lesson banked from the
  prototype's expired ByteDance URLs.

### 7.2 Annotator privacy
- `annotators.pseudonym_id` is what telemetry references; the email↔pseudonym
  map is severable via `erase_annotator_identity()` for GDPR Art. 17 / PIPL
  Art. 47 — events are retained for the medical audit trail, identity is not.
- Telemetry we **collect**: the 13 event types in §8. Telemetry we **never**
  collect: keystroke biometrics, off-canvas mouse kinematics, webcam/mic/screen
  capture, cross-session fingerprinting, inferred emotion, off-platform context.
- Workforce monitoring requires the annotator-facing notice in
  `docs/annotator-privacy.md` *(TBD — owner: Product lead, due Phase 1)*.

### 7.3 Automation-bias control
`ai_assist_mode` defaults to `sequential_after_first_read`: the AI proposal is
revealed only after the reader's initial read. Concurrent disclosure dropped
reader accuracy from 82% to 45% when the AI was wrong (Dratsch 2023, *Radiology*).
Concurrent mode exists but only for deliberate QA-on-AI tasks.

### 7.4 Authz & audit
Three roles (`annotator`, `reviewer`, `admin`). Project-scoped data isolation.
All label and telemetry events are append-only and immutable — the audit trail
*is* the event log. *Open item: a formal RBAC matrix — owner: Eng lead, Phase 1.*

### 7.5 Regulatory note
Regulators treat synthetic data by **inheritance** — from the source data's
consent basis and from the downstream device's classification
(`synthetic/research/05-regulatory-privacy.md`). Public datasets used for
synthesis must be commercially licensed (§10).

---

## §8 — What to collect: data, not just labels

**The database remembers what happened, not just what was decided.** The label is
the smallest, latest fraction of the value. Five layers, all already modeled:

| Layer | Examples | Why |
|---|---|---|
| Label | geometry, class, attributes, rubric conformance | The product output |
| Provenance | `annotator_id`, `prelabel_model`, `adjudicated_by`, `last_event_id` | Aggregate, audit, replay |
| Event sequence | `object.created/edited`, undo/redo, viewport, focus | Unsupervised accuracy proxies |
| Quality | gold outcome, peer overlap, overturn | Ground truth of reader quality |
| Context | device class, screen bucket, input device, RTT, locale | Conditioning variable |

**Event sequence is more valuable than the labels.** First-click-XY vs.
final-corner-XY measures precision *without gold*. Hesitation (hover-before-click,
undo count, vertex repositioning) is a soft-label signal that improves model
calibration. Divergent click sequences with identical final masks are an early
spec-drift signal. The 9 label-event and 13 telemetry-event types are enumerated
in `backend/db/schema.sql` (`label_event_type`, `telemetry_event_type`) and are
emitted from day one — Phase 1 Exit Criterion 1.

**Storage:** append-only event tables, monthly RANGE partitioning above ~5M
events/month. Raw events queryable for 12 months; nightly rollups indefinitely
(pseudonymized after offboarding).

---

## §9 — Model catalog

Nine model roles, each with a latency budget, a failure mode, and a replacement
candidate. Every output is stored with `model_version` and provenance — any model
is swappable without retraining the system.

**Foreground (annotator-facing, latency-critical):**
1. **Click-to-segment** — MedSAM-2 / SAM 2, cached encoder + click decoder — 20–40 ms.
2. **Text-to-segment** — SAM 3 or Grounded-SAM 2 fallback — 200–800 ms.
3. **Auto-edge / smart polygon** — SAM 2 vertex sampling — 50–80 ms.

**Background (off the critical path):**
4. **Pre-annotation labeler** — Grounded-SAM 2 → `proposed_labels` — once per image.
5. **Embedding warmer** — SAM 2 image encoder → Redis — continuous.
6. **Quality scorer** — Dawid-Skene / CROWDLAB → Beta posterior — streaming.
7. **Spec-drift watcher** — pairwise-Dice EWMA — weekly.
8. **Active-learning sampler** — ensemble of 3–5 specialists/class — nightly.
9. **Adjudication assist** — Qwen2-VL / GPT-4o diff summary — per dispute.

**Offline (Phase 4+):** synthetic generator (MAISI / ControlNet-SDXL),
synthetic verifier (Grounded-SAM 2), detector training loop (YOLOv8 / RT-DETR).

---

## §10 — Synthetic data

Defer to `synthetic/00-SYNTHESIS.md` for the full stack analysis. Plan-level summary:

**Stack:** MONAI Generative + MAISI for CT (the only open 3D generator with
correct Hounsfield calibration); ControlNet-SDXL + medical LoRAs for 2D
modalities; Med-DDPM / WDM-3D for brain MR. Skip non-commercial weights
(GenerateCT, RoentGen, MIMIC-trained checkpoints).

**Commercial-clean public datasets:** TotalSegmentator, AMOS, BraTS, LIDC-IDRI,
CAMELYON17, BIMCV-COVID-19. **License-fatal — never use:** CheXpert, MIMIC-*,
AbdomenCT-1K, ACDC, M&Ms, BACH, PANDA.

**The eight prerequisites — none skippable, all gate Phase 4:**
1. A frozen 100%-real eval set, ≥ 500 verified images/class, locked forever.
2. A per-class real-label baseline mAP/mask-AP.
3. Per-annotator label rows with full provenance (✓ — schema v1).
4. An ensemble of ≥ 3 specialist models per class.
5. Compute budget (~50 H100-hours per 50,000 generated images, SDXL ControlNet).
6. Object storage + a label store accepting `provenance: synthetic_v{N}`.
7. An automated four-gate pipeline that quarantines failing batches.
8. A human-spot-check workflow (100 random samples/batch) wired into adjudication.

**Until all eight exist, synthetic generation is a research project that will
silently degrade the real production model.** Phase 4 is gated on Phases 1–3.

---

## §11 — Budget & staffing

The previous revision costed GPUs but never costed the people — for an
annotation platform, labor is the dominant line. All figures are **planning
estimates to be confirmed in Phase 0**, not quotes.

### 11.1 Engineering team (Phases 1–5, ~12 months)

| Role | Allocation | Phases | Critical for |
|---|---|---|---|
| Eng lead / backend | 1.0 FTE | 0–5 | Queue, API, infra, RBAC |
| Backend / data engineer | 1.0 FTE | 1–5 | Event pipeline, rollups, partitioning |
| ML engineer | 1.0 FTE | 1–5 | Model serving, ensembles, AL, synthetic |
| Frontend engineer | 1.0 FTE | 1–3 | Canvas rewrite, hotkeys, telemetry emit |
| Product / clinical lead | 0.5 FTE | 0–5 | Taxonomy, guidelines, drift, privacy notice |
| GPU / infra ops | 0.5 FTE | 1–5 | SAM serving, retraining, embedding warmer |

≈ **5.0 FTE-equivalent** for 12 months. Phase-1 critical roles (Eng lead,
backend, ML, frontend) must be staffed before Phase 1 starts.

### 11.2 Compute (run-rate)
- Always-on SAM/MedSAM serving: 1× H100-class — ~$1,000–1,800/month reserved.
- Active-learning retraining: ~50 GPU-hours/month — ~$100–200/month.
- Synthetic generation (Phase 4+): 50–200 GPU-hours per batch — ~$150–600/batch.
- Postgres + Redis + object storage + WebSocket hosting: ~$300–800/month at pilot scale.

### 11.3 Clinical-reader labor — the dominant cost
Diagnostic annotation needs qualified readers. Rates vary widely by seniority and
region; in-house junior readers and contracted radiologist time differ by an
order of magnitude. **This is the single largest line item and must be costed
explicitly in Phase 0** once §1.5 (pool model) is decided. Pre-annotation (Phase
2, ≥ 2.5× throughput) and active learning exist largely to bend this cost curve.

---

## §12 — Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | **Model collapse** from synthetic recursion degrading the real model | Med | Critical | Frozen real eval set; four-gate pipeline; golden-ratio weighting; never recurse without fresh real data (Phase 5 EC2) |
| R2 | **Embedding-warmer hit rate** misses the 95% assumption → SAM-loading bars return | Med | Med | Phase 1 EC3 measures it at 90% first; tune prefetch depth before promising 95% |
| R3 | **SAM 2/3 / MedSAM licensing** changes or weights become non-commercial | Low | High | Pin model versions; keep Grounded-SAM 2 fallback; verify license per checkpoint (per `synthetic/00-SYNTHESIS.md`) |
| R4 | **Clinical-reader supply** — cannot recruit/retain qualified readers | Med | High | Decide §1.5 early; tiered jr→sr paradigm reduces senior-hours; pre-annotation reduces total hours |
| R5 | **Pixel-PHI scanner** misses burned-in PHI → leak | Low | Critical | DB trigger blocks task creation on unscanned media; `failed` scans go to manual review; audit P2 every phase |
| R6 | **Spec-drift watcher** is noisier or weaker than a weekly cron suggests | Med | Med | Phase 3 EC2/EC3 validate detection and false-alarm rate before declaring it shippable |
| R7 | **Throughput multipliers** (3–5×, 2.5×) prove optimistic | Med | Med | Phase 2 EC3 measures the real multiplier; phase gate catches shortfall before scaling spend |
| R8 | **Public-dataset license landmines** contaminate the synthetic pipeline | Med | High | Use only the §10 commercial-clean shortlist; license-fatal list is explicit; legal review before Phase 4 |
| R9 | **Event-log volume** outgrows a single Postgres table | Low | Med | Monthly RANGE partitioning ready; migration is mechanical; ClickHouse/Timescale option held for >100M events/month |
| R10 | **Scope creep into 3D volumetric** annotation UX before 2D is solid | Med | Med | 3D is data-layer-ready but UI is Phase 2+; 2D bbox/polygon/mask must pass Phase 1 first |

---

## §13 — User flows

### Flow A — Reader labels a fresh image
Task opens → image already cached (prefetch fired 2 tasks ago) → SAM embedding
already warm in Redis → pre-annotations rendered as faded overlays (sequential
disclosure: after the reader's first read) → first paint < 200 ms, hotkey-ready.
Reader picks class via hotkey, hovers a proposal (mask preview shimmers), clicks
to accept → `object.created` with `drawn_with = sam`, `first_click_xy` logged.
Edits an edge with a negative point; commits. Presses Enter → optimistic UI, next
image already rendering; event batch flushes async; server reconciles into the
`labels` projection and fires the quality scorer. No modal, no spinner.

The event sequence this emits — the *journey*, not just the final label — is the
high-value telemetry (§8):

```
t=0     task.opened       prelabel visible: bbox [105,195,305,405] class=lesion conf=0.82
t=200   viewport.changed  zoom 1.5x, centered (200,300)
t=850   hover.observed    region_id=prelabel_0, 320 ms
t=900   object.edited     prelabel_0 → bbox [100,200,300,400]  (nudged 5 px)
t=1200  object.created    manual bbox [400,50,450,100] class=nodule  drawn_with=sam
t=1450  hotkey.used       '2' → class switch
t=1500  object.edited     latest object → class=calcified_nodule
t=2100  task.submitted    duration=2100 ms  active=1900 ms  idle=200 ms
```

That sequence says: the prelabel was almost right, the reader caught a missed
finding, used a hotkey, did not hesitate — a fast, expert reader. The single
final label says none of that.
*~12 s for a 3-object image vs. 35–60 s without pre-annotation or hotkeys.*

### Flow B — Gold task (reader does not know)
Queue producer rolls the `gold_injection_rate` dice → injects from `gold_pool`,
visually indistinguishable. Reader labels and submits normally → server computes
per-object Dice/IoU/HD95 vs. the gold → writes `gold_outcomes`, updates the Beta
posterior. A non-blocking corner banner shows "your label vs. reference (Dice
0.78) — [Compare]". `[Compare]` overlays the diff; an "I disagree with the
reference" button sets `annotator_disagreed` and routes to spec review — gold can
be wrong, and the reader pool catching it is the system's immune response.

### Flow C — Adjudication
Two readers labeled task T with Dice 0.42 on the `damaged` class → the hourly
adjudication-batch generator bundles T into a reviewer's queue. The reviewer sees
both labels side-by-side with a VLM diff summary, then either picks one, draws
their own, or escalates ("spec is ambiguous"). The decision writes
`adjudication_outcomes`, may promote to `gold_pool`, updates reader scores, and —
if escalated — feeds the spec-drift watcher.

### Flow D — Spec-drift alert (weekly)
Sunday 02:00 the watcher fires: per class, filter to readers with ≥ 100 labels in
30 days, compute pairwise Dice, EWMA over 4 weeks, alert if it drops > 5%.
`damaged` on Project X falls 0.82 → 0.74 → dashboard card + alert → admin inspects
example disagreements → updates the guideline (diff-highlighted) → `guideline_version`
bumps → next-login banner + 5 calibration gold tasks injected over the next week →
per-reader agreement recomputed post-recalibration.

### Flow E — Active-learning batch (nightly)
03:00 the sampler retrains 3 specialist models, scores every unlabeled image by
ensemble variance, bumps the top 200 to the queue front with a priority flag and
`bumped_by_model`. Tomorrow's readers see those first — the highest-information
training examples — and the loop tightens.

### Flow F — Synthetic generation (Phase 4, admin-triggered)
Admin → Models tab → "Generate synthetic batch" (target count/class, generator,
conditioning source, seed). The generator runs; each image is written with
`provenance.synthetic_v = N`. The verifier (Grounded-SAM 2) re-labels every image:
IoU > 0.8 + class match → ACCEPT; 0.5–0.8 → HUMAN_REVIEW; < 0.5 → REJECT. Admin
spot-checks 100 random ACCEPTs; ≥ 90 pass → the batch enters the four-gate
training check (§3 Phase 4 EC4). All gates pass → promoted to the pre-annotation
worker; any gate fails → quarantined with the eval recorded.

### Flow G — Reader onboarding
New reader → onboarding pool → first 50 tasks are 100% gold with immediate diff
feedback → must hold ≥ 85% rolling gold accuracy to graduate
(`annotators.onboarding_passed`) → production pool, gold rate drops to 10%.

### Flow H — Reader marks "unsure"
Reader presses `U` instead of Enter → modal: ambiguous_class / blurry_image /
edge_case / taxonomy_gap / needs_SME / other → label is saved with
`self_unsure = TRUE` and routed to overlap (forces a second reader) and the
drift-watcher input. Auto-advance proceeds; the reader stays in flow. The `U` key
is the highest-leverage affordance in the system — without it, uncertain readers
label by class-frequency prior instead of by image content.

---

## §14 — Open decisions that still need an owner and a date

| # | Decision | Recommendation | Owner | Due |
|---|---|---|---|---|
| 1 | Annotator pool model (§1.5) | In-house/contracted clinical readers, tiered paradigm | Product lead | Phase 1, week 1 |
| 2 | Compute provider (§1.6) | Reserved instance for SAM serving + burst for retraining | Eng lead | Phase 1, week 3 |
| 3 | Pilot modality & class taxonomy | CT, ~10 classes from a commercially-licensed source | Product + Clinical | Phase 0 |
| 4 | Event-log database at scale | Postgres + partitioning for v1; ClickHouse/Timescale if > 100M events/month | Backend engineer | Revisit Phase 3 |
| 5 | SAM serving — self-hosted vs. SaaS | Self-hosted (~10× cheaper at scale; needs GPU ops) | Eng lead + GPU ops | Phase 1, week 3 |
| 6 | Formal RBAC matrix (§7.4) | Three-role model, project-scoped isolation — write it down | Eng lead | Phase 1 |
| 7 | `docs/annotator-privacy.md` | Author the workforce-monitoring notice | Product lead | Phase 1 |

---

*This plan supersedes the prior revision (kept as `PLATFORM_PLAN.md.bak`). Every
phase gate is the Exit Criteria list in §3; no phase begins until the prior
phase's owner has signed off against measured numbers.*
