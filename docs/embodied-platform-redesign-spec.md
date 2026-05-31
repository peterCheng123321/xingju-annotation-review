# 具身平台运营台 — Complete Redesign + E2E Spec ("Ground Control")

This spec governs a **complete visual/UX redesign** of the embodied-AI production control console
**plus** closing the end-to-end loop. Two independent build streams (Frontend, Backend) share the
auth contract in §5. **Keep ALL existing functionality** — every module, field, validation, a11y
behavior, XSS-escaping, offline fallback, and role gating must survive.

Worktree (edit files here, absolute paths):
`/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform`

Frontend app dir: `apps/embodied-platform/`
Backend pkg:      `backend/api/embodied_platform/`  (+ `backend/api/main.py`)

---

## 1. Aesthetic direction — "Ground Control"

A precision **mission-control instrument console** for robot-fleet operations. Dark, layered, tactile,
data-dense but calm. NOT a generic admin template. Confident and memorable; restraint over decoration.

- **Theme:** dark instrument panel. Deep desaturated teal-black surfaces, layered elevation, hairline
  1px grid separators, a faint grain/scanline atmosphere on the app background (very subtle, behind panels).
- **Type (Google Fonts; replace Inter):**
  - UI / body / Chinese: **IBM Plex Sans SC** (weights 300–700). Carries the CJK glyphs.
  - Data / metrics / IDs / mono: **IBM Plex Mono** (tabular numerals for all numbers, KPIs, timestamps, IDs).
  - Latin display accents (eyebrows, wordmark, metric units, module labels): **Chakra Petch** (600/700),
    uppercase, letter-spaced. Use sparingly for instrument-panel character; Chinese falls back to Plex Sans SC.
- **Motion:** one orchestrated page-load (staggered panel/KPI reveal via animation-delay); refined hover
  on rows/nav/buttons; module-switch crossfade. ALL motion gated behind `@media (prefers-reduced-motion: reduce)`.

## 2. Design tokens (define as CSS variables in `:root`)

