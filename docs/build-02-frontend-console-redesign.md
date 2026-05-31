# Build 02 — Frontend console redesign (Claude Design handoff → real SPA)

Implement the **emerald "Direction A" console design** into our real SPA, **all 10 modules at full fidelity**,
**keeping every bit of existing functionality** (live API + offline fallback, RBAC, login/session, validation,
audit) and **wiring the new backend** (QC / real ingest / trained-ready). Light, calm-neutral, emerald accent,
geometric sans, data-first (forms in modals), interaction-driven motion.

## Design source (READ THESE — recreate faithfully; target tech = our vanilla no-build SPA, so the structure
largely transfers). Under `docs/design-ref/`:
- `system.css` — token system + primitives (buttons, chip, tag, card, metric, inputs, seg-toggle, search, table,
  modal, toast, eyebrow). **This is the single source of truth — port it verbatim** (it already includes
  `Noto Sans SC` for the Chinese UI).
- `app.css` — shell (topbar, lifecycle icon-rail, content), module layouts (metrics row, toolbar, table-card,
  bulkbar, pager, overview health-strip/gauge/bars/feed, scaffold, **annotation** stage/timeline/inspector).
- `console.html` — shell markup + Overview + Data + Annotation structure + create-dataset modal + toast.
- `app.js` — rail+router (`NAV`/`META`/`ICON`/`go()`), `spark()`, shared `toast`/`flashSave`, Data render
  (metrics, sortable table, checkbox bulk-select, modal), Overview binders.
- `annotation.js` — the episode-viewer engine (timer-driven playback, timeline segments/events/ticks, scrub,
  keyframe stepping, segment list, inspector tabs, keyboard). Fonts via Google Fonts `<link>` in `console.html`
  (`Geist`, `Geist Mono`, `Noto Sans SC`) — replicate it.

Screenshots exist in the bundle but the README says NOT to rely on them — the source has all dims/colors/rules.

## Target files (canonical tree `/Users/.../codex-embodied-platform`)
- `apps/embodied-platform/index.html` — rebuild to the new shell + 10 module sections + modal + toast.
- `apps/embodied-platform/assets/embodied-platform.css` — replace with `system.css` + `app.css` (ported, emerald).
- `apps/embodied-platform/assets/embodied-platform.js` — rebuild the UI layer (shell/router/render) ON TOP OF the
  preserved data layer (below). May add `assets/annotation.js` for the viewer engine (link it in index.html).
- `apps/embodied-platform/assets/icon.svg`, `manifest.webmanifest`, `sw.js` — update mark + theme to the new
  light/emerald palette; bump sw cache + `?v=`.
- `tests/embodied-platform-audit.mjs` — update assertions to the new design (meaningful, not tautological).

## DATA LAYER — PRESERVE VERBATIM (treat as a fixed library the new UI calls; do NOT change semantics)
From the current `assets/embodied-platform.js`, keep ALL of: the `API` endpoint map **including the new
`/datasets/{id}/qc`, `/datasets/{id}/trained-ready`, and the real `/imports`**; `fetchWithTimeout`, `apiGet`,
`apiWrite`; `currentPrincipal`/`writeHeaders` + the sessionStorage keys (`embodied.actor/role/signature`);
the RBAC funcs (`roleAllowedForAction`, `canUseLiveWrites`, `writeBlockReason`, `syncWriteControls`,
`NON_WRITE_ACTIONS`, `ACTION_ROLES`, `WRITE_ROLES`); `setStatus`, `updateModeBanner`; demo-state
(`DEMO_STATE_*`, load/persist/TTL/`isValidStoredDemoState`, `cleanupOldDemoStateKeys`); `normaliseState`,
`emptyClientState`, `COLLECTIONS`, `LIVE_ENDPOINTS`; `loadLiveState`/`loadDemoState`/`refreshState`/
`persistDemoState`; the FULL `runAction(action)` switch (every module's create/save/status/activate/settings +
session login + reset-demo) and its validation (`FieldValidationError`, `textInput`, `numberInput`,
`clearFieldErrors`, `setFieldError`); `escapeHtml`; the `tag()` semantic-class map; the login/`/session` flow.
The redesign re-skins and re-routes the UI; the network/state/RBAC/validation behavior is unchanged. All dynamic
text stays escaped (`escapeHtml`/textContent) — no raw interpolation of server/user data into innerHTML.

