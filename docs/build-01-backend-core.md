# Build 01 — Backend core (toward the North Star)

Focus: BACKEND only (frontend redesign deferred). Advances NORTH-STAR.md "NOW" objectives.
Canonical tree: `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform`.
Discipline: test-first (write failing tests, then implement). Keep all existing tests green.

## Workstream A — Hardening (close the backend red-team lows)
See `docs/embodied-platform-redteam-2026-05-31.md`. Fix:
1. `/session` non-ASCII passcode → 500 ⇒ compare on `.encode()` bytes → 401 on mismatch.
2. `confidence` (AnnotationLabel) and `metrics` (ModelVersion) floats accept NaN/Inf → 500 / non-spec JSON
   ⇒ `allow_inf_nan=False` on those float fields (clean 422) AND `repository` writes `json.dump(allow_nan=False)`;
   register a `RequestValidationError` handler that serializes errors NaN-safely (defense in depth).
3. Deployments/simulations persist the raw caller `model_id` even when matched by name/version ⇒ store the
   resolved canonical `model['id']`.
4. Unbounded `labels` list / `metrics` dict ⇒ add `max_length` / key-count caps.
5. Corrupt or non-dict on-disk state ⇒ repository read degrades to `empty_state()` (or controlled 503), never 500.
6. HMAC principal binding `f"{actor}:{role}"` is non-injective ⇒ canonical, unambiguous encoding
   (length-prefixed or escaped) in `sign_principal` + verify; signatures are computed per-request so changing
   the scheme is safe. Add a test proving `sign(a,'b:c') != sign('a:b',c)`.

## Workstream B — Temporal-IoU QC + trained-ready gate (the differentiator, server-side)
New `api/embodied_platform/qc.py`:
- `temporal_iou(a, b)` over frame ranges (mirror the LeRobot temporal_iou definition; 0 if disjoint/degenerate).
- `score_task(task)` — coverage (fraction of episode frames labeled), validity (frame order/in-bounds/overlap),
  and, when ≥2 annotation tasks exist for the same episode, **inter-annotator agreement** via *optimal*
  (Hungarian) same-skill matching — not greedy.
- `dataset_qc(state, dataset_id, thresholds)` → a `QCReport` (per-episode coverage/agreement, pass/fail).
Schema: `QCThresholds` (defaults iou≥0.7, coverage≥0.9), `QCReport`, and a `trained_ready: bool` flag on Dataset.
Routes: `GET /datasets/{id}/qc` → QCReport; `POST /datasets/{id}/trained-ready` enforces the gate (409 if QC fails,
audited on success). admin/ml_engineer role.

## Workstream C — Real LeRobot ingest (kill the import stub)
New `api/embodied_platform/ingest.py`:
- Parse a LeRobot dataset root (local `file://`/path): read `meta/info.json` (fps, total_episodes, robot_type if
  present) and `meta/episodes.jsonl` (v2: `{episode_index, length, tasks}` per line). Materialize: ensure the
  Dataset exists, create an `Episode` per row (`episode_id`, `frame_count=length`). No new deps (JSON/JSONL only);
  if only parquet (v3) is present and pyarrow is unavailable, fail with a clear message (pluggable later).
- `POST /imports` actually RUNS ingest inside the mutate: queued→running→succeeded with a count message, or
  failed with the error; guard the path (reject traversal / non-existent). Add a tiny fixture LeRobot dataset
  under `backend/tests/embodied_platform/fixtures/lerobot_demo/`.

## Verify
- `cd backend && <venv> -m pytest tests/embodied_platform -q` → all green (old + new).
- Re-run the 6 backend red-team repros → now 4xx/handled, never 500.
- Adversarial pass on the NEW ingest + QC surface (path traversal in source_uri, malformed/huge meta, degenerate
  labels, gate bypass) with executable repros.