```
--bg:        #08110f;   /* app background (with subtle grain) */
--surface:   #0e1b19;   /* panels / cards */
--surface-2: #13२4...   USE #132523;  /* raised: KPI tiles, table header, inputs */
--surface-3: #18302d;   /* hover / active raised */
--hairline:  #21363300; USE #213633;  /* 1px separators / borders */
--hairline-strong: #2c4744;
--ink:       #e8f1ef;   /* primary text */
--ink-muted: #8aa39e;   /* labels, secondary */
--ink-faint: #5d7a75;   /* tertiary / placeholders */
--brand:     #1f8f78;   /* deep brand teal (evolved from #184e4a) */
--brand-lum: #34e0a1;   /* luminous signal accent (primary actions, focus, active) */
--brand-glow: rgba(52,224,161,0.16);
/* semantic status telemetry palette */
--st-neutral: #8aa0a0;  /* queued / open / set / current */
--st-info:    #4fb6e8;  /* running (live) */
--st-ok:      #34e0a1;  /* succeeded / accepted / active */
--st-warn:    #e0a93c;  /* review / rework / high priority */
--st-danger:  #f0664f;  /* failed / cancelled / urgent */
--shadow:     0 18px 40px rgba(0,0,0,0.45);
```
(The two lines marked "USE" above give the real hex — ignore the typo'd left side.)

Status → token map (drives `.tag` colors and any status dots):
- queued, open, set, current, normal → `--st-neutral`
- running → `--st-info`
- succeeded, accepted, active → `--st-ok`
- review, rework, high → `--st-warn`
- failed, cancelled, urgent → `--st-danger`
- low → `--ink-faint`

## 3. Layout & components to redesign (keep structure & IDs the JS depends on)

- **App shell:** sticky top header (wordmark + eyebrow + signed-in principal + status pill + actions),
  left module rail, summary KPI strip, mode banner, module panels. Keep the responsive collapse
  (rail → horizontal scroll < 900px; cards stack < 640px; the row→card transform < 640px MUST stay).
- **Module rail:** add a small inline SVG icon per module (data/annotation/training/models/sim/deploy/
  learning/monitoring/audit/system). Active state = luminous left accent bar + raised surface + brand-lum text.
  Preserve the `role=tablist/tab/tabpanel`, `aria-selected`, `aria-controls`, arrow/Home/End keyboard nav.
- **KPI tiles (summary-grid):** instrument tiles — eyebrow label (Chakra Petch), big mono number
  (tabular), a unit/sublabel, an accent left edge, and a tiny inline sparkline or bar. Fill the hollow space.
- **Buttons — establish hierarchy (currently all identical):**
  - `.btn-primary` (default action): brand-lum fill on dark, subtle glow on hover.
  - `.btn-secondary`: ghost/outline (hairline border, transparent, ink text).
  - `.btn-danger` (重置演示数据 / destructive): muted danger outline → danger fill on hover.
  Map: panel primary actions = primary; 刷新/secondary = secondary; 重置演示数据 = danger.
  Keep `data-action` attributes EXACTLY (JS binds on them) and keep disabled/aria-disabled behavior.
- **Tables (`.data-table`/`.row`):** raised header row, hairline dividers, row hover highlight, tabular-num
  for numeric cells, generous but tight rhythm, styled empty state. Status cells use the semantic `.tag`.
  Keep the JS-driven `role=table/row/cell/columnheader`, `data-label`, `.cell-label`, `.cell-value`,
  `.tag` class contract (see §4) and the `<640px` row→card layout.
- **Monitoring module — the headline win:** the JS currently renders monitoring as a plain table. Rebuild it
  as a **visual board**: a grid of metric tiles (dataset/episode/queued/running/active model/active
  deployments/open learning/recent audit) with semantic color + mini bar, and a **sim success-rate gauge**
  (0–1 → radial or horizontal gauge). The data still comes from `state.data.monitoring`
  (`MonitoringOverview` keys: dataset_count, episode_count, queued_jobs, running_jobs, active_model_id,
  active_deployments, open_learning_items, recent_audit_events, sim_success_rate). Keep a table fallback
  only if a metric is unknown. Use the `LABELS` map for names.
- **Header status pill** (`#api-status`): keep the `.live`/`.offline` classes + text logic; restyle as a
  telemetry indicator (dot + label). **Mode banner** (`#mode-banner`): restyle `.warning/.offline/.loading`.
- **Login / principal (NEW — see §5):** a header "登录" control opens a small inline form (actor name,
  role select over the write-roles, passcode); on submit calls `POST /session`, stores the principal, and
  the header shows the signed-in actor+role with a "退出" (sign out). When signed in with a valid signature
  and live API, write controls unlock (existing `canUseLiveWrites`/`syncWriteControls` logic already checks
  `currentPrincipal().signature`).

## 4. Frontend invariants (DO NOT BREAK)

- No build step. Plain ES/CSS/HTML. Fonts via Google Fonts `<link>`.
- Keep ALL element IDs the JS reads/writes (every `#...` in current index.html + the list/metric IDs).
- Keep `escapeHtml` usage and the `tag()` `{trustedHtml:true}` mechanism — all dynamic text stays escaped.
  When adding semantic color, extend `tag()` to add a status class (e.g. `tag--ok`) derived from the §2 map;
  do not interpolate unescaped user data.
- Keep the offline-demo fallback, demo-state versioning/TTL, `localStorage` persistence, role-gating,
  field validation + inline `.field-error`/`aria-invalid`, tab a11y, and hash routing.
- Bump asset cache-bust (`?v=`) on css+js together; bump `sw.js` cache name; update `manifest.webmanifest`
  `theme_color`/`background_color` to the dark theme and `icon.svg` to the new mark.
- Update `tests/embodied-platform-audit.mjs` to assert the NEW structure/classes (keep it meaningful, not
  tautological — assert real redesign markers: design tokens present, semantic tag classes, login control,
  monitoring tiles, button hierarchy classes, font links).

## 5. E2E auth contract (shared by both streams) — NEW

Add a session/login endpoint so live writes work end-to-end. The HMAC scheme already exists
(`sign_principal(actor, role)` over `XINGJU_EMBODIED_PLATFORM_AUTH_SECRET`); we expose a guarded way to mint it.

**Endpoint:** `POST /api/embodied-platform/session`
- Request JSON: `{ "actor": str(1..120), "role": str, "passcode": str }`
- `role` must be in the existing `WRITE_ROLES`. `passcode` is checked with `hmac.compare_digest` against env
  `XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE` (if that env is unset, the endpoint returns 503 "login disabled").
- On success → `200 { "actor", "role", "signature", "issued_at" }` where `signature = sign_principal(actor, role)`.
- On bad role → 403; bad passcode → 401; missing secret → 503. Strip/validate inputs (reuse StrictModel style).
- This is the documented dev/internal login boundary (put SSO in front for production). Do NOT weaken the
  existing signature verification on write routes.

**Same-origin serving:** in `backend/api/main.py`, mount the SPA so root-relative `/api/...` calls are same
origin: `app.mount("/app", StaticFiles(directory=<apps/embodied-platform>, html=True), name="embodied-platform-app")`.
Resolve the directory by path relative to the repo root; guard if missing. Keep existing routers/CORS/healthz.

**Run script:** `scripts/run-embodied-platform.sh` — sets a dev `XINGJU_EMBODIED_PLATFORM_AUTH_SECRET`,
`XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE`, and `XINGJU_EMBODIED_PLATFORM_DATA_ROOT` (under the worktree),
then runs `uvicorn api.main:app` from `backend/` on port 8099. Print the URL `http://127.0.0.1:8099/app/`.
Make it executable. Document the dev passcode in the script header.

**Tests (`backend/tests/embodied_platform/test_embodied_platform.py`):** keep all existing tests green
(read how they set the auth secret + sign principals first). Add:
- session success returns a signature that the write routes accept;
- session wrong passcode → 401, bad role → 403, missing secret/passcode env → 503;
- an **e2e round-trip**: obtain signature via `/session`, create a dataset, GET it back, confirm persisted +
  an audit event recorded. Use the existing test client + tmp data root + monkeypatched envs.

## 6. Verification (post-build)

- `python -m pytest backend/tests/embodied_platform/ -q` → all green.
- `node tests/embodied-platform-audit.mjs` → passes against the new design.
- Run script boots; `curl` round-trip: `/session` → POST `/datasets` with signature → GET shows it.
- Render every module + the login flow in a browser; dark theme, semantic status colors, monitoring viz,
  button hierarchy all present; responsive at 900/640.
