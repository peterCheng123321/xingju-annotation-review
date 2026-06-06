# Embodied Labeler — Robot-Connect Infra (pre-arm) — Design Spec

**Date:** 2026-06-06
**Branch:** `embodied/labeler` (build in place)
**Status:** Approved design → to be turned into an implementation plan (writing-plans)
**Source review:** `docs/embodied/robot-connection-readiness-2026-06-05.md` (findings referenced by id: B1–B3, H1–H2, L1–L5)

## 1. Goal & scope

The physical robot arm arrives soon; the **arm-specific bits** (real camera keys, gripper/proprio state-dim, fps, morphology) are confirmed *then*. **Before** it arrives, build all the **labeler-side connect infra** so a recorded LeRobot dataset can be discovered, an episode picked, labeled, and the labels round-tripped back into the fork's `lerobot.annotations` — proven against a real dataset and an offline fixture, with only the arm's morphology config pending.

**Confirmed scope (operator decisions, 2026-06-06):**
- **Depth:** full vertical slice (import/discover → pick → label → export round-trip, picker UI included) **+ thin multi-user** (stable per-workstation identity; concurrent labeling of *distinct* episodes).
- **Proven against:** `lerobot/droid_100` (real v3.0 stand-in) **+ a locally-generated synthetic LeRobot fixture** (offline/deterministic CI).
- **Coexistence:** build **in place on `embodied/labeler`**; the current hardcoded demo becomes one episode in the picker and keeps working as a zero-config fallback. Frontend changes stay surgical (the file `assets/embodied/embodied.js` is being actively edited — a `pending_sync` offline-queue is mid-addition; re-check its state before each edit).

**Out of scope / deferred to the arm or later:** real morphology config (camera keys, proprio indices, fps — parameterized now, values set later); rich multi-lane / multi-camera proprio **UI** (Gap A polish — extraction is channel-general now); thick reviewer workflow (assignment, dispute queue, aggregates — Gap E, ~3-wk fast-follow); VLM/SAM proposals (Gap G); a real DB/backup (stay on in-place JSONL + document a backup hook).

## 2. Verified facts this design rests on

- **Recorder exists (fork):** `lerobot-trajectory-qc/src/lerobot/scripts/lerobot_record.py` → `record_loop()` → `dataset.add_frame()` / `dataset.save_episode()` writes a LeRobotDataset to `cfg.dataset.root`. The live stream is solved upstream; this build consumes recorded episodes.
- **Round-trip target exists (fork):** `lerobot/annotations/io.py::read_segments/write_segments` read/write `<dataset_root>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl` — **one file per annotator per dataset, `episode_index` as the row discriminator** (confirmed via `quality/viewer.py:22`, gold at `meta/annotations/_gold/…`).
- **Schema (fork):** `lerobot/annotations/schema.py::SubtaskSegment` has fields `annotator_id, episode_index, start_frame, end_frame, skill_id, instruction_text?, ts_client?, schema_version`. **No `success`**, **no `model_config`** → Pydantic ignores extras, so a labeler-written `success` is silently dropped (not rejected). Frame bounds are `ge=0` + `start<end` only (no upper bound — same lax bounds as the labeler).
- **v3.0 combined-file layout:** all episodes concatenated — one MP4 per camera (`videos/<key>/chunk-000/file-000.mp4`), one Parquet (`data/chunk-000/file-000.parquet`); per-episode offsets in `meta/episodes/*.parquet`: `from_timestamp/to_timestamp` (video seek/dur), `dataset_from_index/dataset_to_index` (proprio row slice), `length`, `tasks`. (Established in `scripts/prep_embodied_demo.py`.)
- **Backend today:** only `POST/GET /api/embodied/segments` (`routes.py:62,97`); CORS localhost-only (`main.py:44-53`); no runner in repo. Annotations write to `XINGJU_EMBODIED_DATA_ROOT` default `backend/data/embodied/`, path `<episode_id>/meta/annotations/<annotator>/subtask_segments.v1.jsonl`.
- **Frontend today:** hardcoded `EPISODE_ID='demo_episode'`, `episode_index: 0`, static video src; loaders fetch fixed `assets/embodied/*` paths; throwaway `crypto.randomUUID()` annotator id.

## 3. Architecture (Approach A — materialize-per-episode, cached)

