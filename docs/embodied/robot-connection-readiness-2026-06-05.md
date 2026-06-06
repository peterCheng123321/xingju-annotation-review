# Embodied Labeler — Robot-Connection Readiness Review

**Date:** 2026-06-05
**Branch:** `embodied/labeler`
**Trigger:** "We will be connecting this with a robot soon — do a final check-up."
**Method:** 5-dimension integration-boundary review (end-to-end episode trace · DROID/single-episode assumption inventory · backend ingestion gap · data integrity on real input · ops/deploy), every blocker/high finding adversarially re-verified against the actual source. 36 agents. Backend suite green (19/19) at time of review.

---

## Verdict: NO-GO as-is — but the gap is bounded, not a rewrite

"Connecting a robot" is **net-new build, not a check-up that finds a few bugs.** Today the tool labels **exactly one hardcoded demo episode** (DROID/Franka, `lerobot/droid_100`, ep 0, single exterior camera, 15 fps, gripper = last dim of `observation.state`). Every stage of the pipeline is wired to that one clip. A real robot's freshly-recorded episodes have **no door into the system** today.

The good news: the **per-episode labeling core is solid and tested** — the JKL/mark-in-out loop, IoU-vs-gold review, atomic save, undo/redo. What's missing is everything *around* one episode: the ability to address, ingest, distinguish, and export *more than one* episode. That's the existing gap-analysis's **Gap A + Gap B**, sized there at ~5–9 days. So: a focused 1–2 week build, not a teardown.

**The "NO-GO" is scoped to the repeatable, plural-episode pipeline — which depends on what "soon" means:**
- If "soon" = **one hand-staged proof-of-concept episode** (re-run `prep` for that episode, hand-author its `episode_meta.json`/`gold_segments.json`): **achievable today**, with the H1/H2 frame-correctness caveats below applied first so the labels actually map back to the trajectory.
- If "soon" = **point the tool at the robot's episodes and let people label them repeatably**: **NO-GO** until the P0 "episode spine" below exists. That's the real build.

**This review deliberately does NOT re-list the 35 internal-UX/a11y/micro-bug findings already in `code-review-2026-05-30.md`.** It is scoped to the robot-integration boundary only.

> **Method note — live working tree.** `embodied.js` was being edited *during* this review (2088 → 2145 lines; a `pending_sync` offline-queue is mid-addition to the save path). All `embodied.js` line numbers are a snapshot grounded against the file at review time; the *structural* findings (no episode addressing; `EPISODE_ID`/`episode_index` hardcoded) were re-confirmed against the current file and are unaffected. `routes.py`/`schema.py`/`main.py`/`embodied.html`/`prep_embodied_demo.py` citations were read directly and are stable.

---

## The one scoping question that reorders everything below

What does the robot actually emit? The punch-list below assumes the **dominant case: local LeRobot v3.0-format batch files** (MP4-per-camera + Parquet proprio/action, DROID-shaped). It changes if:

- **Different morphology** (bimanual, different DoF/state layout, different cameras/fps): items P0-3 and P1-6 grow, and Gap A's multi-camera/multi-channel UI may become required rather than optional. The hardcoded `gripper = state[-1]` and single-camera key break outright.
- **Live feed** (streaming telemetry off a running robot): **none of the file-import path applies.** This tool labels *recorded* episodes, not live streams. You'd first need a recorder that writes LeRobot-format episodes to disk; then this becomes the batch case.

---

## Root cause: there is no "episode" concept

All four confirmed blockers are facets of one thing — the system can address exactly one episode, named `demo_episode`, index `0`. To connect a robot you must introduce a per-episode addressing path. The three facets, each verified against source:

### B1 — No ingestion door (backend) · `blocker`
The entire backend embodied surface is `POST /api/embodied/segments` + `GET /api/embodied/segments` (`routes.py:62,97`) — plus `/healthz` and two events routes. **No** episode-list, episode-metadata, video-serving, or import route exists. `main.py:55-56` mounts no `StaticFiles`, so even the demo MP4 has no backend route — it's a static asset the page loads directly. Confirms gap-analysis **Gap B**.
> *Breaks when:* a lab records episodes 0..49 and wants to pick one to label. There is no server call to enumerate episodes, fetch one's meta, or stream its video.

