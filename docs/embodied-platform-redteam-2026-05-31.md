# 具身平台运营台 — Red-Team Report (2026-05-31)

Adversarial red-team of the redesigned + e2e build. 5 attack surfaces, **14 findings → 9 confirmed (all LOW), 5 rejected**. Every finding was independently re-run from its repro by a separate triager. **No critical/high; no auth bypass, privilege escalation, replayable-credential, or backend stored-XSS reproduced.**

## Confirmed (low) — hardening backlog

### 1. Unauthenticated 500 on /session via non-ASCII passcode (hmac.compare_digest TypeError)
- **Surface/category:** auth-session / dos
- **Where:** `backend/api/embodied_platform/routes.py` (138)
- **Repro:**
```
cd /Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python -c "import os,tempfile,sys; os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT']=tempfile.mkdtemp(); os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET']='s'; os.environ['XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE']='letmein'; sys.path.insert(0,'.'); from fastapi.testclient import TestClient; from api.main import app; c=TestClient(app, raise_server_exceptions=False); r=c.post('/api/embodied-platform/session', json={'actor':'a','role':'admin','passcod
```
- **Observed:** status: 500 / body: 'Internal Server Error'. The line `hmac.compare_digest(req.passcode, login_passcode)` raises `TypeError: comparing strings with non-ASCII characters is not supported` because compare_digest only accepts ASCII str (or bytes). `passcode='café'` passes Pydantic (strip + min_length>=1) and reaches the compare unguarded.
- **Expected / fix:** A wrong/malformed passcode should yield 401 (invalid passcode), not an unhandled 500. The comparison should encode both operands to bytes (e.g. compare_digest(req.passcode.encode(), login_passcode.encode())) so any string value compares safely.
- **Triage:** Ran the exact repro verbatim: status 500, body "Internal Server Error". Re-ran with raise_server_exceptions=True to capture the traceback, which lands precisely on routes.py:138 `if not hmac.compare_digest(req.passcode, login_passcode):` with `TypeError: comparing strings with non-ASCII characters is not supported`. Confirmed root cause independently: a raw `hmac.compare_digest('café','letmein')` raises the identical TypeError. Confirmed reachability: SessionRequest.passcode (schema.py:205) is `

### 2. HMAC principal binding is non-injective: f"{actor}:{role}" join collides (sign('a','b:c') == sign('a:b','c'))
- **Surface/category:** auth-session / auth
- **Where:** `backend/api/embodied_platform/routes.py` (110-111)
- **Repro:**
```
cd /Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python -c "import os,tempfile,sys; os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT']=tempfile.mkdtemp(); os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET']='secret'; sys.path.insert(0,'.'); from api.embodied_platform.routes import sign_principal as s; print('COLLIDE:', s('a','b:c')==s('a:b','c'))"
```
- **Observed:** COLLIDE: True. sign_principal('a','b:c') and sign_principal('a:b','c') both sign the message 'a:b:c' and produce the identical HMAC 941f4256...082366. The (actor, role) -> message mapping is not injective.
- **Expected / fix:** Principal identity should be unambiguous (use a length-prefixed or delimiter-escaped encoding, or sign a structured/JSON canonical form). NOTE: this is currently NOT exploitable for privilege escalation — both require_roles/require_write_actor gate on EXACT header-role membership in WRITE_ROLES BEFORE verifying the signature, and no write role is a suffix of 'admin', so no message-equality trick p
- **Triage:** Re-ran the exact filed repro: COLLIDE: True (sign_principal('a','b:c') == sign_principal('a:b','c')). The collision is genuine — f"{actor}:{role}" at routes.py:111 is non-injective. I then tested the attacker's own 'NOT exploitable' assertion directly via TestClient. Minted an annotator session for actor 'evil:admin', then attacked the admin-only PATCH /system/settings with header role=admin and the annotator signature across three actor variants (evil:admin, evil:admin:annotator, evil): all ret

### 3. confidence=NaN crashes the 422 validation handler -> 500 (uncaught ValueError serializing the error response)
- **Surface/category:** api-fuzz / dos
- **Where:** `backend/api/embodied_platform/schema.py:86 (confidence ge=0,le=1) ; backend/api/embodied_platform/routes.py:307 (save_annotation_task) ; backend/api/main.py:39 (no custom RequestValidationError handler registered)` (schema.py:86, routes.py:307, main.py:39-43)
- **Repro:**
```
cd /Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python /tmp/redteam_final_repro.py  # F1 line. Standalone payload: POST /api/embodied-platform/annotation-tasks (role annotator, valid signature), raw body Content-Type application/json: {"dataset_id":"d","episode_id":"e","task_type":"trajectory_segment","assignee":"x","labels":[{"start_frame":0,"end_frame":2,"skill_id":"s","confidence":NaN}]}
```
- **Observed:** HTTP 500 Internal Server Error. Traceback: pydantic raises a `less_than_equal` RequestValidationError whose error dict embeds `'input': nan`; FastAPI's request_validation_exception_handler builds JSONResponse(content={'detail': jsonable_encoder(exc.errors())}); Starlette JSONResponse.render -> json.dumps(...) raises `ValueError: Out of range float values are not JSON compliant: nan` at .../json/en
- **Expected / fix:** A 422 with a clean validation message (Input should be less than or equal to 1). NaN/Infinity should never reach json.dumps in the error body. Any bounded float field that echoes the offending value into the validation-error context is a generic crash vector here.
- **Triage:** RE-RAN the repro via in-process TestClient against a unique mkdtemp data root, with a valid HMAC signature for role=annotator (sign_principal("x","annotator")), POSTing a raw JSON body containing the non-standard token NaN to /api/embodied-platform/annotation-tasks.

OBSERVED: STATUS 500, body "Internal Server Error" — for both NaN and Infinity. With raise_server_exceptions=True the traceback is exactly as the finding claims:
  fastapi/exception_handlers.py request_validation_exception_handler -

### 4. metrics dict[str,float] accepts NaN/Infinity: silent data loss on read-back + non-spec JSON persisted to state.json
- **Surface/category:** api-fuzz / data-loss
- **Where:** `backend/api/embodied_platform/schema.py:129 (metrics: dict[str, float] — no allow_inf_nan=False) ; backend/api/embodied_platform/repository.py:111 (json.dump default allow_nan=True)` (schema.py:129, repository.py:111)
- **Repro:**
```
POST /api/embodied-platform/models (role ml_engineer, valid signature), raw body: {"name":"m","version":"1","artifact_uri":"s3://x","metrics":{"acc":NaN,"loss":Infinity}}  ->  then GET /api/embodied-platform/models and inspect <DATA_ROOT>/state.json. Confirmed cross-tool: node -e 'JSON.parse(...)' on state.json fails with "Unexpected token 'N'". See /tmp/redteam_final_repro.py F2.
```
- **Observed:** POST returns 200. GET /models re-validates and returns metrics as {"acc":null,"loss":null} — the original NaN/Infinity values are irrecoverably destroyed (silent data loss; e.g. a diverged-training NaN loss is replaced by null with a 200 OK). On disk, state.json contains the bare tokens `"acc": NaN` and `"loss": Infinity` which are NOT valid JSON per RFC 8259: Node/browser JSON.parse and Go encodi
- **Expected / fix:** metrics float values should be constrained with allow_inf_nan=False (reject -> 422), and/or the repository should write with json.dump(..., allow_nan=False) so the on-disk state file is always spec-compliant JSON and no metric is silently coerced to null.
- **Triage:** I re-ran the exact repro via TestClient against a fresh mkdtemp DATA_ROOT (auth secret + login passcode set), minting a valid ml_engineer signature with sign_principal.

POST /api/embodied-platform/models with raw body {"name":"m","version":"1","artifact_uri":"s3://x","metrics":{"acc":NaN,"loss":Infinity}} returned status 200 with body metrics {"acc":null,"loss":null}. GET /models likewise returned {"acc":null,"loss":null}. So the API layer accepts NaN/Infinity (Pydantic strict mode does NOT rej

### 5. Dangling model reference: deployments/simulations persist a model_id that matches no model's real id (id/name/version match ambiguity)
- **Surface/category:** api-fuzz / validation
- **Where:** `backend/api/embodied_platform/routes.py:181-189 (_matches/_resolve_reference) ; :458 (create_deployment reference fields id,name,version) ; :420 (create_simulation_job)` (routes.py:181-189, 420, 458)
- **Repro:**
```
Create model {"name":"vla","version":"9.9.9","artifact_uri":"s3://c","metrics":{}} (ml_engineer). Then POST /api/embodied-platform/deployments (deployment_operator) json {"model_id":"9.9.9","target":"e","environment":"prod"}. See /tmp/redteam_final_repro.py F3. Same works with model_id=<a model's name>, and with a version string shared by two models (first-match wins, silently binds to the wrong model).
```
- **Observed:** HTTP 200. Persisted deployment.model_id == '9.9.9' (a version string), which matches NO model's id field (real id is e.g. model_7dedc2f23c09). _resolve_reference passes because it matches on (id,name,version), but the literal value stored is the unresolved reference, not the canonical id. Any downstream consumer doing an exact id lookup (incl. monitoring active_model_id logic) gets a dangling poin
- **Expected / fix:** On reference resolution the route should persist the resolved canonical model id (model['id']), not the raw caller-supplied identifier; or reject non-id references. Referential integrity by id should be guaranteed for persisted foreign keys.
- **Triage:** Ran the repro via in-process TestClient with a unique mkdtemp data root. Attacker's literal headers (X-Principal-*) returned 403; corrected to X-Embodied-Actor/Role/Signature per routes.py:69-92 the repro succeeded: create model -> id=model_fcfd00572003 (name=vla, version=9.9.9); POST /deployments {"model_id":"9.9.9",...} -> 200, persisted deployment model_id=='9.9.9'; list shows any model id=='9.9.9' is False. So the alias-instead-of-canonical-id persistence reproduces. The severity claim hinge

### 6. Stored bloat DoS: uncapped metrics dict and labels list let one authenticated write balloon the shared state.json without bound or recovery
- **Surface/category:** persistence-traversal / dos
- **Where:** `backend/api/embodied_platform/schema.py` (129 (ModelVersionCreate.metrics dict — no key-count/key-length cap); 100 (AnnotationTaskCreate.labels list — no list-length cap))
- **Repro:**
```
cd /Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python - <<'PY'
import os, tempfile, time
root=tempfile.mkdtemp(prefix='rt_')
os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT']=root
os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET']='s'
from fastapi.testclient import TestClient
from api.main import app
from api.embodied_platform.routes import sign_principal
c=TestClient(app)
H=lambda r,a='x':{'x-embodied-role':r,'x-embodied-actor':a,'X-Embodied-Signature':sign_principal(a,r)}
sz=lambda:os.path.get
```
- **Observed:** Every POST returns 200. A single ModelVersion POST with a 20k-key metrics dict writes a 4.31 MB state.json; 5 POSTs -> 21.55 MB. A second uncapped vector: an AnnotationTask with 100k labels = 200 OK, 13.34 MB. Because mutate() rewrites the ENTIRE file with json.dump(sort_keys=True) on every write, after the 21.55 MB bloat a trivial 2-field audit-event POST takes 146 ms (vs ~baseline) to rewrite 21
- **Expected / fix:** Every other string/uri field in the schema is bounded by max_length, but metrics (dict) and labels (list) have no cap on element count, so a single write of bounded-looking primitives produces a multi-MB persisted blob. metrics keys/value-count and labels list length should be bounded so one low-privilege write (annotator can post labels; ml_engineer can post metrics) cannot unboundedly degrade th
- **Triage:** I re-ran the exact repro via TestClient against a fresh mkdtemp data root and it reproduces precisely. Verified three ways:

1) Headline metrics vector: 5 POST /api/embodied-platform/models each carrying a 20,000-key metrics dict (keys ~200 chars) all return 200; resulting state.json = 21.55 MB. A subsequent trivial 2-field audit-event POST then takes 144.1 ms because repository.mutate() (repository.py:75-81) reads the whole file, applies the mutator, then _write_unlocked (repository.py:106-117)

### 7. Malformed or unwritable data root makes all API read endpoints return 500 (the SPA page itself is unaffected)
- **Surface/category:** persistence-traversal / dos
- **Where:** `backend/api/embodied_platform/repository.py` (94-104 (_read_unlocked: json.load + base.update(state) + state[collection] iteration assume a dict-of-lists shape); 84-88 (_file_lock does mkdir + open(lock,'a') even on the shared/read path))
- **Repro:**
```
cd /Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend && /Users/peter/Downloads/project/projects/backend/.venv/bin/python - <<'PY'
import os, tempfile, stat
os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET']='s'
from fastapi.testclient import TestClient
from api.main import app
for content,label in [('\"x\"','string'),('5','int'),('{\"datasets\":5}','wrong-type'),('{ bad','garbage')]:
    r=tempfile.mkdtemp(prefix='rt_');open(r+'/state.json','w').write(content)
    os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT']=r
    c=TestClient(app,raise_server_exceptions=F
```
- **Observed:** GET /api/embodied-platform/datasets (and /monitoring/overview) return 500 when state.json is a top-level string ('dictionary update sequence element #0 has length 1' from base.update), a top-level int (same), a collection set to a non-list like {"datasets":5} ('int object is not iterable'), or non-JSON garbage (JSONDecodeError). A read-only data root also 500s GETs because _file_lock unconditional
- **Expected / fix:** A corrupt/non-dict or read-only state file should yield a controlled 503/empty-state degradation (or rebuild from empty_state) rather than an uncaught 500, and the read path should not require write access to the data directory just to take a shared lock. Requires owning the data root, so impact is limited/operator-self-inflicted — robustness, not a trust-crossing vuln.
- **Triage:** I re-ran the finding's exact repro via TestClient and reproduced every claimed break. Observed: `string`/`int`/`wrong-type`/`garbage` state.json all return `GET /api/embodied-platform/datasets -> 500` while `GET /app/index.html -> 200`, and the read-only data root returns `GET /datasets -> 500`. I then isolated the exception types directly against JsonRepository.read (repository.py:94-104, 84-88):
- top-level string '"x"' -> ValueError "dictionary update sequence element #0 has length 1; 2 is re

### 8. trustedHtml duck-typing in table() lets a crafted localStorage demo-state blob inject raw HTML (DOM XSS), because isValidStoredDemoState never validates element shape
- **Surface/category:** frontend-xss / xss
- **Where:** `apps/embodied-platform/assets/embodied-platform.js` (618 (sink: cell?.trustedHtml ? cell.value : escapeHtml(cell)), 623 (node.innerHTML = head + body), 442-447 (isValidStoredDemoState only checks Array.isArray per collection), 428-440 (normaliseState does not inspect element shapes), 481/497 (loadDemoState trusts the validated blob))
- **Repro:**
```
node /tmp/redteam_xss.mjs  (functions copied verbatim from the file). Payload written to localStorage key embodied-platform.demo-state.v3:
{"version":3,"saved_at":"<now ISO>","data":{"datasets":[{"name":{"trustedHtml":true,"value":"<img src=x onerror=alert(document.domain)>"}}],"episodes":[],"imports":[],"annotation_tasks":[],"training_jobs":[],"models":[],"simulation_jobs":[],"deployments":[],"learning_queue":[],"audit_events":[]}}
Full browser repro: open the SPA offline (离线演示), run in devtools console:
localStorage.setItem('embodied-platform.demo-state.v3', JSON.stringify({version:3,saved_a
```
- **Observed:** isValidStoredDemoState(poison) = true. table() cell logic emits: <span class="cell-value"><img src=x onerror=alert(document.domain)></span> — raw, UNESCAPED. Node output: 'Contains raw <img onerror> (UNESCAPED) = true'. Control case with a plain string name is correctly escaped to &lt;img...&gt;.
- **Expected / fix:** The {trustedHtml:true} contract is intended to be produced ONLY by tag() (line 649-655), which self-escapes its dynamic content. A cell value that is not a tag() result (here a collection element field) must never reach the trusted branch. isValidStoredDemoState should validate element shapes (objects with the expected string fields), not just that each collection is an array; or table() should no
- **Triage:** I re-ran the attacker's repro verbatim and a fuller variant exercising the real table() function; both reproduce the cited code behavior.

Code matches the finding exactly: isValidStoredDemoState (embodied-platform.js:442-447) returns only `COLLECTIONS.every(c => Array.isArray(payload.data[c]))` — it never inspects element shape. normaliseState (428-440) only coerces non-arrays to []. loadDemoState (476-490) trusts the validated blob. renderAll feeds item.name straight into table() at line 784-7

### 9. isValidStoredDemoState accepts non-object collection elements (e.g. [null]) → renderAll crashes the SPA on load (client-side DoS)
- **Surface/category:** frontend-xss / dos
- **Where:** `apps/embodied-platform/assets/embodied-platform.js` (442-447 (isValidStoredDemoState returns true for {datasets:[null], ...}), 784-789 (renderAll: data.datasets.map(item => [item.name, ...]) dereferences item.name))
- **Repro:**
```
node /tmp/redteam_xss.mjs (DoS variant section). Or in browser devtools while offline:
localStorage.setItem('embodied-platform.demo-state.v3', JSON.stringify({version:3,saved_at:new Date().toISOString(),data:Object.assign({datasets:[null]},{episodes:[],imports:[],annotation_tasks:[],training_jobs:[],models:[],simulation_jobs:[],deployments:[],learning_queue:[],audit_events:[]})})); location.reload();
```
- **Observed:** isValidStoredDemoState(dosBlob) = true; renderAll map threw: TypeError - Cannot read properties of null (reading 'name'). renderAll aborts; tables and KPI strip never populate.
- **Expected / fix:** A stored blob that fails to match the expected element shape should be rejected by isValidStoredDemoState (then loadDemoState removes the key and falls back to fixtures), not passed through to renderAll where it throws an uncaught TypeError.
- **Triage:** The mechanism reproduces exactly as filed. I ran the real isValidStoredDemoState (copied verbatim from embodied-platform.js:442-447, with the real constants DEMO_STATE_VERSION=3, DEMO_STATE_TTL_MS, and the full COLLECTIONS list from 41-56) against the finding's exact poisoned blob {datasets:[null], episodes:[]...}. Observed output:

  isValidStoredDemoState(poisoned) = true
  data.datasets.length = 1 (KPI metric-datasets populates OK)
  renderAll map THREW: TypeError: Cannot read properties of n

## Rejected (false positives / verified-safe — recorded)

- **Minted principal signatures never expire and have no nonce (permanent replayable credential)** — The literal HTTP output reproduces (both dataset POSTs return 200), but no defect reproduces — the observed behavior is the documented, intended design, not a break. Three points settle it:

1) Documented/intended stateless design. The redesign spec (docs/embo
- **Duplicate dataset detection bypassed by case-fold and Unicode normalization on name/storage_uri** — The mechanical output matches (three POSTs of 'Fleet'/'fleet'/ligature 'ﬂeet' with distinct storage_uris all return 200 and persist as distinct datasets ['Fleet','fleet','ﬂeet']), but I re-ran it and disproved the claimed break on three legs:

(1) CLAIMED IMPA
- **Terminal job state bypass: succeeded->succeeded re-PATCH overwrites message/updated_at despite empty transition set** — Behavior reproduces exactly, but the "defect" rests on an invented contract, so it is a false positive as a vulnerability. The spec defines no terminal-job immutability and no requirement that same-status PATCHes return 409 — the claimed "expected 409" is the 
- **[Tested, NOT exploitable] sessionStorage signature/role forge unlocks UI write controls but server rejects every write via HMAC compare_digest** — Not a vulnerability — this is the documented, intended client/server split, and I confirmed the server-side gate holds. The cited client code is accurate: embodied-platform.js:220-248 has currentPrincipal() read role/actor/signature straight from sessionStorag
- **[Verified safe] API-persisted data into another operator's session is escaped — no stored XSS via the backend** — Not a vulnerability — it is a correctly-verified safe negative. The finding asserts no cross-principal stored XSS exists via the backend, and that is true: StrictModel (strict=True, extra=forbid) rejects object-shaped fields with 422, so API data can never car