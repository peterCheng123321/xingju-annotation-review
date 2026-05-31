# Backend code-quality review (2026-05-31)

5 dimensions, 30 findings → **25 confirmed** ({'high': 1, 'medium': 2, 'low': 17, 'info': 5}). Each adversarially re-read against source.

### [HIGH] Episode identity is keyed on episode_id alone in resolution + manual-create, but on (dataset_id, episode_id) everywhere else — imported datasets shadow each other and become unannotatable
- **correctness/correctness** · `backend/api/embodied_platform/routes.py:219-223, 250-256, 401, 453-460; ingest.py:165`
- Episode identity is inconsistent across the codebase. (a) Ingest derives every episode_id deterministically as f"episode_{index:06d}" starting at 0 (ingest.py:165), so ANY two imported LeRobot datasets collide on episode_000000, episode_000001, .... (b) _materialize_episodes dedups episodes PER-DATASET (`ep['dataset_id'] == dataset['id']`, routes.py:456-460), so import happily stores the same epis
- **Fix:** Make episode resolution dataset-scoped. _require_episode_in_dataset should look up the episode among the resolved dataset's episodes (filter state['episodes'] by the resolved dataset['id'] before matching episode_id) instead of calling the global _resolve_reference. Correspondingly, scope the manual

### [MEDIUM] Greedy QC-agreement fallback path is exercised but its VALUE is never asserted — a math regression ships green
- **test-quality/test-quality** · `backend/tests/embodied_platform/test_embodied_platform.py:1567-1602`
- qc._best_match_value falls back from optimal Hungarian to _greedy_match_value when a same-skill group exceeds MAX_OPTIMAL_GROUP (64). The unit tests in test_qc.py prove optimal != greedy on the small-group fixture (0.40 vs 0.333), but they only ever run the Hungarian branch (groups of size 2). The ONLY test that drives the greedy branch is test_qc_endpoint_is_bounded_against_pathological_same_skil
- **Fix:** Add a unit test in test_qc.py that calls _greedy_match_value (or _best_match_value with len > MAX_OPTIMAL_GROUP) on a fixture of NON-identical same-skill ranges where greedy and optimal differ, asserting the greedy value equals the known greedy result AND is <= the optimal result (the fail-closed lo

### [MEDIUM] trained-ready in-mutator re-verify (TOCTOU guard) is never tested actually firing
- **test-quality/test-quality** · `backend/tests/embodied_platform/test_embodied_platform.py:1101-1233`
- mark_dataset_trained_ready deliberately gate-checks twice: once on a lock-free snapshot (routes.py:345) and again inside the write mutator against the locked state (routes.py:350-351), explicitly 'to guard against a concurrent change since the snapshot' so a dataset that regressed between the snapshot read and the lock cannot flip trained_ready on a now-stale pass. Every test only exercises paths 
- **Fix:** Add a test that monkeypatches qc.dataset_qc (or repo.read) so the first (snapshot) call returns a passing report and the second (in-mutator) call returns a failing one, then assert the endpoint 409s AND trained_ready stays False / no audit event is written. This is the only way to prove the in-mutat

### [LOW] create_import runs the full LeRobot parse (up to 100k-line episodes.jsonl) while holding the exclusive write lock
- **correctness/concurrency** · `backend/api/embodied_platform/routes.py:495-521 (parse at 504)`
- parse_lerobot_root is invoked at routes.py:504 INSIDE the _mutate closure passed to repo.mutate, which holds both the process RLock and the fcntl LOCK_EX on state.json.lock for the whole call (repository.py:79-85). The parse does filesystem traversal, stats info.json, and json.loads up to DEFAULT_MAX_EPISODES=100_000 lines (ingest.py:200-224) — all while every other writer (and any concurrent work
- **Fix:** Mirror the trained-ready pattern: parse_lerobot_root(req.source_uri) before repo.mutate (outside the lock); on IngestError, take the lock only to append the failed job + audit; on success, take the lock and pass the already-parsed IngestResult into the mutator that creates the job, ensures the datas

### [LOW] dataset_qc gate fails the whole dataset if ANY episode lacks a segment task, contradicting its own docstring
- **correctness/correctness** · `backend/api/embodied_platform/qc.py:328-335 (docstring), 389-405`
- episode_pass = bool(segment_tasks) and coverage_pass and agreement_pass (qc.py:389); any failing episode sets overall_pass=False (390-391). So every episode in the dataset must carry >=1 trajectory_segment task or the entire dataset fails the trained-ready gate. The docstring (qc.py:328-335) reads 'The dataset passes only if every episode (with >= 1 segment task) meets both thresholds', whose pare
- **Fix:** If unannotated episodes should be exempt (matching the docstring), skip episodes with no segment tasks from the gate (episode_pass = True / continue when not segment_tasks) rather than forcing failure. If the strict 'every episode must be annotated' behavior is intended, fix the docstring to say so 

### [LOW] sim_success_rate divides succeeded by ALL simulation jobs including non-terminal ones, so queued/running jobs depress the reported rate
- **correctness/correctness** · `backend/api/embodied_platform/routes.py:809-820`
- sim_success_rate = len(succeeded) / len(all sim_jobs) (routes.py:809-810,820). The denominator counts jobs in any status (queued, running, failed, cancelled, succeeded). A 'success rate' that includes jobs which have not finished yet (queued/running) is not a meaningful success metric — submitting more queued sims monotonically lowers the displayed rate even though nothing has failed. Common defin
- **Fix:** Restrict the denominator to terminal jobs, e.g. terminal = [j for j in sim_jobs if j.get('status') in {'succeeded','failed','cancelled'}]; rate = len(sim_success)/len(terminal) if terminal else 0.0 — and decide whether cancelled should count. Add a test pinning the intended denominator.

### [LOW] Heavy filesystem ingest runs inside the exclusive write lock, blocking all readers and writers
- **concurrency-data/concurrency** · `backend/api/embodied_platform/routes.py:495-521`
- create_import calls parse_lerobot_root(req.source_uri) at line 504 from inside _mutate, i.e. while repo.mutate (repository.py:79-85) holds BOTH the threading.RLock and fcntl.flock(LOCK_EX). parse_lerobot_root does Path.resolve(strict=True), stats and opens meta/info.json, and reads + JSON-parses meta/episodes.jsonl line-by-line up to DEFAULT_MAX_EPISODES=100_000 rows (ingest.py:200-224, 227-261). 
- **Fix:** Mirror mark_dataset_trained_ready: parse outside the lock and pass the result into the mutator. Run the queued->running transition and parse_lerobot_root in the route body, catch IngestError there to record the failed job via a small mutate, and only call repo.mutate for the success path (_ensure_da

### [LOW] Unbounded audit_events combined with full-file rewrite makes every write's lock-hold time grow without limit
- **concurrency-data/data-integrity** · `backend/api/embodied_platform/repository.py:125-138`
- Every mutating route appends an audit row via _append_audit (routes.py:183-201, state['audit_events'].append at line 200) and there is NO trimming, capping, or rotation of audit_events anywhere in the codebase (grep for audit_events slicing/caps returns nothing; monitoring_overview line 819 only reads the last 20 for a count, it never prunes). _write_unlocked re-serializes the ENTIRE state dict — 
- **Fix:** Either cap audit_events on write (keep the last N, e.g. state['audit_events'] = state['audit_events'][-MAX_AUDIT:] inside _write_unlocked or in _append_audit), or move the audit log to a separate append-only file (one fsync-append per event) so it is not rewritten wholesale on every unrelated mutati

### [LOW] Degraded read coerces corrupt collections to empty, then the next mutate writes that back — recoverable corruption becomes permanent data loss
- **concurrency-data/data-integrity** · `backend/api/embodied_platform/repository.py:98-123`
- _read_unlocked deliberately degrades a corrupt/unexpected state file: a non-dict root, an unreadable file, or any collection whose value is not a list is silently replaced with empty_state()/[] (lines 104-119). For read-only endpoints this is the intended graceful-degradation behavior. The integrity hazard is the next step: mutate (repository.py:79-85) calls _read_unlocked, hands the already-coerc
- **Fix:** On the degraded-read path, before returning empty_state, rename/quarantine the corrupt file (e.g. state.json.corrupt-<ts>) so the original bytes survive a subsequent write, and log loudly at WARNING/ERROR. At minimum, refuse to write-back over a file that failed to parse as the expected shape unless

### [LOW] Error-body `detail` shape is inconsistent: string | object | list across the same API
- **api-design/api-design** · `backend/api/embodied_platform/routes.py:212, 223, 283, 322-325, 900-902`
- The `detail` field of error responses takes three different JSON shapes depending on which error path fires, with no documentation of the variance. (1) Almost every HTTPException uses a plain STRING detail: `_find` raises `detail=f"{collection} item not found"` (:212), `_resolve_reference` raises `detail=f"{collection} reference not found: {identifier}"` (:223), duplicate-create raises `detail=f"d
- **Fix:** Pick one convention and apply it everywhere. Lowest-churn option: keep `detail` always a string and move the QC reasons into a sibling key (e.g. raise `detail="dataset does not pass QC gate"` plus a structured body via a small JSONResponse, or fold the reasons into the string). Alternatively, standa

### [LOW] PATCH .../status treats same-status as a no-op that still rewrites message/updated_at — including for terminal `succeeded`
- **api-design/api-design** · `backend/api/embodied_platform/routes.py:259-266`
- `_transition_job` short-circuits the same-status case BEFORE consulting the transition table: `if current == status: job.update(message=message, updated_at=now_iso()); return` (:261-263). Because `JOB_TRANSITIONS["succeeded"] = set()` (terminal), a real transition out of `succeeded` is correctly 409'd — but a `succeeded -> succeeded` PATCH bypasses that check and mutates the job's `message` and `u
- **Fix:** Make the same-status case a true no-op (return the job unchanged without touching `updated_at`/`message`), or explicitly forbid any PATCH against a terminal `succeeded` job (raise 409) so terminal jobs are genuinely frozen. If re-stamping is intentional, document that PATCH status is not idempotent 

### [LOW] PATCH /system/settings accepts an empty patch as a 200 write and emits a spurious 'settings updated' audit event
- **api-design/api-design** · `backend/api/embodied_platform/routes.py:852-880`
- The PATCH /system/settings merge is correct (reads current, applies only `exclude_unset` fields, re-validates). But an empty body `{}` passes validation (every field on SystemSettingsPatch is optional), so `provided` is `{}`, the merge is a no-op, yet the route still performs a full repo write and appends an audit event with the fixed `detail="settings updated"` (:871-877). This pollutes the audit
- **Fix:** Short-circuit an empty/no-op patch (return current settings, optionally 400/422 if you want to reject empty PATCH), and make the audit detail enumerate the actually-changed keys (e.g. `detail=",".join(sorted(provided))`) so the audit trail records what changed rather than a constant.

### [LOW] Five status-update PATCH handlers share an identical 4-line mutator body (genuine DRY win)
- **maintainability/simplification** · `backend/api/embodied_platform/routes.py:524-537, 601-614, 683-696, 729-742, 782-795`
- update_import_status, update_training_status, update_simulation_status, update_deployment_status, and update_learning_item_status each contain a byte-for-byte identical _mutate body modulo the collection name and audit action string: `job = _find(state, <collection>, <id>); _transition_job(job, req.status, req.message); _append_audit(state, action=<action>, resource=<id>, detail=req.status, actor=
- **Fix:** Keep each route explicit (preserves per-route RBAC dependency + response_model + OpenAPI clarity — a generic route factory would fight FastAPI's wiring), but extract just the shared body:
```python
def _apply_status_update(state, *, collection, action, item_id, req, actor):
    item = _find(state, c

### [LOW] Vestigial "open" status token in learning-queue dedup can never match and disagrees with monitoring's active set
- **maintainability/correctness** · `backend/api/embodied_platform/routes.py:762-768, 818`
- The active-duplicate guard treats `status in {"queued", "running", "open"}` as active. But LearningQueueItem.status is typed JobStatus = {queued, running, succeeded, failed, cancelled} (schema.py:12,187); "open" is an AnnotationStatus value (schema.py:13) and the status is only ever set via StatusUpdate (JobStatus-typed) or the "queued" default — so "open" can NEVER occur on a learning item. It is
- **Fix:** Drop "open" from the line 767 set so both sites use the same `{"queued", "running"}`, and ideally hoist that to a module constant (e.g. `ACTIVE_JOB_STATUSES = {"queued", "running"}`) referenced by both 767 and 818 so they cannot drift again.

### [LOW] Job-model field quartet duplicated across 5 schemas (named schema duplication)
- **maintainability/maintainability** · `backend/api/embodied_platform/schema.py:71-76, 119-124, 157-162, 171-176, 185-190`
- ImportJob, TrainingJob, SimulationJob, Deployment, and LearningQueueItem each redeclare the identical async-job trailer: `status: JobStatus = "queued"` (Deployment uses the structurally-identical DeploymentStatus), `message: str | None = None`, `created_at: str`, `updated_at: str`, plus `id: str`. Five copies of the same 4-5 lines. A change to the job lifecycle shape (e.g. adding `started_at`) mus
- **Fix:** Introduce a `JobRecordMixin(StrictModel)` (or `TimestampedJob`) carrying `id/status/message/created_at/updated_at` and have the five concrete models inherit from their *Create model plus the mixin. Deployment can keep its DeploymentStatus override. This is low-risk because the field set is provably 

### [LOW] _matches helper duplicated verbatim across routes.py and qc.py
- **maintainability/simplification** · `backend/api/embodied_platform/routes.py:215-216`
- `_matches(item, identifier, fields)` is defined identically in routes.py:215-216 and qc.py:314-315 (`return any(str(item.get(field, "")) == identifier for field in fields)`). Two copies of the same reference-matching primitive that must stay in lockstep (both feed orphan-reference resolution and QC dataset/episode lookup). routes.py already imports from qc (`from .qc import DatasetNotFound, datase
- **Fix:** Define it once in qc.py (the lower layer) and `from .qc import _matches` in routes.py — or, if a leading-underscore cross-module import is disliked, promote it to a public name like `field_matches`. Never have qc import from routes (would invert the layering).

### [LOW] Magic numbers: metric-key cap (100) and recent-audit window (20) are unnamed
- **maintainability/maintainability** · `backend/api/embodied_platform/schema.py:139; routes.py:819`
- Two caps are bare literals while the codebase's other limits are deliberately named constants (ingest.DEFAULT_MAX_EPISODES, ingest.MAX_INFO_JSON_BYTES, qc.MAX_OPTIMAL_GROUP, qc.MAX_QC_TASKS). schema.py:139 caps metrics at 100 keys (`if len(value) > 100`) with the rationale in a comment but no name. routes.py:819 computes recent audit events as `len(state["audit_events"][-20:])` — the 20 is unexpla
- **Fix:** Name them: `MAX_METRIC_KEYS = 100` in schema.py used at line 139; `RECENT_AUDIT_WINDOW = 20` in routes.py and replace the slice with `recent_audit_events=min(len(state["audit_events"]), RECENT_AUDIT_WINDOW)`.

### [LOW] main.py _db_startup_error is a write-only module global (dead state)
- **maintainability/maintainability** · `backend/api/main.py:22, 27-33, 99-104`
- _db_startup_error is assigned in three places (lifespan startup, and twice in healthz) and declared `global` in two functions, but its VALUE is never read anywhere — every reference is an assignment except the `logger.warning` at line 33, which logs the value it just assigned on the same line (and could log the local `exc` instead). healthz returns the local `db_error`, not the global. So the glob
- **Fix:** Delete the module global and the three `global`/assignment statements; log line 33 directly with the local (`logger.warning("Postgres pool unavailable at startup: %s", _db_startup_error.split...)` becomes `... % exc`-style on the local). This is out of the primary embodied_platform scope but inside 

### [LOW] monitoring_overview sim_success_rate and active_model_id are never value-asserted — the success-rate division is untested
- **test-quality/test-quality** · `backend/tests/embodied_platform/test_embodied_platform.py:561-595, 632-637`
- MonitoringOverview computes sim_success_rate = len(sim_success)/len(sim_jobs) where sim_success filters status=='succeeded' (routes.py:809-820), and active_model_id = first model with active flag (routes.py:808). No test ever asserts a value for either field. The only monitoring test asserts queued_jobs/running_jobs/active_deployments transitions; test_audit_creation_monitoring_overview_and_rbac_r
- **Fix:** Add a test that creates 2 simulation jobs, drives one to succeeded and one to failed, then asserts overview['sim_success_rate'] == 0.5 and that with zero sim jobs it is 0.0 (the guarded denominator). Separately assert overview['active_model_id'] equals the activated model's id after POST /models/{id

### [LOW] v3-parquet path when pyarrow IS importable (the 'not implemented yet' branch) is untested
- **test-quality/test-quality** · `backend/tests/embodied_platform/test_ingest.py:180-205`
- _read_episodes has two distinct v3-parquet outcomes (ingest.py:178-185): (a) parquet present + pyarrow ABSENT -> UnsupportedDatasetError from _require_pyarrow; (b) parquet present + pyarrow PRESENT -> a *separate* UnsupportedDatasetError('parquet (v3) ... not implemented yet') raised directly after _require_pyarrow returns. test_parquet_only_without_pyarrow_raises_unsupported only covers branch (a
- **Fix:** Add a test that builds a parquet-only v3 root and monkeypatches _require_pyarrow to a no-op (simulating pyarrow present), then asserts UnsupportedDatasetError is raised with the 'not implemented yet' message — proving branch (b) fails loud rather than returning an empty episode list.

### [INFO] Learning-queue dedup 'active' set includes 'open', a status the LearningQueueItem schema can never hold (dead condition)
- **correctness/maintainability** · `backend/api/embodied_platform/routes.py:762-772; schema.py:185-190`
- enqueue_learning_item treats an item as active when status in {queued, running, open} (routes.py:767), but LearningQueueItem.status is JobStatus = Literal['queued','running','succeeded','failed','cancelled'] (schema.py:187 via schema.py:12) — 'open' is not a member, so no normally-stored item can ever have status 'open'. The comment claims this mirrors the SPA's requireNewLearningIdentity contract
- **Fix:** Drop 'open' from the dedup active-set (use {queued, running}) to match both the schema's possible values and the monitoring aggregate, removing the dead/ misleading branch — or, if 'open' is genuinely a future status, add it to JobStatus/a dedicated LearningStatus so the two checks are consistent.

### [INFO] score_task computes frame_order/in_bounds/overlap flags that are redundant with write-time validation and never surfaced or gated
- **correctness/simplification** · `backend/api/embodied_platform/qc.py:122-148; routes.py:553-565; schema.py:90-94, 247-254`
- score_task returns frame_order, in_bounds, and overlap (qc.py:131-147), but none feed the trained-ready gate (dataset_qc uses only 'coverage', qc.py:371) and none appear in QCEpisodeRow (schema.py:247-254), so they are never surfaced. frame_order is already enforced at write time (AnnotationLabel._check_frame_order, schema.py:90-94) and in_bounds is enforced for end_frame at save_annotation_task (
- **Fix:** Either surface these flags in QCEpisodeRow / factor overlap into the gate if they are meant to gate quality, or drop them from score_task's return to make clear coverage is the only QC signal the gate uses. As-is they imply checks that do not happen.

### [INFO] trained-ready's in-lock re-verify runs a full (capped) QC, not the 'cheap' check its docstring claims
- **concurrency-data/maintainability** · `backend/api/embodied_platform/routes.py:344-363`
- The docstring (lines 336-343) and inline comments frame the design as 'the heavy matching never runs while the lock is held' and the inside re-verify as 'cheap, bounded.' The inside call at line 350, _compute_qc(state, dataset_id), invokes the SAME dataset_qc with the SAME default thresholds and the SAME MAX_OPTIMAL_GROUP/MAX_QC_TASKS caps (qc.py:29-30) as the outside snapshot call at line 345. It
- **Fix:** Reword the docstring/comment to say the pattern duplicates the QC so the authoritative decision is made under the lock (TOCTOU-safe), rather than implying the in-lock pass is cheap. No code change required unless lock-hold latency for trained-ready matters, in which case bound the in-lock work furth

### [INFO] os.replace is not made crash-durable: parent directory is never fsynced after the rename
- **concurrency-data/data-integrity** · `backend/api/embodied_platform/repository.py:125-138`
- _write_unlocked correctly uses the tmp-file + fsync(file) + os.replace pattern, which gives atomic content replacement (a reader never sees a half-written file). However it fsyncs only the temp file's fd (line 135) before the rename; it never fsyncs the parent DIRECTORY after os.replace. On most filesystems a rename's directory-entry update can still be lost on power failure even though the file d
- **Fix:** After os.replace, open the parent directory (os.open(self.path.parent, os.O_RDONLY)) and os.fsync its fd, then close it, to make the rename itself crash-durable. Guard for platforms where directory fsync is unsupported. Only worth doing if power-loss durability is a stated requirement.

### [INFO] All resource-creating POSTs return 200 instead of 201 Created (and lack a Location)
- **api-design/api-design** · `backend/api/embodied_platform/routes.py:274, 393, 480, 545, 584, 622, 664, 704, 750, 829`
- Every endpoint that creates a new persisted resource returns FastAPI's default 200 OK rather than 201 Created: POST /datasets (:274), POST /episodes (:393), POST /imports (:480), POST /annotation-tasks (:545), POST /training-jobs (:584), POST /models (:622), POST /simulation-jobs (:664), POST /deployments (:704), POST /learning-queue (:750), POST /audit-events (:829). None declare `status_code=201
- **Fix:** Add `status_code=201` to the create POST decorators (the activate/status PATCH/idempotent action routes correctly stay 200). If the SPA already hard-codes a 200 check this is a coordinated change, so at minimum document the 200-on-create convention; ideally switch to 201 for the true creators.
