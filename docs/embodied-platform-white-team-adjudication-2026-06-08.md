# Embodied Platform — White-Team Adjudication (2026-06-08)

**Subject codebase:** `/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform`
(the 具身平台运营台 operations console — backend `backend/api/embodied_platform/`, SPA `apps/embodied-platform/`).
**Not** the `api/embodied` labeler on the `embodied/labeler` branch.

**Inputs adjudicated:**
- **Red team** — `embodied-platform-redteam` (18 agents; 5 attack surfaces, each finding independently re-run by a skeptical triager). Run `w303ki4c1`.
- **Functional/routing sweep** — `embodied-platform-debug-sweep` (8 agents; 7 domains × every route × scenario + OpenAPI cross-check). Run `wn0yedq51`.

**Method:** findings below are de-duped across both teams, re-derived from the raw per-domain
data (the sweep's own synthesis input was truncated at 44 000 chars and saw only 3 of 7 domains).
Severity uses the agreed rubric for an **internal, HMAC-signed-writes, localhost dev tool**:
data-loss / auth-bypass / privesc / persistence escape / cross-principal stored-XSS / dead core
module = high+; self-inflicted-with-no-trust-crossing = low/info.

---

## 1. Verdict

**Functionally sound; security posture holds. No critical, no high.** Every declared surface is
exercised and behaves correctly on the core flows; every adversarial attempt at a real boundary
breach (auth bypass, signature forge, path-traversal write, stored XSS, privilege escalation) was
**refuted under re-run**. The confirmed defects are robustness / contract / consistency gaps — top
of the list is one **medium availability** issue and one **medium dedup-integrity** issue.

## 2. Coverage adjudication (white-team re-derivation)

Cross-checked the **live OpenAPI route table** (regenerated from the actual app under the sweep's
env) against every method+path the domain agents exercised.

| | Count |
|---|---|
| Declared surfaces in scope | **34** = 33 OpenAPI routes (32 under `/api/embodied-platform` + `GET /healthz`) + the `/app` static mount |
| Surfaces exercised by ≥1 domain | **34 / 34** |
| **Uncovered routes** | **∅ (none)** — proven by diff, not by assignment |
| Total scenarios across 7 domains | **411** (DATA 98 · QC 45 · ML 74 · OPS 65 · AUTH 41 · INFRA 65 · FRONTEND 23) |
| Failed scenarios | **4** (all map to confirmed low/medium findings below) |
| Domains that returned | **7 / 7** (resolves the synthesis's "cannot confirm OPS/AUTH/INFRA/FRONTEND returned" caveat — they all returned) |

`/app` mount + `/healthz` verified incl. path-traversal (`/app/../main.py`, `..%2f`, deep `../../`
→ 404, no escape), HTML-fallback-does-not-mask-404, 405 on bad method, 307 trailing-slash redirect.
Out-of-scope sibling routers on the same app object (`/api/embodied/segments`, `/v1/events/*`) were
correctly excluded from the sweep's mandate.

## 3. Consolidated findings ledger (de-duped, severity-ranked)

| # | Sev | Surface / source | Finding | Reachable how | File |
|---|-----|------|---------|---------------|------|
| F1 | **medium** | red-team api-fuzz | `metrics` dict bounds **key count only, not key length** → one `POST /models` persists a 100 MB `state.json`; every later read/write re-parses the whole file → platform-wide slowdown for **all** principals. Validator's own comment claims to prevent exactly this. | authed `ml_engineer`/`admin` | `schema.py:133-141`, `repository.py:79-85` |
| F2 | **medium** | sweep OPS | `learning-queue` active-item **dedup bypassable via `episode_id` alias** (canonical id vs episode_id) → 2 active items for one physical episode. | authed write | `routes.py` (learning-queue create) |
| F3 | low | sweep QC | **Inter-annotator agreement gate ignores `assignee`** → one annotator double-submitting clears the agreement bar that gates `trained-ready`. *(QC-integrity gap — the most consequential correctness issue for the platform's actual purpose, though low by the dev-tool rubric.)* | authed annotator | `routes.py` qc + trained-ready |
| F4 | low | red-team persistence | Authed import is an **arbitrary-path existence/type oracle**; the resolved **canonical host path leaks into the *unauthenticated* `GET /imports`** feed. | authed `data_manager` → leaks unauth | `ingest.py:72-109`, `routes.py:514-538` |
| F5 | low | red-team persistence | **Read-only / unwritable data root 500s every endpoint** (incl. unauth GETs): lock file opened in append-create mode on the read path, outside the read-resilience try/except. | ops misconfig | `repository.py:87-96` |
| F6 | low | red-team api-fuzz | **Dataset dedup is exact-byte** → NFC vs NFD names coexist (visually identical rows). | authed `data_manager` | `routes.py:292-296`, `schema.py:29-34` |
| F7 | low | red-team api-fuzz | **C0/C1 control chars (NUL, ANSI esc) persist unsanitized** in stripped string fields. | authed write | `schema.py:29-34` |
| F8 | low | red-team persistence | `GET`/`PATCH /system/settings` **500 on a schema-violating persisted blob** — unrepairable via API (PATCH 500s before it can self-heal). | out-of-band state corruption | `routes.py:879-912`, `repository.py:120-122` |
| F9 | low | red-team persistence | Status-PATCH / list-GET **500 on an id-less persisted row** (`item['id']` raw subscript; `response_model` rejects). | out-of-band state corruption | `routes.py:208-212, 437-439` |
| F10 | low | **BOTH** sweep FRONTEND + red-team regression | **`.module-panel` selector is dead** (containers renamed to `.module`) → `syncWriteControls` form-lock never disables module inputs in live+unsigned/degraded mode. **Submit still gated** (button-disable + `canUseLiveWrites` backstop), so cosmetic only. *(Duplicate — collapsed to one.)* | always | `embodied-platform.js:266-283` |
| F11 | low | sweep FRONTEND | **8 of 11 rail tabs have `aria-controls` pointing at tabpanels that don't exist at initial load** (panels injected lazily on first nav) → dangling ARIA references. *(Needs a live browser to fully confirm UX impact.)* | always | `embodied-platform.js:1310` vs `index.html` |
| F12 | low | sweep DATA | `POST /imports` **`format` field is a silent no-op** — every non-lerobot format (rosbag/jsonl) accepted (200) and parsed as LeRobot anyway. | authed write | `routes.py` imports |
| F13 | low | red-team triage (bonus) | Poisoned `demo-state` localStorage with `datasets:[null]` passes validation and **crashes `renderDataTable` outside the try/catch**. Same-origin/self-inflicted. | attacker's own browser tab | `embodied-platform.js:481, 1739` |
| F14 | info | red-team api-fuzz | `frame_count` / counters have `ge=0` but **no upper bound** → giant ints persist. No compute/memory blowup (no `range()` over the value). | authed write | `schema.py:57` |
| F15 | info | sweep | **Canonical-id alias asymmetry**: `annotation-tasks` & `training-jobs` persist the raw (non-canonical) `dataset_id` alias, unlike simulation/deployment which store the resolved id. No observable QC miss. | — | `routes.py` |
| F16 | info | sweep OPS | Empty-body `PATCH /system/settings` writes an audit event despite making no change; dead `'open'` status in learning-queue dedup set. | — | `routes.py` |
| F17 | info | **BOTH** | `/session` passcode is whitespace-stripped before the constant-time compare. **Not a vuln** (padding a known secret is redundant; `hmac.compare_digest` still constant-time; zero secret bits leaked). | — | `routes.py:172`, `schema.py:29-34` |

## 4. Security posture — what was attacked and HELD (refuted findings)

These were filed and **rejected under independent re-run** — worth recording so they aren't
re-litigated:

- **Stored XSS — neutralized.** Backend persists raw HTML verbatim, but **every** frontend render
  path escapes (`escapeHtml`; the `trustedHtml:true` `tag()` path whitelists its CSS class via
  `statusToken()` and escapes content). `<img src=x onerror=…>` renders inert on all sinks.
- **Annotation timeline raw interpolation — unreachable.** `s.color`/`s.name` are pinned to a
  4-element constant `SKILLS` vocabulary; hostile gold JSON fields are dropped by `loadGoldSegments`.
- **Signature forge / role escalation — refuted.** Forged/empty signatures → 403; backend
  re-verifies HMAC on every write; RBAC matrix (41 scenarios) passed incl. authenticate-before-
  authorize ordering; passcode bypass attempts → 401/503 not 500.
- **Path-traversal write escape — refuted.** `/app` mount and import resolver both block traversal
  (`resolve(strict=True)`, scheme allowlist, NUL handled).

## 5. Prioritized remediation queue (blue-team input)

1. **F1** — add per-key `Field(max_length=…)` and/or a total metrics-payload byte cap so the request
   `422`s before persisting megabytes. *(highest impact; cross-principal)*
2. **F2** — dedup the learning queue on the **resolved canonical episode id**, not the raw alias.
3. **F3** — count agreement by **distinct `assignee`**, so one annotator can't self-satisfy the gate.
4. **F4** — stop echoing resolved host paths in `/imports` messages; don't surface authed-write
   probe results on the unauthenticated `GET /imports`.
5. **F5 / F8 / F9** — one **read-path-resilience** cluster: tolerate a missing/uncreatable lock file
   on shared reads; validate/repair `system_settings` to defaults on read; `item.get('id')` + skip
   malformed rows in list endpoints. (Mirror the existing collection-coercion posture.)
6. **F6 / F7 / F14** — input-hygiene cluster: NFC-normalize before dedup; reject/strip C0/C1
   control chars; add `le=` upper bounds.
7. **F10 / F11** — frontend cluster: fix the `.module` selector; make `aria-controls` resolve at
   load (or build panels eagerly / set `aria-controls` on activation).
8. **F12 / F13 / F15 / F16** — contract/consistency cleanups.

> Note: F1–F4 are the genuinely worthwhile fixes. F5–F16 are hardening consistent with the
> codebase's stated "never 500 on corrupt state" posture, but none is an exploitable boundary breach
> for this internal localhost tool.

---

## 6. Remediation status — blue team (2026-06-08)

**F1–F13 fixed and verified.** Six conflict-free, edit-only fixers (one per file-cluster) applied the
fixes; a gate re-ran every repro and the full suite; a harden pass converted the repros into permanent
regression tests. **F14–F17 (info) were deferred by scope decision** and remain open as hardening.

- **Gate:** all 13 findings **GREEN** (re-run with discriminating inputs, not happy paths); pytest
  **105 passed / 0 failed** — no regression vs the pre-fix baseline.
- **Harden + independent re-run:** **116 passed / 0 failed** (105 baseline + 11 new backend regression
  tests in `test_embodied_platform.py` / `test_qc.py` / `test_ingest.py`, + 3 static SPA assertions in
  `tests/embodied-platform-audit.mjs`).

Fix sites (all point-of-use; F8/F9 deliberately *not* pushed into the repository read layer, which
would have risked silent data loss):

| Finding | Fix | File |
|---|---|---|
| F1 | per-key length bound (≤128 chars) on `metrics`, raises 422 before persist | `schema.py` |
| F6 | NFC-normalize `name`/`storage_uri` on `DatasetCreate` (not shared `_strip_strings`) | `schema.py` |
| F7 | strip C0/C1 control chars in `_strip_strings` (preserves `\t \n \r`) | `schema.py` |
| F2 | dedup on resolved canonical `episode_id` before the active scan | `routes.py` |
| F8 | `_coerce_system_settings` → repair-on-read for GET and PATCH | `routes.py` |
| F9 | `item.get('id')` in `_find` + `_valid_rows` skips malformed rows (left on disk) | `routes.py` |
| F12 | reject unsupported import `format` → failed job, no materialization | `routes.py` |
| F3 | agreement only across **distinct** assignees; <2 annotators ⇒ fail-closed | `qc.py` |
| F4 | generic `_BAD_ROOT_MSG`; no canonical host path / existence-oracle in the persisted message | `ingest.py` |
| F5 | shared-read tolerates an uncreatable lock file (best-effort unlocked read) | `repository.py` |
| F10 | `.module input, .module select` selector (login form still excluded) | `embodied-platform.js` |
| F11 | `aria-controls` set on activation, after the lazy panel is built | `embodied-platform.js` |
| F13 | `normaliseState` drops non-object collection members | `embodied-platform.js` |

> **Commit-hygiene caveat (fail-loud):** the worktree was **already dirty** before remediation —
> `apps/embodied-platform/assets/annotation.js`, `embodied-platform.css`, and `sw.js` carry
> pre-existing, unrelated WIP (a filter-UI feature + cache-version bump), and `embodied-platform.js` /
> `index.html` mix that WIP with the F10/F11/F13 edits. The **backend** source + test changes are
> cleanly attributable to this remediation; the frontend is entangled. Separate the blue-team fixes
> from the pre-existing WIP before committing. Edit-only: nothing was committed.