## Architecture — config-driven module renderer (so all 10 reach full fidelity cleanly)
Define a per-module descriptor and ONE list-renderer so the seven list modules share a path:
`MODULES = { data, training, models, simulation, deployment, learning, audit }` each with
`{ collection, eyebrow, title, sub, metrics(state), columns[], createAction, createFields[], rowActions(item),
statusActions }`. A `renderListModule(id)` builds: page-head (eyebrow+h2+sub + primary "create" → modal),
metric cards (`spark()` + Δ where data supports it; else value tiles), toolbar (search filter + chips + refresh +
result count), `table-card` (sortable headers, checkbox bulk-select + bulkbar, `⋯` row actions revealing
status-machine transitions / qc / activate / delete, pager), all from LIVE `state.data[collection]`. Create/save
flows open the shared modal whose submit calls the existing `runAction`. Bespoke modules:
- **overview** — health strip + queue-depth bars + sim-success gauge (`spark`) + training progress + activity
  feed (from `state.data` + monitoring), with `data-go` deep links. The home tab.
- **monitoring** — metric wall (the `MonitoringOverview` fields) as cards + the sim-success + QC gauges; refresh.
- **system** — settings in the new style (modal or inline card) → `runAction('save-settings')`, admin-gated.
- **annotation** — the episode-viewer (port `annotation.js`): queue fed from live `annotation_tasks` (fallback to
  the demo episodes), stage + scrubbable timeline + inspector tabs; inspector "通过" calls
  `runAction('save-annotation')`; keep the synthetic frame viewer (no real video backend).
Topbar: brand logo, title+crumb (driven by router), global search (⌘K → toast/no-op), the **savechip**, and the
**login/principal control** (the `who` area: signed-out → 登录 opens the session modal; signed-in → actor·role +
退出). Rail = the lifecycle icon-rail (`NAV` groups), active state, tooltips, attention badges (e.g. queue depth).

## New-backend surfacing (the point of "wire the new backend")
- **Data** module: row/section actions for **运行 QC** (`GET /datasets/{id}/qc` → show the QCReport: coverage,
  agreement, pass/fail) and **标记可训练 trained-ready** (`POST …/trained-ready`; on 409 show the failing reasons
  via warn toast; on success flashSave + tag the row). The create flow + an **导入 (import)** action use the real
  ingest (`runAction('create-dataset' / 'start-import')`).
- **Monitoring**: surface `sim_success_rate` and a QC summary.

## Invariants
- No build step. Plain HTML/CSS/ES + Google Fonts link. Chinese UI kept.
- **Motion is interaction-driven ONLY** (hover lifts, rail nudge, modal-close rotate, toggle slide, savechip ping,
  scrub). The resting state of every panel is ALWAYS visible — do NOT add entrance animations that start hidden
  (`opacity:0`) and reveal over time (the design chat documents this stranding content invisible). Respect
  `prefers-reduced-motion`.
- Preserve ARIA/keyboard: module switching keeps tab semantics; the annotation keyboard (Space/←/→/I/O/Enter) only
  fires while that module is active and not in an input.
- RBAC: create buttons + row actions disable per `writeBlockReason(action)`; show the reason as title; in live
  read-only (no signature) the login control is the path to unlock — never disable the login inputs themselves.

## Verify
- `node tests/embodied-platform-audit.mjs` (from worktree root) passes against the new design.
- `node --check apps/embodied-platform/assets/embodied-platform.js` (+ annotation.js) clean.
- `cd backend && <venv> -m pytest tests/embodied_platform -q` still green (frontend change must not touch backend).
- Every one of the 10 rail modules renders real content (no dead scaffold); login→live-write works; offline
  fallback still loads fixtures; create-modal + QC + trained-ready wired.