```
lerobot_record.py (fork) ──► LeRobotDataset at $XINGJU_EMBODIED_DATASET_ROOT
backend:
  GET /datasets                         → configured datasets (incl. built-in demo)
  GET /datasets/{id}/episodes           → lerobot_reader, fresh each call (live discovery)
  GET /datasets/{id}/episodes/{ix}      → episode_materializer (cached) → bundle URLs + authoritative meta + gold
  static mount                          → serve cache/bundle + demo assets
  POST/GET /api/embodied/segments       → read-modify-write dataset's meta/annotations/<ann>/…  (episode_index discriminator)
frontend:
  ?dataset=&episode= → addressing → load materialized bundle (existing loaders) → label → POST
fork:
  lerobot.annotations.io.read_segments(dataset_root/meta/annotations/<ann>/…) → in-place round-trip ✓
```

## 4. Components & interfaces

### 4.1 `lerobot_reader` (backend, pure read — no ffmpeg)
- `list_episodes(dataset_root) -> list[EpisodeMeta]` and `get_episode_meta(dataset_root, ix) -> EpisodeMeta`.
- `EpisodeMeta`: `episode_index, length, fps, task, camera_keys: list[str], from_timestamp, to_timestamp, dataset_from_index, dataset_to_index` (per primary camera; multi-camera carried but UI uses primary).
- Reads `meta/info.json` (fps, feature shapes, camera keys) + `meta/episodes/*.parquet`. Generalizes `prep_embodied_demo.py::_episode_meta()`. **Fresh on every call** (live discovery); an episode appears only once its row is present (post-`save_episode()`), giving the half-write guard for free.
- Depends on: `pyarrow`. Testable against the synthetic fixture with no network.