### B2 — The only robot→tool path is a single-slot overwrite · `blocker`
`scripts/prep_embodied_demo.py` is the sole ingestion path and it is unfit for real robot data: **HF-Hub-only** (`REPO_ID="lerobot/droid_100"`, `hf_hub_download` at :103/:105 — no local-dir option), **DROID-hardcoded** (single camera `VIDEO_KEY` :26; `gripper = row[-1]` :157), writes **fixed filenames** (`demo_episode.mp4` :203, `.gripper.json` :206, `sprite.png` :207 — preparing ep1 overwrites ep0), and **never writes `episode_meta.json` or `gold_segments.json`** (those are hand-authored, committed in snapshot `2c8d47a`).
> *Breaks when:* the robot writes a fresh LeRobot dataset to a local disk path → prep can't read it; even with `REPO_ID` patched, importing a 2nd episode clobbers the 1st.

### B3 — The frontend hardcodes episode identity · `blocker`
`embodied.js:1725 const EPISODE_ID = 'demo_episode'` (never reassigned — storage key :1746, POST body :1855, GET query :1907) **and** `embodied.js:1288` stamps a literal `episode_index: 0` into every saved segment (carried through `segmentsForPersistence` :1737). The video `src` is static HTML (`embodied.html:93,96`), never repointed at runtime (no `switchEpisode`/`loadVideo` exists). On-disk proof: every saved line is `"episode_index":0` across all six annotator dirs.
> *Breaks when:* you label robot episode 5 → segments POST under `episode_id='demo_episode'` (full-replace overwrites the previous episode's file for that annotator) and carry `episode_index:0`. Downstream training cannot tell which real episode any label belongs to — provenance is destroyed.

**No save-side workaround exists.** Re-running prep per episode swaps the *displayed* video but every save still lands at the same `demo_episode` path with `episode_index:0` (verified — prep never touches `EPISODE_ID`/`episode_index`).

---

## High — silent-correctness hazards (the labels look fine but aren't)

These bite the moment *any* real episode flows, even one hand-staged episode. They're the dangerous ones because the tool stays green while the output is wrong.

### H1 — Frame indices are computed from the browser, not the dataset · `high`
`totalFrames() = frameOf(video.duration || 0)` (`embodied.js:685`); every `start_frame`/`end_frame` is derived from **decoded video duration × fps**, never from Parquet row indices. `episode_meta.total_frames` (167) is loaded nowhere (`grep total_frames` in JS → 0 hits).
> *Breaks when:* a real episode longer than the 15s trim, or whose transcode shifts frame count/fps from the parquet's nominal rate, is labeled → saved frames don't index the corresponding `observation.state`/`action` rows. Any consumer that aligns segments to the trajectory mislabels or silently drops frames.
> *Fix (M):* drive `total_frames` + `fps` from the dataset's `info.json` + `meta/episodes/*.parquet` (the authoritative source — **not** the hand-authored `episode_meta.total_frames`, which prep never writes), and stop trimming for real imports (or carry the `dataset_from_index` offset) so frame 0 == parquet row `dataset_from_index`.

### H2 — Frames are never bounded to episode length · `high`
`schema.py` validates `ge=0` and `start < end` only — **no upper bound** (`_check_frame_order` :29-38 has no max, no `total_frames` access). `routes.py` never loads episode length.
> *Breaks when:* an fps-rounding edge or a video slightly longer than its action stream lets the annotator mark `end_frame=168` on a 167-frame episode → schema accepts it → training slices `observation.state[...:168]` → IndexError / short slice. The demo's clean 167 never triggers it.
> *Fix (M):* `end_frame <= total_frames` at the schema/POST boundary; clamp `commitSegment` end to `totalFrames()`.

### H3 — Real annotations have no durable home · `high`
All labels land in `backend/data/embodied/` which is **fully gitignored** (`.gitignore: backend/data/embodied/*`; `git ls-files` shows only `.gitkeep` while six real JSONL files sit untracked). No DB, no backup. Atomic write protects a single writer only.
> *Breaks when:* a laptop is reimaged / the dir is cleaned / two tabs of the same annotator+episode auto-save concurrently (each POST is full-replace, `routes.py:80-85`) → hours of work gone, no operator-visible warning.
> *Fix (M):* back up the dir (cron rsync / nightly tarball) or persist to the already-present Postgres; add `updated_at` to detect 2-tab last-writer-wins; banner when storage flips to local-only.

### H4 — No trainable export · `high → folds into provenance work`
`GET /segments` reads only the calling annotator's file; there is no list-annotators, aggregation, or LeRobot-sidecar export endpoint. Combined with `episode_index:0` (B3), the per-annotator JSONL is a write-only dead end. *(The on-disk layout already mirrors LeRobot, so the export itself is mostly read-and-serialize once B3 is fixed.)*

---

## Medium — bite at the moment of real deployment / 2nd person / different robot

| # | Finding | Why it waits, why it matters | Fix |
|---|---|---|---|
| M1 | **Proprio plotted by array-index, not frame** (`embodied.js:1043`, `x = i/(arr.length-1)*W`). Already misaligned: 166 gripper samples vs 167 frames. | A real episode with different control-vs-camera rate stretches the grasp signal off the playhead → biased boundary labels — the exact cue this tool sells. | S — plot `x = frame_i/totalFrames*W`, pad/truncate to authoritative frame count. |
| M2 | **fps drives every boundary, set only by hand** (`VIDEO_FPS` :10, `frameOf`/`timeOfFrame` :39-40). | A wrong/missing `meta.fps` silently shifts every frame↔time conversion. Safe today only because fps is hand-authored. | S — fail loud if fps absent; source it from `info.json`. |
| M3 | **Prep hardcodes DROID morphology** (single camera, `state[-1]`, no action/joints/multi-cam/bimanual). | A different robot → wrong or absent proprio cue. Required work if morphology ≠ DROID. | M — read camera keys + proprio index from `info.json`; `--camera`/`--proprio-key`. |
| M4 | **Auth is a forgeable header**, safe only under localhost CORS (`routes.py:27-32`; `main.py:44-50`). | Robot host + labeler workstation on a LAN is the realistic topology. Open CORS → any host can read/forge labels by guessing a UUID. | L (stopgap S — env-var API key + env-driven CORS). |
| M5 | **CORS localhost-only + `allow_credentials`** (`main.py:44-53`). | Serve the page from a LAN IP → preflight fails → saves silently fall back to localStorage; operator thinks they're persisting. `credentials=True` forbids the `*` shortcut. | S — `XINGJU_CORS_ORIGINS` env var; loud UI banner on local-only fallback. |
| M6 | **No runner / README** — start procedure is one stale line in a 1000-line plan doc with a personal venv path (`~/.venvs/xingju-backend`) that ≠ checked-in `backend/.venv`. | A teammate can't bring the two halves up; wrong static port → CORS rejects every save. | S — `make dev` (both halves) + "Running locally" README block. |
| M7 | **GET silently drops validator-rejecting lines, POST full-replaces** (`routes.py:123-128`, `:80-85`). | A real/legacy/external JSONL with any rejected line → load returns a subset → next autosave permanently truncates the dropped lines, only a server warning. | M — GET returns dropped-count / `partial:true`; frontend blocks silent overwrite. |

---

## Minimal ordered punch-list to actually connect a robot

Assumes dominant case (local LeRobot-format batch). Effort: S < 1d · M 1–3d · L 3d+.

**P0 — the "episode" spine (without these you cannot label a real robot episode at all)**
1. **Backend episode routes (L):** `GET …/datasets/{id}/episodes` (parse `meta/episodes/*.parquet`), `GET …/episodes/{ix}` (task/fps/total_frames/camera keys/video URL), and a video-serving route (`StaticFiles` mount or range `FileResponse`) over a **local** LeRobot root. Reuse `prep_embodied_demo.py::_episode_meta()` server-side. → fixes **B1**.
2. **Frontend episode addressing (M):** read episode id/index from `?episode=<id>` or `episode_meta`, thread into `EPISODE_ID`, `commitSegment`'s `episode_index`, `video.src`, sprite, and asset fetch paths. → fixes **B3** (kills overwrite-collision + `episode_index:0`).
3. **Prep/import generalization (M):** accept `--source-root` (local dir); write a **per-episode** asset bundle including `episode_meta.json` (fps, total_frames, camera, episode_index — which it never writes today); parameterize camera key(s) + proprio channel (stop assuming `state[-1]`). → fixes **B2**.

**P1 — silent-correctness (do before trusting any labels you produce)**
4. **Frame↔row mapping (M):** authoritative `total_frames`/`fps` from meta; frame 0 == `dataset_from_index`. → **H1**.
5. **Write-path bounds (M):** `end_frame ≤ total_frames`; clamp on commit; ideally constrain `skill_id` to the active schema. → **H2**.
6. **Frame-pin proprio plot (S).** → **M1**.

**P2 — operational (do before a 2nd person or a non-localhost machine)**
7. **Runner + README (S).** → **M6**.
8. **Durable storage + backup + concurrency guard (M).** → **H3**, **M7**.
9. **Real auth + env-driven CORS before non-localhost (L; stopgap S).** → **M4**, **M5**.

**Export (folds out once P0-2 lands):** add list-annotators + LeRobot-sidecar export. → **H4**.

---

## Explicitly NOT connect-blockers (don't let these slow the launch)
- The 35 findings in `code-review-2026-05-30.md` (internal UX, a11y, micro-bugs) — real, but orthogonal to ingesting robot data.
- Gap A's rich multi-camera/multi-channel **UI** — only required now if the robot is bimanual/multi-camera (the *data*-side single-camera assumption in P0-3/M3 is the blocker; the fancy viewport is polish).
- Failure-rollout triage (Gap C), the **thick** reviewer workflow (Gap E — assignment, dispute queue, reviewer aggregates), self-serve CRUD (Gap F) — product roadmap, not connect prerequisites. *(The **thin** slice of multi-user — stable per-workstation identity + distinct-episode addressing — **is** in the connect; see re-sequenced P0 step 5.)*

---

## Addendum — scope confirmed: **live stream + repeatable multi-episode pipeline** (2026-06-05)

The operator confirmed the connect is a **live stream off a running robot**, feeding a **repeatable multi-episode pipeline** (not a one-off). That reframes the architecture — and the news is *better* than the batch framing implied: the two hard ends already exist in the LeRobot fork at `/Users/peter/Downloads/project/lerobot-trajectory-qc`. The gap is purely the middle.

```
Robot (live: teleop or policy)
   │   lerobot_record.py  ✅ EXISTS (fork): record_loop() → dataset.add_frame() per step
   │                                       → dataset.save_episode() per episode → cfg.dataset.root
   ▼
LeRobotDataset on disk (per-episode MP4 + Parquet, v3.0 combined-file layout, optional push_to_hub)
   │   ❌ THE GAP (this repo): no import/list/serve route · no live episode discovery ·
   │                          episode identity hardcoded · annotations land in a separate tree
   ▼
Labeler (this repo) → writes meta/annotations/<annotator>/subtask_segments.v1.jsonl
   │   lerobot.annotations.io.read_segments  ✅ EXISTS (fork): the round-trip consumer
   ▼
Training / QC / failure-triage
```

**So "live stream" does *not* mean the labeler ingests a socket.** The real-time capture is solved upstream by `lerobot_record.py`; the live robot lands as recorded LeRobot episodes on disk. The labeler's job is to consume those **repeatably as they appear** — which is the batch P0 spine (B1–B3) *plus* a freshness layer. The confirmed-medical `events`/`telemetry` backend (`PLATFORM_PLAN.md`) is unrelated — **no reuse there.**

> **Assumption:** the robot is captured via the LeRobot stack (`lerobot_record.py` / a per-robot `examples/*/record.py`). The evidence is strong — the labeler's `schema.py` names this exact fork, both live in the same parent dir, and the layout is LeRobot v3.0 throughout — so I treat it as the expected capture path, not a doubt. If their capture differs, the "live is solved upstream" reassurance changes, **but the labeler-side punch-list (B1–B3, H1–H2, L1–L5) does not** — those are about consuming recorded episodes, however they're produced.

### Live + pipeline-specific findings (beyond the batch report above)

| # | Finding | Evidence | Why it matters for *this* pipeline |
|---|---|---|---|
| **L1** | **Recorder↔labeler seam doesn't exist.** Labeler never *reads* episodes from anywhere; its `_data_root()` defaults to `backend/data/embodied/` (`routes.py:38-42`) — a tree separate from the recorder's `cfg.dataset.root`. | Labeler has no episode-read path (B1); recorder writes to `cfg.dataset.root` (fork `lerobot_record.py:403,427`). | Point the labeler's data root *at the recorded dataset* and write annotations **into that dataset's `meta/annotations/`** so `read_segments` finds them in place. |
| **L2** | **No live discovery / freshness.** The recorder appends episodes continuously; nothing polls/watches for new ones, and the v3.0 combined-file `meta/episodes.parquet` is *appended* during `save_episode()`. | No watch/poll anywhere; B1 import is one-shot at best. | A repeatable pipeline needs episode discovery (poll/watch `meta/episodes`) + a consistency guard so the labeler never reads a half-written episode index. |
| **L3** | **Export round-trip is semantically broken even though the layout matches.** Fork `io.py` reads `<dataset>/meta/annotations/<annotator>/subtask_segments.v1.jsonl`; labeler writes `<episode_id>/meta/annotations/<annotator>/…` with **every row `episode_index:0`** (B3). | fork `io.py:3-4,23-28`; labeler `routes.py:46` + `embodied.js:1288`. | The fork joins labels to episodes **by `episode_index`** — so today every label joins to episode 0. B3 isn't just provenance hygiene; it's what makes the round-trip *wrong*. Pin the path contract (per-episode-dir vs per-dataset-file) too. |
| **L4** | **Schema has already drifted from the fork.** Labeler `SubtaskSegment` adds `success: bool \| None` (`schema.py:27`); the fork's `SubtaskSegment` has **no `success`** and `read_segments` uses `model_validate_json` → `success` is silently dropped (or rejected if the fork ever sets `extra='forbid'`). | labeler `schema.py:27` vs fork `schema.py` (no success); fork `io.py:27`. | The pipeline's headline value (success/failure triage, Gap C) **dies at the boundary** — the one field that carries it doesn't survive into `lerobot.annotations`. "Kept in sync by hand" is already broken; unify the schema. |
| **L5** | **Fork reader is strict — no error tolerance.** Fork `read_segments` raises on the first line that fails validation; the labeler's GET deliberately *skips* bad lines. | fork `io.py:27` (no try/except) vs labeler `routes.py:123-128`. | A single malformed-JSON line or a genuine schema-drift line (e.g. a field the fork rejects) blows up the **whole-dataset** downstream read — one bad label fails the batch. *(Note: H2's out-of-range frames do **not** trigger this — the fork schema is equally lax on frame bounds, so they validate there too. The risk is malformed JSON / drift, not H2.)* |

