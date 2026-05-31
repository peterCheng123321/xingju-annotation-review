# 具身平台运营台 — Competitive Gap Analysis (2026-05-30)

_Multi-agent research: 1 code-inventory agent + 8 industry axis researchers (web-cited) + synthesis + a completeness/fact-check critic. Benchmarked vs Scale Physical AI, Labelbox, Encord, V7, SuperAnnotate, CVAT, Label Studio, Roboflow, Segments.ai, Voxel51, NVIDIA Isaac/Omniverse, HuggingFace LeRobot, Foxglove, Roboto._

## Executive summary

Our embodied-AI platform is two genuinely good products built on a thin execution layer. The deep trajectory labeler is competitive-to-leading on its narrow task — frame-accurate temporal sub-task segmentation with JKL shuttle, schema-driven skill taxonomy, temporal-IoU gold-reference QC, and LeRobot-style JSONL output — and the ops console has robust governance plumbing (RBAC, HMAC-signed writes, append-only audit, atomic/locked JSON persistence). But three of its ten modules collapse on inspection: Import, Training, Simulation and Deployment are enum-validated records with NO execution behind them (confirmed in code — `format` is a Literal with no parser; `optimizer`/`simulator` are Literals with no trainer/simulator invoked; deployment is a queued record with no target I/O; `sim_success_rate` is succeeded/total over hand-set statuses). The most dangerous gaps are where feature NAMES collide with industry capabilities but the substance is absent. Against the embodied-AI data-platform field (Foxglove, Roboto, HuggingFace LeRobot, Encord, Scale Physical AI, Voxel51, V7/Roboflow, NVIDIA Isaac/Omniverse), the table-stakes misses that matter for an embodied-AI DATA product are: (1) a real ingest pipeline that parses/indexes robot logs rather than registering a URI; (2) model-assisted/foundation-model labeling (SAM2/SAM3, Grounding DINO) — manual-only drawing is now a competitive disadvantage; (3) 3D point-cloud/LiDAR + multi-sensor-fusion annotation, an entire modality we lack; and (4) tracked-object interpolation across frames. Calibrating for an internal/early-stage single-tenant product, we correctly do NOT treat SSO/multi-tenancy/SOC2 as gaps. The strategic question is build-vs-cede: chasing Encord/Scale on full 3D sensor fusion is XL and crowded, whereas the synchronized proprioception+video co-annotation niche is genuinely immature industry-wide (Label Studio's attempt is deprecated/unidirectional) and we already have the building block (gripper-signal plot) — that, plus making our four robotics-native task types and gold QC real and exportable, is where we can own ground rather than follow.

## Where we already lead / are competitive

- Robotics-native annotation semantics as first-class task types: trajectory_segment / success_check / language_grounding / safety_event. The research credits OUR PLATFORM directly as a conceptual leader here — most general 2D vendors label pixels, not robot-task semantics (success/failure, sub-skill, referring expression, failure mode). schema.py:98 (task_type Literal). Sources: https://scale.com/blog/physical-ai, https://encord.com/blog/accelerating-robotics-vla-segmentation-with-sam-3/, https://voxel51.com/blog/vla-models-data-centric-ai-robotics
- Temporal-IoU vs gold-reference QC with per-segment badges — same definition as the LeRobot temporal_iou spec, verified in embodied.js:900-908. Few general tools expose annotation-quality scoring at the temporal-segment level; this is differentiated and embodied-relevant. (Honest caveat: matching is greedy same-skill, not Hungarian — the code admits the spec uses Hungarian; fine for <=1 segment per skill.) Source: https://voxel51.com/blog/vla-models-data-centric-ai-robotics
- Schema-driven, switchable skill taxonomies (4 schemas: tabletop/tool_use/navigation/handover) with color palette and hotkey select/reassign — comparable to mainstream ontology tooling (Labelbox nested ontologies, Encord ontology editor). label_schemas.json + embodied.js:425-571. Source: https://encord.com/blog/top-multimodal-annotation-tools/
- High-throughput editor ergonomics on the video-segmentation task: JKL shuttle with 2x/4x/8x, frame-step, I/O mark-in/out, loop-selected-segment for boundary QA, frame-snap, undo/redo. Competitive with or ahead of generic tools on this narrow task. embodied.js:231-342. Source: https://www.v7labs.com/darwin/video-annotation
- LeRobot-style JSONL output written via atomic temp+fsync+os.replace, aligned to the de-facto open robot-trajectory standard — correct format alignment that the rest of the ecosystem must support. backend/api/embodied/routes.py:62-95. Source: https://huggingface.co/docs/lerobot/lerobot-dataset-v3
- Governance/persistence hygiene (NOT an embodied differentiator, but genuinely robust for a demo-grade product): 6-role RBAC mirrored frontend+backend, HMAC role-signed writes with constant-time compare, append-only audit on every mutation, RLock+flock atomic JSON repo verified concurrent/multi-process-safe, and a shared job state machine enforcing legal transitions across all job types.

## Gap matrix (sorted by impact)

| Impact | Effort | Axis | Capability | We have it | Industry norm & who sets it | Recommendation |
|---|---|---|---|---|---|---|
| **critical** | L | Auto-labeling / AI-assist | Foundation-model-assisted labeling: SAM2/SAM3 click-and-track, Grounding DINO text-prompt auto-label, model-in-the-loop pre-labeling | none | table-stakes (model-assisted) to common (full auto-label); set by V7 Darwin (SAM2/3, ~10x video speedup), Roboflow (Auto Label/Autodistill, 2M+ images), Encord (SAM2 default 30-frame tracking), CVAT (SAM2 tracker). SAM3 shipped Nov 2025. | Manual-only segment drawing is now a competitive disadvantage. Add a model-in-the-loop pre-label step: run a lightweight action-segmentation or VLM proposer to pre-populate candidate sub-task boundaries the annotator then corrects, rather than marking every in/out by hand. Start with importing externally-generated pre-labels (cheap) before hosting a model. |
| **critical** | L | Data management | Ingest pipeline that actually parses/indexes/transcodes source data (vs a registration record) | none | common; set by Roboto (ingest = index + statistical summarization), Foxglove (real-time indexing on import), HuggingFace LeRobot (v2.1->v3.0 transcode tool). Our `format` Literal (lerobot/rosbag/rlds/jsonl/parquet) validates a string but no parser runs — confirmed routes.py:270-299. | Make import real for at least ONE format end-to-end (LeRobot JSONL/Parquet, since the labeler already speaks it): open the artifact, extract episodes, compute per-feature stats (mean/std/min/max like LeRobot stats.json), and materialize queryable episode records. The current enum-only stub is the single most misleading feature in the inventory. |
| **critical** | M | Annotation tooling | Synchronized proprioception + video co-annotation (multi-channel joint/torque/end-effector time-series time-locked to video, label regions across both) | partial | emerging and genuinely immature — Label Studio's attempt is DEPRECATED/unidirectional/single-channel; Foxglove and LeRobot visualizer offer this for VIEW/QC only, not labeling. An open niche an embodied-native labeler could own. We show video + a single gripper signal (view-only). | This is our best strategic-bet opportunity. We already render a 1D gripper-signal plot (embodied.js:1011-1056); extend it to multi-channel proprioceptive overlay AND make the signal lane label-interactive (snap segment boundaries to signal events; label regions on the signal timeline). Plays to where we're already credited, and the field has no strong owner. |
| **high** | XL | Annotation modalities | 3D point-cloud / LiDAR annotation (3D cuboids, point-level semantic/instance segmentation, 3D keypoints) | none | common; set by Encord, Segments.ai (3D Tiles, 500M-point clouds), Scale, CVAT, Supervisely. The backbone modality for spatial perception in robots/AVs. | Build-vs-cede decision required. Matching dedicated 3D vendors is XL and crowded — likely cede for now and integrate (consume their exports) rather than build. Flag as a known scope boundary, not a near-term build. Revisit only if a customer's robots are LiDAR-centric. |
| **high** | XL | Annotation tooling | Multi-sensor fusion annotation: synchronized LiDAR+camera+radar+IMU in one timeline with shared track-IDs and 2D-3D projection | none | common; set by Encord, Scale, Segments.ai, Supervisely, Voxel51 Physical AI Workbench. Directly addresses the hardest robotics annotation problem (simultaneous multi-stream capture). We handle a single video stream only. | Full multi-sensor fusion is XL and overlaps the 3D cede decision. But the time-synced single-camera + 1D-signal foundation we have (gripper plot) is the seed of the achievable subset — see the proprioception co-annotation strategic bet rather than pursuing full radar/LiDAR fusion. |
| **high** | L | Data management | Embedding-based curation + similarity & natural-language search; signal-level/telemetry search for failure mining | none | common (embeddings: Labelbox Catalog, Voxel51, Roboflow 100M+ CLIP, Encord EBIND 5-modality) to emerging (signal search: Roboto tags+telemetry stats). The 2025 trend is curation shifting from frames to signals+embeddings for failure mining. | Mine which episodes to keep, not just how to draw. Given our success_check + safety_event task types and (once real) gripper/proprioception signals, add signal-statistic filtering (e.g. failed episodes, gripper-force spikes) before reaching for embeddings. Signal search is the more natural and differentiated entry than CLIP embeddings for our data. |
| **high** | L | Data management | Robotics log-format ingestion: MCAP (the consolidating cross-ecosystem standard, default in ROS 2 Iron+ / NVIDIA Isaac), rosbag, PX4 ULog, with time/topic/device indexing | none | common and consolidating into table-stakes; set by Foxglove (owns MCAP), Roboto (deepest format coverage). MCAP is becoming the entry ticket for any serious embodied data product. We have no rosbag/MCAP support (rosbag is an unparsed enum value). | Add MCAP read support specifically (the standard the ecosystem is converging on) as the second real ingest path after LeRobot. Pair with the real-ingest gap above; without it we cannot touch the dominant raw-log pipeline. |
| **medium** | L | Annotation tooling | Object tracking & keyframe interpolation across video (auto-propagate boxes/cuboids/masks, maintain track-IDs) | none | common; set by Segments.ai (keyframe interpolation, smart cuboid propagation), Encord (SAM2 fwd/back tracking + track-IDs), V7, CVAT. Essential for million-frame robot logs. Our segments are independent intervals — no tracked-instance concept. | Lower priority for a temporal sub-task labeler than for a spatial one (we label intervals, not moving objects), so partially out-of-scope. Defer unless we add spatial primitives; revisit bundled with any SAM2 work. |
| **medium** | M | Data management | Dataset versioning & lineage tracking (immutable snapshots traceable raw->curated->labels->training run) | partial | common; set by Encord (multimodal versioning+lineage), LeRobot (Hub versioning), Voxel51 FiftyOne, Roboflow. We have a dataset registry + audit trail but no versioned/immutable dataset snapshots tied to training runs. | We have the audit trail and reference integrity as a foundation. Add an immutable dataset-snapshot/version concept so a training job references a frozen data state. Moderate value at current stage; matters more once import is real and datasets actually mutate. |
| **medium** | XL | Training | Actual training execution (async trainer/worker behind full/lora/qlora/distillation) | none | Out of scope for an annotation/data platform per se, but our console claims a Training module. Today `optimizer` is a Literal and status is hand-set via client PATCH — no runner (schema.py:114, routes.py:350-363). | Either integrate an external trainer (hand off to a real training stack and ingest job status via webhook) or relabel the module honestly as job-tracking-only. Do NOT present enum+manual-PATCH as training orchestration. Lower priority than data/annotation gaps. |
| **medium** | XL | Simulation / Sim2Real | Auto-generated perfect ground truth from simulation (synthetic data with auto 2D/3D boxes, segmentation, depth, occlusion, velocity) | none | common; set by NVIDIA Omniverse Replicator/Isaac Sim and Voxel51 (Omniverse NuRec + Cosmos integration). Reframes the annotation economy — labels humans cannot produce, for free. Our simulator enum (isaac/mujoco/gazebo/maniskill) invokes nothing; sim2real metric is a string (schema.py:141, routes.py:413-443). | Strategic, not table-stakes for us yet. If we pursue sim, the highest-leverage move is ingesting+curating synthetic episodes from Isaac/Replicator alongside real ones (a data-management capability) rather than building a simulator. Treat as a longer-horizon bet. |
| **medium** | L | Cross-embodiment data | Cross-embodiment dataset unification (normalize heterogeneous robots/action-spaces into one co-trainable corpus, Open X-Embodiment / RLDS / LeRobot v3 schema) | partial | emerging-but-critical; set by Open X-Embodiment (22 embodiments, 527 skills), HuggingFace LeRobot, Voxel51. Our JSONL aligns to LeRobot per-episode but we do not unify across embodiments. | We have correct single-dataset LeRobot alignment. Cross-embodiment unification is a larger schema effort; pursue only if customers bring multiple robot types. Keep emitting clean LeRobot v3 so our data is corpus-ready when that need arrives. |
| **low** | S | Annotation tooling | Hungarian-optimal temporal matching for IoU QC (vs greedy same-skill best-match) | partial | Spec-level correctness — the LeRobot quality spec the labeler mirrors uses Hungarian assignment; our code uses greedy same-skill matching and documents the divergence (embodied.js:910-913). | Fine for the common <=1-segment-per-skill case, but breaks optimality with repeated skills in one episode (very common in real trajectories — multiple grasps). Swap greedy for Hungarian assignment; small, self-contained correctness fix. |

### Gap sources

- **Foundation-model-assisted labeling: SAM2/SAM3 click-and-track, Groundi** — [1](https://www.v7labs.com/darwin/video-annotation) [2](https://blog.roboflow.com/sam3/) [3](https://docs.cvat.ai/docs/annotation/auto-annotation/segment-anything-2-tracker/) [4](https://nvidianews.nvidia.com/news/nvidia-announces-major-release-of-cosmos-world-foundation-models-and-physical-ai-data-tools)
- **Ingest pipeline that actually parses/indexes/transcodes source data (v** — [1](https://docs.roboto.ai/) [2](https://foxglove.dev/product) [3](https://huggingface.co/blog/lerobot-datasets-v3)
- **Synchronized proprioception + video co-annotation (multi-channel joint** — [1](https://foxglove.dev/product) [2](https://github.com/huggingface/lerobot-dataset-visualizer/blob/main/README.md) [3](https://labelstud.io/guide/ts+video.html) [4](https://voxel51.com/blog/vla-models-data-centric-ai-robotics)
- **3D point-cloud / LiDAR annotation (3D cuboids, point-level semantic/in** — [1](https://encord.com/blog/best-lidar-annotation-platform/) [2](https://segments.ai/data-labeling/3d-point-cloud/) [3](https://scale.com/blog/physical-ai)
- **Multi-sensor fusion annotation: synchronized LiDAR+camera+radar+IMU in** — [1](https://encord.com/blog/physical-ai-suite/) [2](https://scale.com/blog/physical-ai) [3](https://voxel51.com/blog/vla-models-data-centric-ai-robotics)
- **Embedding-based curation + similarity & natural-language search; signa** — [1](https://www.roboto.ai/) [2](https://labelbox.com/product/catalog/) [3](https://www.therobotreport.com/encord-releases-ebind-multimodal-embedding-model-ai-agents/)
- **Robotics log-format ingestion: MCAP (the consolidating cross-ecosystem** — [1](https://foxglove.dev/product) [2](https://docs.roboto.ai/) [3](https://segments.ai/blog/mcap-vs-ros-bag-simplifying-multi-modal-sensor-data-in-robotics/)
- **Object tracking & keyframe interpolation across video (auto-propagate ** — [1](https://segments.ai/data-labeling/3d-point-cloud/) [2](https://docs.encord.com/platform-documentation/Annotate/automated-labeling/annotate-sam) [3](https://www.v7labs.com/darwin/video-annotation)
- **Dataset versioning & lineage tracking (immutable snapshots traceable r** — [1](https://encord.com/blog/data-versioning/) [2](https://voxel51.com/fiftyone) [3](https://huggingface.co/blog/lerobot-datasets-v3)
- **Actual training execution (async trainer/worker behind full/lora/qlora** — [1](https://huggingface.co/blog/lerobot-datasets-v3) [2](https://voxel51.com/blog/vla-models-data-centric-ai-robotics)
- **Auto-generated perfect ground truth from simulation (synthetic data wi** — [1](https://developer.nvidia.com/blog/build-custom-synthetic-data-generation-pipelines-with-omniverse-replicator/) [2](https://voxel51.com/blog/vla-models-data-centric-ai-robotics)
- **Cross-embodiment dataset unification (normalize heterogeneous robots/a** — [1](https://huggingface.co/blog/lerobot-datasets-v3) [2](https://voxel51.com/blog/vla-models-data-centric-ai-robotics) [3](https://arxiv.org/pdf/2310.08864)
- **Hungarian-optimal temporal matching for IoU QC (vs greedy same-skill b** — [1](https://voxel51.com/blog/vla-models-data-centric-ai-robotics)

## Quick wins (high impact / low effort — do first)

- Hungarian-optimal temporal matching for the IoU QC (S): self-contained correctness fix; greedy breaks on repeated skills in one episode (multiple grasps), which is the common real case — directly strengthens our credited differentiator.
- Make LeRobot import real for ONE format end-to-end (L, but highest impact/effort ratio of any gap): the labeler already speaks LeRobot JSONL, so parsing+stats+materializing episodes closes the single most misleading enum-only stub and makes the Data module honest.
- Import externally-generated pre-labels into the labeler (front half of the SAM2/model-assist gap, L scoped down): lets annotators correct-not-draw without us hosting a model yet — captures most of the model-assist productivity lever cheaply.
- Add signal-statistic episode filtering (L) building on our existing success_check/safety_event types and the gripper signal — a differentiated, embodied-native curation entry point that needs no embedding infrastructure.

## Strategic bets (differentiating investments)

- Own the synchronized proprioception+video co-annotation niche (M, drawn from the critical proprioception gap): extend our existing 1D gripper plot to multi-channel proprioceptive overlay and make the signal lane label-interactive (snap boundaries to signal events, label regions on the signal timeline). The field is genuinely immature (Label Studio deprecated, others view-only) and we are already a credited leader — this is owning ground, not following.
- Make our four robotics-native task types + temporal-IoU gold QC a complete, exportable VLA-annotation product (builds on strengths + the real-ingest gap): success_check / language_grounding / safety_event are conceptually ahead of general vendors; pairing them with real LeRobot ingest+export and signal-aware curation defines a focused 'VLA episode QC and sub-task labeling' product rather than a broad-but-shallow platform.
- Add MCAP read support as the second real ingest path (L, from the MCAP gap): MCAP is consolidating as THE cross-ecosystem standard (ROS 2 Iron+, NVIDIA Isaac); supporting it is the entry ticket to the dominant raw-log pipeline and unlocks the rest of the data layer.
- Cede full 3D point-cloud/multi-sensor fusion and synthetic-GT generation (XL, crowded) — integrate/consume rather than build, and say so explicitly. Concentrate scarce effort on the temporal + proprioception + curation lane where we can lead instead of perpetually trailing Encord/Scale/NVIDIA.

## Completeness & fact-check critic

This is the decisive confirmation. Two bulletproofing results:

1. **No ops console exists anywhere.** `backend/api/` has only `db / embodied / events / models / main` — no import/training/simulation/deployment modules. The only non-worktree HTML are `embodied.html` (the labeler) and `index.html`. There's a sibling `lerobot-trajectory-qc` project (the labeler's upstream fork, matching the schema.py docstring) and `xiabie-master`, but neither is the described "ten-module ops console." The headline holds: the console is absent, not stubbed.

2. **The Label Studio refutation is now airtight and self-contradicting in the draft.** The draft's *own cited URL* (`labelstud.io/guide/ts+video.html`) is the page documenting the **deprecated ≤1.4.1 approach** — and the draft cited its limitations ("deprecated/unidirectional/single-channel") as if they describe Label Studio's *current* capability. But that same page points to the **1.20 (2025) `sync` parameter** that supersedes it, and the separate July-2025 multichannel feature. So the draft cited the obsolete page to characterize the live product. The "open niche no one owns" premise is materially weakened.

I have everything needed. Writing the final critique.

---

# COMPLETENESS & FACT-CHECK CRITIQUE

## HEADLINE (most important finding): the draft's "what we have" side describes a product that is largely absent from this codebase

The external/competitor claims fact-check well (details below). The failure is on the `ourStrengths` / `weHaveIt` side: the draft analyzes a **"ten-module ops console" (Import, Training, Simulation, Deployment, etc.) that does not exist in this repository**, and credits the labeler with features its code does not contain. A gap analysis whose "current state" is contradicted by the source is unsafe to act on. Evidence (verified, not inferred):

**The ops console is absent, not "stubbed."**
- `backend/api/` contains only `db.py, embodied/, events.py, main.py, models.py`. There is no import/training/simulation/deployment module anywhere.
- The only non-worktree frontends are `/Users/peter/Downloads/project/projects/embodied.html` (the labeler) and `index.html`. No multi-module console UI exists.
- `grep` across `backend/` + `assets/` for the draft's own cited identifiers — `task_type`, `sim_success_rate`, `optimizer`, `simulator`, `qlora`, `maniskill`, `isaac`, `rosbag`, `rlds` — returns **zero matches**.
- The cited files are tiny: `backend/api/embodied/schema.py` is **40 lines** (a single `SubtaskSegment` model); `routes.py` is **130 lines** (two endpoints: POST/GET `/segments`). The draft cites `schema.py:98/114/141` and `routes.py:270-299/350-363/413-443` — **line numbers that match nothing** in any version I could find (the largest worktree copy of schema.py is 35 lines). So the three "enum-stub" gaps (Training/Simulation/Import) describe code that is **absent, not stubbed** — a stronger statement than the draft makes, and the line citations are fabricated.

**Two of the six `ourStrengths` are contradicted by the code:**
- **Strength #1 — "four robotics-native task types as first-class (`trajectory_segment / success_check / language_grounding / safety_event`)" is NOT in the code.** Grep returns zero matches in `embodied.js` / `embodied.html`. The actual schema (`schema.py:16-39`) has only `skill_id: str` (a free-text string) plus an optional `success: bool`. There is no typed task taxonomy. This is the draft's lead differentiator and it is unsupported. (The *skill schemas* — `tabletop/tool_use/navigation/handover` — ARE real, in `assets/embodied/label_schemas.json`; that is Strength #3 and it verifies. Do not conflate the two: switchable skill ontologies exist; the four task *types* do not.)
- **Strength #6 — "6-role RBAC mirrored frontend+backend, HMAC role-signed writes with constant-time compare, RLock+flock atomic JSON repo" is largely fabricated.** The actual role enum (`models.py:55`) has **3 roles** (`annotator/reviewer/admin`), not 6. There are **zero** matches for `hmac`, `compare_digest`, `flock`, or `RLock` anywhere in `backend/`. The embodied endpoint's "auth" is a header-equals-body check that `routes.py:27-32` explicitly documents as **not real auth** ("a caller who knows the annotator_id can still forge the header"). What IS real and defensible: atomic temp+fsync+`os.replace` write (`routes.py:78-85`) and append-only event ingest enforced by DB triggers (`events.py`) — but the latter is a separate subsystem, not the labeler, and "append-only audit on every mutation" overstates it.

**Verified-true strengths (keep these):** JKL shuttle (`embodied.js:220`); temporal-IoU-vs-gold QC with the **honest, accurate** greedy-not-Hungarian caveat (`embodied.js:896-927`, comment at 911-913 correctly notes the spec uses Hungarian); LeRobot-style atomic JSONL write; switchable skill schemas. The "low" gap (Hungarian vs greedy) is correctly characterized.

**Recommended correction:** Re-scope the entire document to the product that exists — a single-purpose deep trajectory **labeler** (one POST/GET segment API + a video+gripper annotation UI). Delete or quarantine the Training / Simulation / Deployment / Import "module" gaps and the executive-summary "three of ten modules collapse" framing as describing absent code. Downgrade the task-type and RBAC/HMAC strengths to what the code supports. **Minor internal inconsistency to fix regardless:** the summary says "three of its ten modules collapse" then names **four** (Import, Training, Simulation, Deployment).

## FACT-CHECK of the load-bearing competitor / strategic claims

**REFUTED (load-bearing) — the central strategic bet rests on a false premise about Label Studio.** The draft's #1 strategic bet ("own the proprioception+video co-annotation niche because Label Studio's attempt is DEPRECATED/unidirectional/single-channel") is wrong on all three counts, and the draft cites the *obsolete* page to characterize the *current* product:
- The draft's own cited URL, `https://labelstud.io/guide/ts+video.html`, documents the **deprecated ≤1.4.1 JS approach** — that page is explicitly "completely deprecated… not officially supported, experimental." Its "one direction only / proportional" limitations are what the draft quoted as Label Studio's capability.
- Label Studio **1.20 (2025)** shipped a supported `sync` parameter that synchronizes video + audio + time series with frame→timestamp mapping (https://labelstud.io/blog/label-studio-1-20-0-spectrograms-time-series-sync-playground-2-0-and-jsonl-support/).
- Label Studio added **multichannel** time-series annotation by mid-2025 — "visualize and annotate complex sensor or signal data across multiple channels" (https://labelstud.io/blog/how-to-label-multichannel-time-series-data/).
- **Verdict:** The niche is **less open than the draft claims**. The bet can survive only if reframed around *robotics-native* depth (LeRobot-episode-aware, snap-segment-boundaries-to-signal-events, frame-accurate not proportional) — explicitly differentiated from Label Studio's now-shipping generic sync — rather than on a "no one owns this" premise that is false. This correction should be in the document, not left as ambient risk.

**CONFIRMED competitor claims (these hold — the external research is solid):**
- SAM 3 released **Nov 19, 2025**, open-vocabulary concept-prompt segment+track, robotics-relevant (https://ai.meta.com/research/publications/sam-3-segment-anything-with-concepts/, https://about.fb.com/news/2025/11/new-sam-models-detect-objects-create-3d-reconstructions/). Draft's "SAM3 shipped Nov 2025" is accurate.
- Encord **SAM 2 default 30-frame** fwd/back tracking — confirmed verbatim (https://docs.encord.com/platform-documentation/Annotate/automated-labeling/annotate-sam).
- Roboflow **Auto Label / Autodistill** with Grounding DINO, text-prompt, "millions of images" — confirmed (https://blog.roboflow.com/launch-auto-label/, https://docs.roboflow.com/annotate/ai-labeling/automated-annotation-with-autodistill).
- Foxglove **$40M Series B, Nov 12 2025** (led by Bessemer) for Physical AI — confirmed (https://www.businesswire.com/news/home/20251112126106/en/). Draft's figure/date are right.

## COMPLETENESS — industry capabilities the gap list misses or under-weights

These appear in the draft's own axis research and in the broader field but are absent from the gap list. Each is a genuine omission for a labeling/QC product:

1. **Multi-annotator consensus / adjudication / inter-annotator agreement.** The draft's entire QC story is IoU-vs-gold. But multi-annotator agreement and adjudication workflows are table-stakes labeling QC (and the platform's own `models.py:TaskStatus` already has an `adjudicating` state — so the *intent* exists in code while the gap list ignores it). For a labeler whose differentiator is QC, omitting consensus/IAA is a notable hole. (Vendors: Encord/Labelbox/Scale all ship review+consensus pipelines.)

2. **Teleoperation / human-demonstration capture pipelines.** The draft's own data-management axis lists this as "critical" relevance (Scale, Encord, LeRobot capture observation-action episodes from teleop). For an embodied-AI *data* product the inability to capture demonstrations (only label pre-existing video) is arguably a bigger structural gap than several "medium" items listed. Not in the gap table.

3. **Deduplication & dataset-level data-quality profiling.** Listed in the axis research (Voxel51 perceptual dedup, class-distribution, annotation auditing; LeRobot per-feature stats). The draft folds per-feature stats into the "real ingest" gap but never raises dedup / corrupt-sample / distribution profiling as its own capability — a standard curation table-stake.

4. **Under-weighted: the embedding-curation gap is rated "high" but the draft's de-prioritization reasoning leans on signal-search being "more natural for our data" — which presumes the (non-existent) proprioception signals are real.** Since the gripper plot is view-only static JSON (`embodied.js:1013`, loads `demo_episode.gripper.json`) and no real signal ingest exists, the "signal-statistic filtering as a cheap differentiated entry" quick-win is further from reach than stated; it depends on the same absent ingest layer.

## Files examined (all absolute)
- `/Users/peter/Downloads/project/projects/backend/api/embodied/schema.py` (40 lines — only `SubtaskSegment`)
- `/Users/peter/Downloads/project/projects/backend/api/embodied/routes.py` (130 lines — POST/GET `/segments` only; auth self-documented as not-real at lines 27-32)
- `/Users/peter/Downloads/project/projects/backend/api/models.py` (3-role `AnnotatorRole` at line 55; `TaskStatus.adjudicating`)
- `/Users/peter/Downloads/project/projects/backend/api/events.py` (append-only ingest via DB triggers)
- `/Users/peter/Downloads/project/projects/assets/embodied/embodied.js` (JKL shuttle 220; temporal IoU + greedy-caveat 896-927; gripper static-JSON view-only 1013)
- `/Users/peter/Downloads/project/projects/assets/embodied/label_schemas.json` (the 4 real skill schemas)
- Confirmed `backend/api/` has no console modules; no console HTML; no sibling console project (`lerobot-trajectory-qc` is the labeler's upstream fork, `xiabie-master` is unrelated).


## Source appendix (deduped)

- https://about.fb.com/news/2025/11/new-sam-models-detect-objects-create-3d-reconstructions/
- https://ai.meta.com/research/publications/sam-3-segment-anything-with-concepts/
- https://arxiv.org/abs/1711.10160
- https://arxiv.org/abs/2310.08864
- https://arxiv.org/abs/2410.00425
- https://arxiv.org/html/2505.04769v2
- https://arxiv.org/html/2511.11298v1
- https://arxiv.org/pdf/2310.08864
- https://blog.roboflow.com/data-annotation-platforms/
- https://blog.roboflow.com/how-to-improve-ai-models/
- https://blog.roboflow.com/label-data-with-grounded-sam-2/
- https://blog.roboflow.com/sam-2-roboflow/
- https://blog.roboflow.com/sam3/
- https://blogs.nvidia.com/blog/cosmos-world-foundation-models/
- https://blogs.nvidia.com/blog/scaling-physical-ai-omniverse/
- https://build.nvidia.com/nvidia/isaac-gr00t-synthetic-manipulation/blueprintcard
- https://dataloop.ai/docs/analytics-qa
- https://dataloop.ai/library/pipeline/cloud-to-edge_model_deployment_pipeline/
- https://dataloop.ai/platform/annotation-platform-old/workforce-management/
- https://dataloop.ai/security/
- https://deepwiki.com/huggingface/lerobot/3-training-and-evaluation
- https://developer.nvidia.com/blog/advanced-sensor-physics-customization-and-model-benchmarking-coming-to-nvidia-isaac-sim-and-nvidia-isaac-lab/
- https://developer.nvidia.com/blog/bridging-the-sim-to-real-gap-for-industrial-robotic-assembly-applications-using-nvidia-isaac-lab/
- https://developer.nvidia.com/blog/build-custom-synthetic-data-generation-pipelines-with-omniverse-replicator/
- https://developer.nvidia.com/blog/building-a-synthetic-motion-generation-pipeline-for-humanoid-robot-learning/
- https://developer.nvidia.com/blog/building-generalist-humanoid-capabilities-with-nvidia-isaac-gr00t-n1-6-using-a-sim-to-real-workflow/
- https://developer.nvidia.com/blog/generating-synthetic-datasets-isaac-sim-data-replicator/
- https://developer.nvidia.com/blog/isaac-sim-and-isaac-lab-are-now-available-for-early-developer-preview/
- https://developer.nvidia.com/blog/simplify-generalist-robot-policy-evaluation-in-simulation-with-nvidia-isaac-lab-arena/
- https://developer.nvidia.com/isaac
- https://developer.nvidia.com/isaac/sim
- https://developers.dataloop.ai/notebooks/notebooks/metrics
- https://developers.dataloop.ai/onboarding/09_model_management
- https://dl.acm.org/doi/10.1145/3725730
- https://docs.cvat.ai/docs/account_management/sso/
- https://docs.cvat.ai/docs/annotation/auto-annotation/segment-anything-2-tracker/
- https://docs.cvat.ai/docs/products/enterprise/
- https://docs.dataloop.ai/docs/active-learning-pipeline
- https://docs.dataloop.ai/docs/score-analytics
- https://docs.dataloop.ai/docs/task-allocation-methods
- https://docs.encord.com/platform-documentation/Annotate/annotate-projects/annotate-project-analytics
- https://docs.encord.com/platform-documentation/Annotate/automated-labeling/annotate-sam
- https://docs.foxglove.dev/api
- https://docs.foxglove.dev/changelog
- https://docs.foxglove.dev/docs/data
- https://docs.foxglove.dev/docs/getting-started/frameworks/ros2
- https://docs.humansignal.com/guide/auth_setup
- https://docs.humansignal.com/guide/ground_truths
- https://docs.humansignal.com/guide/quality
- https://docs.isaacsim.omniverse.nvidia.com/5.1.0/installation/install_advanced_cloud_setup_aws.html
- https://docs.isaacsim.omniverse.nvidia.com/latest/replicator_tutorials/tutorial_replicator_cosmos.html
- https://docs.labelbox.com/docs/foundry-model-assisted-labeling
- https://docs.labelbox.com/docs/model-metrics
- https://docs.labelbox.com/docs/similarity
- https://docs.labelbox.com/docs/single-sign-on
- https://docs.omniverse.nvidia.com/extensions/latest/ext_replicator.html
- https://docs.roboflow.com/annotate/model-assisted-labeling
- https://docs.roboflow.com/datasets/dataset-health-check
- https://docs.roboflow.com/deploy/model-monitoring
- https://docs.roboflow.com/train/train
- https://docs.roboto.ai/
- https://docs.snorkel.ai/docs/25.4/user-guide/intro/active-learning-weak-supervision/
- https://docs.voxel51.com/brain.html
- https://docs.voxel51.com/tutorials/detection_mistakes.html
- https://encord.com/active/
- https://encord.com/blog/accelerating-robotics-vla-segmentation-with-sam-3/
- https://encord.com/blog/achieving-annotation-consensus-strategies-for-high-agreement-datasets/
- https://encord.com/blog/active-learning-machine-learning-guide/
- https://encord.com/blog/best-data-annotation-tools-for-physical-ai/
- https://encord.com/blog/best-lidar-annotation-platform/
- https://encord.com/blog/data-agents/
- https://encord.com/blog/data-curation-for-computer-vision/
- https://encord.com/blog/data-management-tools-for-computer-vision/
- https://encord.com/blog/data-quality-metrics/
- https://encord.com/blog/data-versioning/
- https://encord.com/blog/error-analysis-object-detection-models/
- https://encord.com/blog/interrater-reliability-krippendorffs-alpha/
- https://encord.com/blog/physical-ai-suite/
- https://encord.com/blog/top-multimodal-annotation-tools/
- https://encord.com/physical-ai/
- https://encord.com/pricing/
- https://encord.com/security/
- https://foxglove.dev/blog/best-practices-for-processing-and-analyzing-robotics-data
- https://foxglove.dev/blog/foxglove-receives-soc2-certification
- https://foxglove.dev/blog/the-announcements-from-foxglove-at-actuate-2025
- https://foxglove.dev/product
- https://foxglove.dev/product/visualization
- https://foxglove.dev/robotics/the-best-tools-for-rosbag-visualization-in-2025
- https://foxglove.dev/robotics/what-is-multimodal-data-visualization
- https://foxglove.dev/security
- https://github.com/NVIDIA-AI-Blueprints/data-flywheel
- https://github.com/NVIDIA/Isaac-GR00T
- https://github.com/Physical-Intelligence/openpi
- https://github.com/google-deepmind/open_x_embodiment
- https://github.com/haosulab/ManiSkill
- https://github.com/huggingface/lerobot
- https://github.com/huggingface/lerobot-dataset-visualizer
- https://github.com/huggingface/lerobot-dataset-visualizer/blob/main/README.md
- https://github.com/isaac-sim/IsaacGymEnvs/blob/main/docs/domain_randomization.md
- https://github.com/isaac-sim/IsaacLab
- https://github.com/rerun-io/rerun
- https://github.com/roboto-ai/roboto-python-sdk
- https://github.com/voxel51/fiftyone-plugins/blob/main/plugins/brain/README.md
- https://github.com/voxel51/fiftyone-skills/blob/main/skills/fiftyone-dataset-curation/SKILL.md
- https://github.com/voxel51/fiftyone/blob/main/skills/fiftyone-dataset-curation/SKILL.md
- https://github.com/voxel51/reconstruction-error-ratios
- https://huggingface.co/blog/jeffboudier/soc2-iso27001-ai-compliance-guide
- https://huggingface.co/blog/lerobot-datasets
- https://huggingface.co/blog/lerobot-datasets-v3
- https://huggingface.co/blog/pi0
- https://huggingface.co/blog/robotdata/score-lerobot-episodes
- https://huggingface.co/docs/hub/audit-logs
- https://huggingface.co/docs/hub/enterprise-sso
- https://huggingface.co/docs/lerobot/en/index
- https://huggingface.co/docs/lerobot/lerobot-dataset-v3
- https://huggingface.co/docs/lerobot/so101
- https://huggingface.co/enterprise
- https://huggingface.co/lerobot/pi05_base
- https://humansignal.com/goenterprise/
- https://inference.roboflow.com/
- https://isaac-sim.github.io/IsaacLab/main/source/experimental-features/newton-physics-integration/sim-to-real.html
- https://kili-technology.com/product/enterprise-security-compliance
- https://labelbox.com/blog/model-foundry-automating-data-tasks-with-foundation-models/
- https://labelbox.com/company/security/
- https://labelbox.com/guides/automatically-label-images-with-99-accuracy-using-foundation-models/
- https://labelbox.com/guides/how-to-create-a-quality-strategy-for-your-data-labeling-project/
- https://labelbox.com/guides/how-to-evaluate-object-detection-models-using-labelbox-model-foundry/
- https://labelbox.com/guides/how-to-uncover-model-errors-with-labelbox-model/
- https://labelbox.com/product/annotate/
- https://labelbox.com/product/catalog/
- https://labelbox.com/product/model/foundry/
- https://labelbox.com/product/platform/
- https://labelstud.io/guide/ts+video.html
- https://labelstud.io/learningcenter/encord-annotation-quality-metrics/
- https://learn.g2.com/best-data-labeling-tools
- https://medium.com/@encord/2025-data-labeling-platform-trends-tools-workflows-and-automation-insights-for-ml-teams-1a6a2b065338
- https://nucleus.scale.com/docs/autotag
- https://nvidianews.nvidia.com/news/nvidia-announces-major-release-of-cosmos-world-foundation-models-and-physical-ai-data-tools
- https://rerun.io/docs/overview/what-is-rerun
- https://research.nvidia.com/labs/gear/gr00t-n1_5/
- https://roboflow.com/auto-label
- https://robotics-transformer-x.github.io/
- https://sacra.com/c/surge-ai/
- https://scale.com/blog/nucleus-3d
- https://scale.com/blog/nucleus-simplified
- https://scale.com/blog/physical-ai
- https://scale.com/blog/soc2-hipaa
- https://scale.com/donovan
- https://scale.com/physical-ai
- https://security.roboflow.com/
- https://securityboulevard.com/2026/04/11-sso-compliance-requirements-compared-soc-2-iso-27001-hipaa-pci-dss-and-gdpr/
- https://segments.ai/blog/mcap-vs-ros-bag-simplifying-multi-modal-sensor-data-in-robotics/
- https://segments.ai/data-labeling/3d-point-cloud/
- https://segments.ai/data-labeling/multi-sensor/
- https://siliconangle.com/2026/02/26/physical-ai-data-infrastructure-startup-encord-lands-60m-accelerate-intelligent-robot-drone-development/
- https://skywork.ai/blog/labelbox-ai-review-2025-annotate-model-foundry-pricing/
- https://snorkel.ai/blog/enterprise-data-compliance-and-security-upgrades-snorkel-flow-2024-r3/
- https://snorkel.ai/data-centric-ai/weak-supervision/
- https://trust.superannotate.com/
- https://voxel51.com/blog/powering-physical-ai-with-voxel51-and-databricks
- https://voxel51.com/blog/unlock-nvidia-neural-reconstructions-and-high-fidelity-simulations
- https://voxel51.com/blog/vla-models-data-centric-ai-robotics
- https://voxel51.com/fiftyone
- https://voxel51.com/security
- https://wangzhijie.me/assets/pubs/fse25-vlatest.pdf
- https://www.businesswire.com/news/home/20250612297482/en/Encord-Launches-Unified-Platform-to-Accelerate-Physical-AI-Development-Across-Robotics-Autonomous-Vehicles-and-Drones
- https://www.businesswire.com/news/home/20251112126106/en/Foxglove-Raises-$40-Million-Series-B-to-Power-the-Future-of-Physical-AI
- https://www.cnx-software.com/2025/05/02/so-arm101-open-source-dual-robotic-arm-kit-works-with-hugging-faces-lerobot/
- https://www.cvat.ai/enterprise
- https://www.cvat.ai/pricing/enterprise
- https://www.cvat.ai/resources/blog/3d-point-cloud-annotation
- https://www.cvat.ai/resources/blog/robotics-data-annotation
- https://www.cvat.ai/resources/changelog/sam2-ai-agent-tracking
- https://www.cvat.ai/resources/changelog/video-annotation-sam-2
- https://www.labelvisor.com/top-5-data-annotation-providers-powering-physical-ai-and-embodied-systems/
- https://www.nvidia.com/en-in/omniverse/cloud/platform-as-a-service/
- https://www.nvidia.com/en-us/ai/cosmos/
- https://www.nvidia.com/en-us/case-studies/lightwheel/
- https://www.nvidia.com/en-us/glossary/data-flywheel/
- https://www.nvidia.com/en-us/use-cases/robot-learning/
- https://www.pixeltable.com/blog/multimodal-annotation-tools-comparison-2025
- https://www.prolific.com/physical-ai
- https://www.roboto.ai/
- https://www.superannotate.com/blog/ai-assisted-data-labeling
- https://www.superannotate.com/blog/best-genai-fine-tuning-tools-for-enterprises
- https://www.superannotate.com/blog/how-to-build-llm-judges-superannotate-aws
- https://www.therobotreport.com/encord-releases-ebind-multimodal-embedding-model-ai-agents/
- https://www.universal-robots.com/news-and-media/news-center/universal-robots-scale-ai-launch-imitation-learning-system-accelerate-ai-training-lab-to-factory/
- https://www.v7darwin.com/blog/consensus-stage
- https://www.v7labs.com/blog/sam-auto-annotate
- https://www.v7labs.com/darwin
- https://www.v7labs.com/darwin/changelog
- https://www.v7labs.com/darwin/video-annotation
- https://www.v7labs.com/security