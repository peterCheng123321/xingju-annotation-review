# Catch-up backlog — robustness + backend examination (2026-05-31)

Two adversarial/verified sweeps over the committed baseline. Severity calibrated for an internal, single-node, HMAC-gated tool. Each finding was re-run/re-read against source.

## Robustness (7)

### [HIGH] Cross-dataset episode identity makes the 2nd imported dataset unannotatable
- `backend/api/embodied_platform/routes.py:250-256 and 456-460` · data-integrity
- repro: Import lerobot_demo from two paths as alpha and beta, then annotate beta episode_000000 returns 422 while alpha returns 200.
- fix: Key episode identity on dataset_id plus episode_id in _require_episode_in_dataset and create_episode line 401.

### [LOW] Role/actor signature binding (the escalation defense) is not regression-tested
- `backend/tests/embodied_platform/test_embodied_platform.py:230,1225,2007` · auth
- repro: python harness (saved /tmp/attack_auth.py, Probe 1): sess = client.post('/api/embodied-platform/session', json={'actor':'lowpriv','role':'annotator','passcode':PASSCODE}); client.patch('/api/embodied-platform/system/settings', headers={'X-E
- fix: Add a regression test asserting that a valid signature minted for a low write role, replayed with X-Embodied-Role swapped to a higher role (e.g. annotator->admin against PATCH /system/settings) and with X-Embodied-Actor swapped to a differe

### [LOW] POST imports 500 on non-finite fps in info.json
- `backend/api/embodied_platform/ingest.py:256` · unhandled-exception
- repro: info.json fps NaN or 1e400, POST imports returns 500.
- fix: Guard with math.isfinite or widen create_import except at routes.py 505 to ValueError and OverflowError.

### [LOW] POST imports 500 on null byte in source_uri
- `backend/api/embodied_platform/ingest.py:98-99` · unhandled-exception
- repro: POST imports source_uri with embedded NUL byte returns 500.
- fix: Add ValueError to the except tuple at ingest.py line 99.

### [LOW] PATCH system settings 500 on explicit null field
- `backend/api/embodied_platform/routes.py:864-869` · unhandled-exception
- repro: PATCH system settings body retention_days null returns 500.
- fix: Drop null provided keys before merging or add a generic ValidationError handler returning 422.

### [LOW] Persisted demo-state is validated for array-ness but never for element shape → a null/malformed element crashes module render (table blanks until storage cleared)
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/apps/embodied-platform/assets/embodied-platform.js:444-449 (validation gap); 484 + 499 (restore path); crash sinks 1597 (data module) and 1929-1932 (list modules)` · localStorage poisoning / resilience
- repro: In DevTools console on the app origin: localStorage.setItem('embodied-platform.demo-state.v3', JSON.stringify({version:3,saved_at:new Date().toISOString(),data:{datasets:[null],episodes:[],imports:[],annotation_tasks:[],training_jobs:[],mod
- fix: Harden the restore path so corrupted persisted state degrades to the fixture instead of crashing. Minimal: in isValidStoredDemoState require every element to be a plain object, e.g. `COLLECTIONS.every(c => Array.isArray(payload.data[c]) && 

### [INFO] Minted signatures are permanent replayable bearer credentials (no nonce/expiry)
- `backend/api/embodied_platform/routes.py:138-152` · auth
- repro: good = sign_principal('admin-actor','admin'); two separate POST /datasets with that header both succeed (200). No expiry/nonce path exists in verify.
- fix: Acceptable for the stated internal threat model. If signatures ever traverse an untrusted boundary, add an expiry/nonce bound into the signed message and verify it. No change required now.

## Backend examination (15)

### [HIGH] Episode identity keyed on episode_id alone — natural-key annotation of any 2nd imported dataset returns 422 (KNOWN HIGH: CONFIRMED UNFIXED)
- `backend/api/embodied_platform/routes.py:250-256, 459-460; ingest.py:165` · correctness
- repro: /Users/peter/Downloads/project/projects/backend/.venv/bin/python /tmp/repro_embodied.py  (EXAM 1). Import two LeRobot roots each with episode_index 0 -> two episodes both episode_id='episode_000000'. POST /annotation-tasks {dataset_id: B.id
- fix: Scope episode resolution to the dataset before matching the natural key: in _require_episode_in_dataset, first filter episodes to those whose dataset_id is in allowed_dataset_refs, then match on id/episode_id within that subset (instead of 

### [HIGH] Cross-dataset episode_id collision: a 2nd dataset's own episode is unannotatable (UNFIXED bug + coverage-illusion test)
- `backend/api/embodied_platform/routes.py (bug), backend/tests/embodied_platform/test_embodied_platform.py (gap):routes.py:219-256 (_resolve_reference / _require_episode_in_dataset); test gap at test_embodied_platform.py:401-419` · correctness / missing-edge-coverage
- repro: cd backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python -c "from api.embodied_platform.routes import _require_episode_in_dataset; from fastapi import HTTPException; s={'datasets':[{'id':'ds-1','name':'a'},{'id':'ds-2'
- fix: Unprotected intent: 'an episode is annotatable in its own dataset even when its episode_id collides with another dataset's.' Add a positive-case test: import LEROBOT_FIXTURE into two datasets (each gets episode_000000), then POST /annotatio

### [MEDIUM] Same root cause, 2nd call site: learning-queue conflates two datasets' identical episode_id (no dataset_id field); global dedup wrongly rejects a distinct episode
- `backend/api/embodied_platform/routes.py:750-779; schema.py:179-183` · correctness
- repro: /Users/peter/Downloads/project/projects/backend/.venv/bin/python /tmp/repro_learn.py — confirms 409 on the second distinct episode and that the queue cannot distinguish the two datasets' episode_000000.
- fix: Add an optional dataset_id to LearningQueueItemCreate and scope both the episode reference resolution and the active-duplicate dedup key by dataset (so dedup becomes (dataset_id, episode_id, reason, priority)). Persist the resolved canonica

### [MEDIUM] Ingest atomicity: verified correct — parse-before-mutate means a failed import leaves only the failed job, no partial dataset/episodes
- `backend/api/embodied_platform/routes.py:495-521; repository.py:125-138` · correctness
- repro: EXAM 5 in /tmp/repro_embodied.py.
- fix: Optional perf: parse the dataset root before entering repo.mutate so the exclusive file lock isn't held during disk I/O. Not required for correctness.

### [MEDIUM] create_episode dedups episode_id GLOBALLY, not per-dataset — a 2nd manually-created dataset cannot register a LeRobot-conventional episode id (KNOWN-OPEN; refined)
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/routes.py:401-402 (create_episode); contrast 456-463 (_materialize_episodes); contrast resolution at qc.py:353-360 and routes.py:250-256` · REST/reference-integrity consistency (inconsistent write paths)
- repro: POST /datasets {name:ds1,storage_uri:s3://a}; POST /datasets {name:ds2,storage_uri:s3://b}; POST /episodes {dataset_id:ds1.id, episode_id:'episode_000000', frame_count:100} -> 200; POST /episodes {dataset_id:ds2.id, episode_id:'episode_0000
- fix: Scope the manual-create uniqueness check to the resolved dataset, matching _materialize_episodes: after `dataset = _resolve_reference(...)`, check `any(_matches(ep, req.episode_id, ('episode_id',)) and ep.get('dataset_id') == dataset['id'] 

### [MEDIUM] QC greedy fallback (>MAX_OPTIMAL_GROUP) value is never asserted — only its runtime is; fail-closed under-estimate property is unprotected
- `backend/api/embodied_platform/qc.py (code), backend/tests/embodied_platform/test_embodied_platform.py (gap):qc.py:211-265 (_greedy_match_value / _best_match_value fallback), test gap at test_embodied_platform.py:1567-1602` · weak-assertion / missing-edge-coverage
- repro: cd backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python -c "from api.embodied_platform.qc import _greedy_match_value,_hungarian_max,temporal_iou; ra=[];rb=[]\nfor k in range(40):\n b=k*1000; ra+=[(b,b+50),(b+40,b+60)]
- fix: Unprotected intent: 'the >MAX_OPTIMAL_GROUP greedy fallback returns a valid agreement that under-estimates (never exceeds) the optimum — fail-closed.' Add a unit test on agreement() (or _best_match_value) with a >64 same-skill group of NON-

### [LOW] PATCH .../status silently nulls a previously-stored message when the body omits `message` (violates PATCH partial-update semantics; same-status no-op also wipes)
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/routes.py:259-266 (_transition_job), used by update_import_status:524, update_training_status:601, update_simulation_status:683, update_deployment_status:729, update_learning_item_status:782` · PATCH semantics (partial update / data loss)
- repro: Create training job; PATCH .../status {status:'running', message:'epoch 3/10 loss=0.2'} -> message stored. PATCH .../status {status:'running'} (no message) -> GET shows message=None. (Verified in-process: 'after running (no msg, same status
- fix: Make message a true partial field: only overwrite when provided. Either (a) pass the StatusUpdate model into _transition_job and use `req.model_dump(exclude_unset=True)` to decide whether to touch message, or (b) keep the signature but acce

### [LOW] Verbatim duplicate of `_matches` defined in two modules
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/qc.py:qc.py:314-315 duplicates routes.py:215-216 (identical body)` · DRY duplication
- repro: Static: grep -n '_matches' on both files shows two identical definitions.
- fix: Hoist one definition to a shared module (qc.py is the lower-level/pure module — put it there and import into routes, or create a tiny _identity.py). qc.py must stay FastAPI-free per its docstring, so define it in qc and `from .qc import _ma

### [LOW] Five status-PATCH handlers are near-identical boilerplate (per-collection handler duplication)
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/routes.py:update_import_status:524-537, update_training_status:601-614, update_simulation_status:683-696, update_deployment_status:729-742, update_learning_item_status:782-795` · DRY duplication (per-collection handlers)
- repro: Static: read the five PATCH handlers side by side.
- fix: This is genuine duplication, but a fully generic factory would obscure the per-route role dependency and response_model and is the kind of speculative abstraction the rubric warns against. Lowest-risk consolidation: extract the shared mutat

### [LOW] trained-ready TOCTOU re-verify inside the mutator is never exercised by any test
- `backend/tests/embodied_platform/test_embodied_platform.py (gap):code at routes.py:328-363 (esp. 347-351 in-lock re-check); no covering test (grep for concurrent/snapshot/stale on trained-ready: NONE)` · missing-edge-coverage
- repro: Remove routes.py:350-351 (the in-mutator report=_compute_qc(state,...) / _assert_qc_passes(report)) and run cd backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python -m pytest tests/embodied_platform -q -> still 96 pass
- fix: Unprotected intent: 'a dataset that stops passing QC between the snapshot read and the write lock must NOT be flipped trained_ready.' Add a test that monkeypatches _compute_qc to return a passing report on the first (pre-lock) call and a fa

### [LOW] Monitoring math: sim_success_rate has zero coverage; recent_audit_events pinned only by a tautological >=1
- `backend/tests/embodied_platform/test_embodied_platform.py (gap):code at routes.py:798-821 (sim_success_rate:820, recent_audit_events:819); weak assertion at test_embodied_platform.py:637` · weak-assertion / missing-edge-coverage
- repro: grep -n "sim_success_rate" backend/tests/embodied_platform/test_embodied_platform.py -> no monitoring assertion; only test_embodied_platform.py:637 touches recent_audit_events and asserts merely >=1.
- fix: sim_success_rate (unprotected intent: 'fraction of simulation jobs that succeeded, 0.0 on an empty fleet, never a 500'): create 2 simulation jobs, drive 1 to succeeded, GET /monitoring/overview and assert sim_success_rate==0.5; separately a

### [INFO] Job state machine: verified correct — succeeded is a terminal sink, failed/cancelled->queued retry works, status-skipping rejected
- `backend/api/embodied_platform/routes.py:65-71, 259-266` · correctness
- repro: EXAM 2 in /tmp/repro_embodied.py.
- fix: None — behaves as specified.

### [INFO] Error `detail` payload shape is inconsistent across error classes (str vs list vs dict)
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/routes.py:QC gate dict-detail at 322-325 (_assert_qc_passes); string details everywhere else (e.g. 88, 105, 212, 223, 265, 283); validation list-detail via _validation_exception_handler:900-902` · status-code / error-shape consistency
- repro: 403: POST /datasets as viewer -> detail is str. 422: POST /datasets missing fields -> detail is list. 409: POST /datasets/{id}/trained-ready on an episode with no tasks -> detail is dict {'message','reasons'}. (All verified in-process.)
- fix: Pick one machine-readable error contract. Cheapest, least-risk: leave FastAPI's string/list details as-is (they are FastAPI conventions) and make the QC-gate 409 the outlier you normalize — either flatten its reasons into the string detail,

### [INFO] Magic number 20 in monitoring overview, surfaced as a near-meaningless capped count
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/routes.py:819 (recent_audit_events=len(state["audit_events"][-20:]))` · magic numbers / naming
- repro: Static; also MonitoringOverview.recent_audit_events (schema.py:274) documents nothing about the 20-cap semantics.
- fix: Name the constant (e.g. RECENT_AUDIT_WINDOW = 20) and either report `total = len(state['audit_events'])` (a real count) or genuinely scope by recency (timestamp window). At minimum replace the literal and avoid building a slice solely to me

### [INFO] Dead-code pass: no dead code found
- `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/api/embodied_platform/routes.py:n/a` · dead code
- repro: grep -n for each helper/import across the package; all resolve to >=1 call site.
- fix: No action. Listed explicitly because the rubric names 'dead code' as a category and silence would be ambiguous.

## Feature shipped — keyboard-first rapid labeling (merged)

- Keyboard-first rapid segment labeling in the annotation viewer — make I/O mark-in/out + number-key skill assignment author REAL trajectory segments, feed those user-authored segments into the existing save-annotation payload, and keep Enter = save + auto-advance to the next queue item.
- Branch feat/fast-labeling → merged to codex/embodied-platform. examine.pass=True, break.pass=True.
- Introduced (medium, follow-up): INTRODUCED: saveAll catch-block reports ALL backend failures as a 'saved to loca; INTRODUCED: local-storage mode latches sticky for the session; a later backend-u