### Re-sequenced P0 for live + pipeline
The batch P0 still holds, re-pointed at the recorder and made repeatable:
1. **Establish the seam (L1):** labeler reads episodes from, and writes annotations into, the recorder's LeRobotDataset root (`XINGJU_EMBODIED_DATA_ROOT` → `cfg.dataset.root`). Fixes the split-tree problem and makes the round-trip in-place.
2. **Episode spine (B1–B3):** list/serve/address episodes from that dataset; kill `episode_index:0` so the fork's join is correct.
3. **Live discovery (L2):** poll/watch `meta/episodes` for new episodes + half-write guard.
4. **Schema unification (L4) + write-path bounds (H1/H2/L5):** one shared `SubtaskSegment` (carry `success`), and bound frames so the strict downstream reader never chokes.
5. **Thin multi-user (the confirmed "multiple people"):** concurrent labeling of *distinct* episodes — a **stable per-workstation `annotator_id`** (replace the throwaway `crypto.randomUUID()` minted in localStorage) + the `?episode=` addressing from step 2 so two people on two episodes don't collide. **This is the part that fits the ~1–2 week connect** (no assignment, no review UI).

**Multi-user — thin vs thick (resolves the contradiction with the scope you picked).** Your selected scope said "multiple people." That splits:
- **Thin (in the connect, ~1–2 wks):** the step-5 carve above — distinct people label distinct episodes concurrently without colliding. This is what the estimate covers.
- **Thick (fast-follow, *not* in the connect, the ~3-wk Gap E):** assignment/tasking, dispute & reviewer queue, per-annotator IoU aggregates. Listed under "NOT connect-blockers" below — it's the productized reviewer workflow, deliberately deferred.

**Net for the confirmed scope:** still **NO-GO** for the repeatable live pipeline today — but the build is *smaller than a from-scratch recorder*, because capture (`lerobot_record.py`) and the annotation round-trip (`lerobot.annotations.io`) already exist. The work is the connective tissue (seam + spine + freshness + schema unification), ~1–2 weeks, and it should be built against the fork's `lerobot_record.py` output and `read_segments` contract from day one — not the hardcoded demo.
