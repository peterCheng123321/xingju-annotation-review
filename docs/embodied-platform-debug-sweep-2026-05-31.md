# 具身平台运营台 — Functional + Routing Debug Sweep (2026-05-31)

7 parallel debug agents, **397 scenarios**, **33/37 declared routes covered** (11 failed scenarios). Uncovered routes are out-of-scope other routers: GET /api/embodied/segments, POST /api/embodied/segments, POST /v1/events/label, POST /v1/events/telemetry.

**Verdict:** NOT FULLY HEALTHY on both axes the sweep was asked to judge. (1) COVERAGE — incomplete: of 37 declared OpenAPI operations (25 paths), 33 are covered by the domain agents but 4 had ZERO coverage: GET /api/embodied/segments, POST /api/embodied/segments (the legacy embodied labeler router) and POST /v1/events/label, POST /v1/events/telemetry (the events ingest router). All 32 embodied-platform routes plus /healthz and the /app static mount were exercised; the uncovered four sit outside the embodied-platform domain scope the agents were sharded across. (2) FUNCTIONAL SOUNDNESS — not sound. One CRI

## Bugs (sorted by severity)

### 1. [CRITICAL] PATCH /learning-queue/{id}/status returns 500 on EVERY accepted transition and on the idempotent no-op — learning-queue items can never leave 'queued' via the API
- **Route:** `PATCH /api/embodied-platform/learning-queue/{item_id}/status`
- **Observed:** 500 Internal Server Error for status='running', status='running'+message, and the no-op status='queued'. The status PATCH route is completely non-functional, so an enqueued learning item is permanently stuck in 'queued'. Downstream: open_learning_items in /monitoring/overview can never decrease; the continual-learning lifecycle (queued->running->succeeded) is frozen. Repo rolls back on exception s
- **Expected:** 200 with status advanced per JOB_TRANSITIONS, a 'learning.status' audit event appended, updated_at refreshed; no-op (status==current) a 200 no-op like every sibling collection.
- **Repro:** Verified live against codex-embodied-platform worktree. Seed dataset+episode, POST /learning-queue {episode_id:'ep-1',reason:'low conf',priority:'high'} (status=queued, role annotation_actor e.g. admin). Then PATCH /learning-queue/{id}/status {status:'running'} as ml_engineer/admin/operator -> 500. 