### 4.2 `episode_materializer` (backend, depends on ffmpeg)
- `materialize(dataset_root, ix, *, camera_key, proprio_channels) -> BundlePaths`. Idempotent: if the cache dir exists and is complete, return it; else build.
- Produces, under `<cache>/<dataset_id>/ep<ix>/`: `clip.mp4` (ffmpeg seek `from_timestamp`, dur `to-from`), `proprio.json` (parquet slice `[dataset_from_index:dataset_to_index]`, selected channel(s)), `sprite.png`, `episode_meta.json` (authoritative `fps`, `total_frames`, `dataset_from_index`, `camera`, `task`, `episode_index`).
- Reuses prep's ffmpeg/ffprobe + parquet logic, generalized: `camera_key` + `proprio_channels` resolved from `info.json` (DROID defaults: camera `exterior_image_1_left`, proprio = last state dim). **Authoritative `total_frames` / `dataset_from_index` written here fix H1** (frontend frame index maps to parquet rows).
- ffmpeg/ffprobe stderr captured and surfaced (fix review #16). Missing ffmpeg → clear 503 with remediation text.

### 4.3 Episode routes (backend, new)
- `GET /api/embodied/datasets` → `[{id, label, kind: "lerobot"|"demo", episode_count}]`. **v1 sources:** the built-in demo (`id="demo"`) + **one** configured LeRobot root at `$XINGJU_EMBODIED_DATASET_ROOT` (`id="recorded"`, fixed slug). Multiple datasets / parent-of-roots is a later extension, not v1.
- `GET /api/embodied/datasets/{id}/episodes` → `[{episode_index, task, length, fps, has_annotations: bool}]` (via reader).
- `GET /api/embodied/datasets/{id}/episodes/{ix}` → `{video_url, sprite_url, proprio_url, meta, gold: SubtaskSegment[] | null}` (materialize-if-needed; gold from `meta/annotations/_gold/` if present).
- Static mount serving `<cache>/…` and the existing `assets/embodied/` demo bundle.

### 4.4 Annotation routes (backend, modified)
- Request/response gain `dataset_id`. Annotations persist to `<dataset_root>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl` (fork-native path) — **not** the old per-episode dir. For the demo (no dataset root), fall back to `XINGJU_EMBODIED_DATA_ROOT` with a synthetic dataset folder so behavior is uniform.
- **POST = read-modify-write**: load existing file, drop this annotator's rows where `episode_index == ix`, append the posted segments (stamped with the real `episode_index`), atomic `tmp`+`fsync`+`os.replace`. Preserves other episodes' rows in the same file (correct multi-episode semantics).
- **GET** returns this annotator's rows filtered to `episode_index == ix` (keeps the legacy-tolerant per-line read).
- **Frame bound (H2):** schema/route reject `end_frame > total_frames` (length looked up via reader). Frontend also clamps on commit.
- Concurrency: thin multi-user = distinct annotators (distinct files) on distinct episodes → no contention. Same-annotator-two-tabs remains last-writer-wins on their own file (document; add `ts_client`-based note, full fix out of scope).

### 4.5 Frontend (surgical)
- **Picker:** datasets → episodes list (task / length / `has_annotations`), click loads. Minimal markup + a small render module; no redesign of the labeler.
- **Addressing:** parse `?dataset=&episode=`; set `currentDatasetId`, `currentEpisodeId`, `currentEpisodeIndex`, and asset URLs from `GET …/episodes/{ix}`. Replaces the `EPISODE_ID` const and the hardcoded `episode_index: 0` in `commitSegment` (fixes B3). Demo = built-in dataset; no params → demo (zero-config fallback).
- **Loading:** reuse `loadEpisodeMeta` / gold / gripper / video loaders unchanged, pointed at the bundle URLs (this is why Approach A is non-invasive).
- **Identity:** `annotator_id` from config/URL (`?annotator=`), persisted and **not auto-regenerated**; provisioned per workstation. Surfaces the active id in the UI.

### 4.6 Config / ops (part of "infra ready")
- `XINGJU_EMBODIED_DATASET_ROOT` — recorder output root (or parent of roots).
- `XINGJU_EMBODIED_CACHE_ROOT` — materializer cache (default under `backend/data/`).
- `XINGJU_CORS_ORIGINS` — comma-split env-driven CORS (replaces hardcoded localhost list) so a second workstation works.
- `scripts/dev.sh` / `make dev` — brings up static server (:8000) + uvicorn (:8001) from `backend/.venv`; short README "Running locally". Fixes the no-runner + localhost-CORS ops gaps.

## 5. Data model / schema unification (L4)
- One `SubtaskSegment`, identical in labeler `backend/api/embodied/schema.py` and fork `lerobot/annotations/schema.py`. **Add nullable `success: bool | None` to the fork schema** (trivial cross-repo edit) so `read_segments` round-trips `success` losslessly — the field carries the failure/success-triage signal that is the product's point.
- Round-trip contract test: labeler-written JSONL → `lerobot.annotations.io.read_segments` → equal segment set incl. `success`.

## 6. Error handling / edge cases
- No `$XINGJU_EMBODIED_DATASET_ROOT` → `/datasets` returns demo only; labeler works as today.
- Episode mid-write → absent from reader until `save_episode()` completes (no half-read).
- No gold for an episode → IoU lane hidden, labeler fully usable.
- ffmpeg missing / parquet unreadable / bad camera key → explicit error with remediation, not a bare traceback.
- Frames bounded to `total_frames`; malformed annotation lines tolerated on read, rejected on write.
- Backend unreachable → existing localStorage fallback retained (with the storage-mode banner).

## 7. Parameterized-but-pending-the-arm
Camera key(s), proprio channel index(es), and fps are read from `info.json` with **DROID defaults**; when the arm lands, its morphology is a config value, not a code change. Bimanual/multi-camera and the stacked multi-channel proprio **UI** are deferred; the **extraction** is already channel-general.

## 8. Testing (proves "ready" before the arm)
- **Synthetic LeRobot v3.0 fixture generator** (test helper): 2–3 episodes, 1 camera, 1 proprio channel, valid `meta/info.json` + `meta/episodes/*.parquet` + a tiny real MP4. Enables offline/deterministic pytest.
- **Unit:** `lerobot_reader` (episode list/meta), `episode_materializer` (clip frame count, proprio slice length == episode length, authoritative meta), annotation read-modify-write (episode_index partitioning; other episodes preserved), frame-bound rejection.
- **Round-trip parity:** labeler write → fork `read_segments` reads back losslessly incl. `success`.
- **Integration (network-gated, skippable):** `lerobot/droid_100` — list episodes, materialize ep 0 & 1 distinctly, label both, verify distinct annotation rows.
- **Frontend:** `?dataset=&episode=` addressing sets identity + asset paths; picker loads; demo fallback with no params. Keep `embodied-design-audit.mjs`.
- All existing backend tests (19) stay green.

## 9. Traceability to readiness findings
B1 → §4.3 episode routes. B2 → §4.1/§4.2 reader+materializer (local root, per-episode bundle, generalized morphology). B3 → §4.5 addressing. H1 → §4.2 authoritative meta. H2 → §4.4 frame bound. L1 → §4.4 annotations into dataset tree. L2 → §4.1 fresh-each-call discovery. L3 → §4.4 fork-native path + episode_index. L4 → §5 schema unification. L5 → §6 + §8 (write-side validity so the strict fork reader never chokes). Thin multi-user → §4.5 stable identity + §4.4 per-annotator files.

## 10. Open risks
- **Materialization latency** on first open of a long episode (mitigate: cache; optional batch prewarm later — YAGNI now).
- **Combined-MP4 size** for `droid_100` (~175 MB) downloaded once by the materializer host; fine for a workstation, note for CI (use the synthetic fixture there).
- **Cross-repo schema edit** to the fork — coordinate so the fork's `read_segments` consumers expect `success`.
- **Live-edited `embodied.js`** — re-read before each edit; keep changes additive.