### 2. [MEDIUM] Unauthenticated 500 on write routes: a non-ASCII signature header crashes hmac.compare_digest (TypeError)
- **Route:** `All write routes via shared _verify_principal_signature (routes.py:140); reproduced on POST /api/embodied-platform/audit-events and POST /api/embodied-platform/models`
- **Observed:** 500 Internal Server Error (unhandled TypeError) on a malformed-header request. Affects all write routes sharing _verify_principal_signature. No auth bypass: the attacker still cannot forge a valid signature, the repo rolls back, nothing persists — this is a 500-instead-of-403 robustness defect on malformed input, not an authz hole.
- **Expected:** 403 'invalid embodied platform principal signature' (a non-ASCII signature is simply an invalid signature).
- **Repro:** Verified live. Send POST /api/embodied-platform/audit-events with header X-Embodied-Signature as raw byte b'\xe9' (valid latin-1/obs-text on the wire; Starlette decodes 0xe9 -> str 'é') plus a self-asserted X-Embodied-Role:admin -> 500. hmac.compare_digest(signature, expected) raises TypeError ('com

### 3. [MEDIUM] Import can materialize a DUPLICATE episode_id within one dataset (and desync episode_count) because create_episode persists the raw dataset_id alias while _materialize_episodes dedups only by canonical id
- **Route:** `POST /api/embodied-platform/episodes + POST /api/embodied-platform/imports`
- **Observed:** episode_000000 appears TWICE in one dataset; dataset.episode_count=4 while only 3 episodes reference the canonical id. create_episode (routes.py:371) stores dataset_id=req.dataset_id verbatim (name OR id), but _materialize_episodes (routes.py:420-424) dedups with ep['dataset_id']==dataset['id'] (canonical only) and create_episode's own dup check is GLOBAL on episode_id — two different uniqueness s
- **Expected:** create_episode should persist the RESOLVED canonical dataset_id, like create_simulation_job (routes.py:621) and create_deployment (routes.py:661) already do for model_id. Episodes is the only create-path that does not normalize its resolved reference; normalizing it lets the import dedup see the man
- **Repro:** backend/_data_qa_dup_episode_repro.py. (1) POST /datasets {name:'dup-ds',storage_uri:'s3://m/1'} -> canonical id ds_X. (2) POST /episodes {dataset_id:'dup-ds' (the NAME), episode_id:'episode_000000', frame_count:99} -> 200; row persisted with dataset_id='dup-ds' verbatim. (3) POST /imports {source_u

### 4. [MEDIUM] QC coverage conflates task types: one empty success_check/safety_event task permanently blocks the trained-ready gate for an otherwise-passing episode
- **Route:** `GET /api/embodied-platform/datasets/{id}/qc + POST /api/embodied-platform/datasets/{id}/trained-ready`
- **Observed:** dataset_qc computes per-episode coverage as min over ALL tasks and agreement as min pairwise over all task types. success_check/safety_event tasks legitimately carry no segments (labels=[]), so their coverage is 0.0 and they share no skills with trajectory tasks (agreement 0.0); including them in the min drags both metrics to 0, flipping a fully-passing episode to failing and 409-ing the gate.
- **Expected:** Coverage and inter-annotator agreement should be measured over trajectory_segment tasks only, not conflated with orthogonal non-segment task types. Adding an orthogonal annotation type should not zero out an episode's metrics. If the gate intentionally requires segments on every task type, the failu
- **Repro:** Verified live. ds + episode(frame_count=100). Add two trajectory_segment tasks each labeling [0,100) skill 'g' (annotators A,B): QC coverage=1.0, agreement=1.0, passed=true; POST trained-ready -> 200. Now POST one more annotation-task as reviewer with task_type='success_check', labels=[] (API-valid;

### 5. [MEDIUM] Learning-queue active-item dedup is bypassed in live-write mode and absent in the backend — identical enqueues create duplicates
- **Route:** `POST /api/embodied-platform/learning-queue`
- **Observed:** Duplicate active learning-queue items for the same (episode_id, reason, priority) are accepted; identical enqueue twice -> 2 items.
- **Expected:** Per the SPA's requireNewLearningIdentity contract, a duplicate active item for the same (episode_id, reason, priority) should be rejected. The backend should enforce this server-side so the guarantee holds in live-write mode.
- **Repro:** POST /learning-queue {episode_id:'ep-1',reason:'low confidence',priority:'high'} twice with the same valid principal -> both 200, GET shows 2 identical active items. enqueue_learning_item (routes.py:697-711) only validates the episode reference and performs no dedup. The SPA defines the intended con

### 6. [LOW] Import success message and audit detail name a dataset that was never created when ingest reuses an existing dataset by storage_uri
- **Route:** `POST /api/embodied-platform/imports`
- **Observed:** 200 succeeded message 'ingested 3 episodes into brandnew'; the 3 episodes actually land in 'orig' (orig.episode_count becomes 3) and NO dataset named 'brandnew' exists. The import-job record and import.succeeded audit event both reference the non-existent 'brandnew', so the audit trail misattributes where the data went.
- **Expected:** Message/audit detail should name the dataset that actually received the episodes (the reused dataset's name/id), e.g. 'ingested 3 episodes into orig', so the import job and audit log accurately reflect the persisted state.
- **Repro:** backend/_data_qa_misleading_import_msg_repro.py. (1) POST /datasets {name:'orig', storage_uri:<resolved lerobot path>}. (2) POST /imports {source_uri:<same lerobot dir>, dataset_name:'brandnew'}. _ensure_dataset (routes.py:387-414) misses on name 'brandnew' then matches on storage_uri==ingest.datase

### 7. [LOW] PATCH /system/settings is a full replace, not a partial merge — omitted fields silently revert to schema defaults
- **Route:** `PATCH /api/embodied-platform/system/settings`
- **Observed:** A partial PATCH reverts offline_mode false->true, active_robot_fleet 'fleetZ'->'warehouse-fleet-a', approval_required_for_edge false->true.
- **Expected:** HTTP PATCH conventionally implies a partial update preserving unspecified fields. Low: the shipped SPA always sends a full four-field payload (embodied-platform.js:1112-1122), so the client is not bitten; only direct API callers issuing partial PATCHes are affected.
- **Repro:** PATCH {retention_days:99, offline_mode:false, active_robot_fleet:'fleetZ', approval_required_for_edge:false} -> 200. Then PATCH {retention_days:7} alone -> 200. GET /system/settings -> {retention_days:7, offline_mode:true, active_robot_fleet:'warehouse-fleet-a', approval_required_for_edge:true}. The

### 8. [LOW] HEAD /healthz returns 405 — health-check probes using HEAD will fail
- **Route:** `HEAD /healthz`
- **Observed:** 405 with Allow: GET on a HEAD liveness probe.
- **Expected:** A liveness endpoint should answer HEAD with 200 (HEAD is the canonical lightweight probe). Add HEAD to the methods, or document that probes must use GET. This is FastAPI default behavior, not a logic error — an operational/infra concern, not a crash.
- **Repro:** Verified live. c.head('/healthz') -> 405 Method Not Allowed, header Allow: GET. /healthz is declared @app.get only; FastAPI APIRoute does not auto-register HEAD (unlike Starlette StaticFiles, which does). A load balancer / uptime monitor sending HEAD /healthz (a common default) gets 405 and would ma

### 9. [LOW] Model reference resolution (sim/deploy) matches name AND version across all models, so a non-unique alias silently binds to the first-stored matching model
- **Route:** `POST /api/embodied-platform/simulation-jobs and POST /api/embodied-platform/deployments (model_id field)`
- **Observed:** 200; persists the canonical id of the first-stored model matching the alias on id|name|version. Version strings are not unique and name/version share one match namespace, so the bound model can be the wrong one purely by insertion order, with no warning.
- **Expected:** Either reject an ambiguous alias matching >1 model (409/422), or restrict resolution to unique fields (id only, or id + globally-unique name) so a sim/deployment cannot silently bind to an unintended model version. Current behavior is deterministic and never 500s, but a caller passing a version alia
- **Repro:** Seed model C {name:'alpha',version:'x'} before D {name:'other',version:'alpha'}. POST simulation-job model_id='alpha'. _resolve_reference(state,'models','alpha',('id','name','version')) iterates in stored order and first-matches on ANY of id/name/version, binding to C (name=='alpha'); had D been sto

### 10. [INFO] Write routes violate authenticate-before-authorize: role (authz) checked before signature (authn), disclosing the allowed-role set
- **Route:** `All write routes via require_write_actor / require_roles (routes.py:82-84, 96-98)`
- **Observed:** Allowed-role set leaked to unauthenticated callers via 403 detail; downstream signature logic reached pre-auth.
- **Expected:** Per the /session docstring's anti-enumeration intent, verify the signature (authn) before role authorization. On this internal HMAC-gated localhost tool the leak is only an error string on the operator's own machine, so info-level; the 403-regardless-of-role guarantee still holds either way.
- **Repro:** POST /api/embodied-platform/training-jobs {role:viewer, forged sig} -> 403 'requires one of: admin, ml_engineer, operator'; same route {role:ml_engineer, forged sig} -> 403 'invalid signature'; POST /datasets with NO headers -> 403 'requires one of: admin, data_manager, operator'. The role-membershi

### 11. [INFO] No upper-bound (end_frame <= episode frame_count) validation on annotation labels; score_task in_bounds/frame_order/overlap flags computed but never surfaced
- **Route:** `POST /api/embodied-platform/annotation-tasks and GET /api/embodied-platform/datasets/{id}/qc`
- **Observed:** Out-of-bounds labels are silently accepted at save and silently clamped in QC (no false PASS, since clamping keeps coverage<=1.0). The computed validity flags are dropped, so the QC report gives no signal that a label exceeded episode bounds or that labels overlap.
- **Expected:** Either reject end_frame > episode frame_count at save (requires the route to look up the episode), or surface the already-computed in_bounds/overlap/frame_order flags in the QC report. Current behavior is safe but the report implies bounds are enforced when they are not.
- **Repro:** ds + episode(frame_count=10). POST annotation-task labels=[{start_frame:0,end_frame:99999,skill_id:'g'}] -> 200 (AnnotationLabel only enforces start_frame>=0, end_frame>=0, start<end, no relation to frame_count). GET qc: episode row keys are only [episode_id,frame_count,task_count,coverage,agreement

### 12. [INFO] monitoring/overview recent_audit_events is a fixed last-20 cap, not a recent-time window
- **Route:** `GET /api/embodied-platform/monitoring/overview`
- **Observed:** recent_audit_events = min(total_audit_events, 20); never reflects a time-bounded recent window.
- **Expected:** The field name suggests a recent window; it is actually a count capped at the last 20. Behavior is internally consistent and numerically correct for what it computes — reported as an observation, not a defect (no 500).
- **Repro:** Generate 25 mutations (each appends one audit event) -> recent_audit_events=20. With 3 total -> 3. Implementation is len(state['audit_events'][-20:]) (routes.py:751), i.e. min(total, 20).

### 13. [INFO] aria-label of data-table regions falls back to the raw element id instead of a human label
- **Route:** `GET /app (SPA) — index.html data-table divs / embodied-platform.js table() L605-608`
- **Observed:** role=table regions get aria-label equal to the DOM id.
- **Expected:** A human-readable (Chinese) label, e.g. set data-label on each list div. Cosmetic a11y polish.
- **Repro:** Static analysis: HTML data-table divs (#datasets-list etc.) have no data-label attr (grep data-label index.html -> 0 matches); table() at L608 sets aria-label = node.dataset.label || id, so screen readers announce the id string ('datasets-list','episodes-list', ...).

### 14. [INFO] Module rail tabs do not implement roving tabindex (ARIA tab-pattern deviation)
- **Route:** `GET /app (SPA) — index.html .module-rail buttons / embodied-platform.js activateModule L1143-1169`
- **Observed:** All 10 tabs are individually Tab-focusable; arrow/Home/End nav still works.
- **Expected:** WAI-ARIA tab pattern: active tab tabindex=0, others tabindex=-1, arrows move focus. Functionally keyboard-usable today, so a11y polish only.
- **Repro:** Static analysis: activateModule sets role=tab + aria-selected + aria-controls + aria-current but never manages tabindex on the rail buttons; inactive tabs stay in the natural Tab order rather than tabindex=-1 with the active tab at tabindex=0.