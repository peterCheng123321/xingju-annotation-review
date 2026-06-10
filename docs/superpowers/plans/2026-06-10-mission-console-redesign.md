# Mission Console Redesign — 2-Screen Proof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the embodied labeler and a new ops dashboard on the Mission Console chassis (data tree → viewport → inspector → time conductor → mode/status strips) per `docs/superpowers/specs/2026-06-10-mission-console-redesign-design.md`.

**Architecture:** A new `.console` CSS scope re-binds the existing `--ds-*` tokens to dark instrument values and adds a hairline CSS-grid chassis; `embodied.html` is restructured into the chassis with **zero changes to `assets/embodied/embodied.js`**; a shared `assets/console/console.js` ES module provides the ⌘K palette + tree builder; a new standalone `ops.html` + `assets/console/ops.js` proves the grammar on a management surface with in-page mock data.

**Tech Stack:** Vanilla HTML/CSS/JS (native ES modules, no build step), Tailwind CDN (already on the pages), IBM Plex Sans SC / Plex Mono, Node-based static audits (`node tests/*.mjs`), pytest backend suite (must stay green, untouched).

**Conventions that bind every task:** bump `?v=` cache-bust on any changed asset referenced from HTML; pair audit-assertion changes with the DOM change in the same commit; Chinese labels never below 13px; commit messages `feat(console): …` / `test(console): …`.

---

### Task 0: Commit the pre-existing working tree (PREREQUISITE — needs user go-ahead)

The working tree contains the owner's WIP + this session's reviewed fixes, and committed HEAD is self-broken (required `X-Annotator-Id` header landed in `54d27d1` without its consumers — a clean checkout runs red). Per-task commits below would otherwise entangle that work.

**Files:** everything currently modified (see `git status`).

- [ ] **Step 1: Confirm with the user** that the current working tree should be committed now. Do not proceed without a yes.
- [ ] **Step 2: Run the full verification before committing**

```bash
cd backend && .venv/bin/python -m pytest tests/embodied/ -q   # expect: 60 passed
cd .. && for t in embodied-design-audit annotation-studio-audit sidebar-routing-audit control-design-audit; do node tests/$t.mjs; done
```

- [ ] **Step 3: Commit in two slices** (consumer-pairing fix first, then the rest)

```bash
git add backend/tests/embodied/test_embodied.py backend/api/embodied/schema.py
git commit -m "test(embodied): pair X-Annotator-Id consumer tests with the /segments contract change"
git add assets/embodied/ embodied.html backend/api/embodied/ backend/tests/embodied/ tests/embodied-design-audit.mjs scripts/
git commit -m "feat(embodied): dataset/episode wiring, picker, hardening fixes from verified review"
```

- [ ] **Step 4: Verify clean tree:** `git status --porcelain` → only untracked noise (`.claude/`, docs), no `M` entries for source files.

---

### Task 1: Console design audit (failing) + `console.css` chassis

**Files:**
- Test: `tests/console-design-audit.mjs` (create)
- Create: `assets/console/console.css`

- [ ] **Step 1: Write the failing audit**

Create `tests/console-design-audit.mjs`:

```js
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ---------------------------------------------------------------------------
// WHY this audit exists: the owner rejected the CRM frame (top logo bar, route
// sidebar, card grid). These assertions pin the *structural* claims of the
// Mission Console spec so a future edit can't quietly reintroduce the frame.
// ---------------------------------------------------------------------------

const css = read('assets/console/console.css');

// Token re-binding: the chassis restyles existing components by re-binding
// the --ds-* custom properties inside the .console scope.
assert(/\.console\s*\{[^}]*--ds-canvas:/s.test(css), 'console.css must re-bind --ds-canvas inside .console scope');
assert(/--ds-ink:\s*#e/i.test(css), 'console ink must be a light value (dark ground)');
assert(css.includes('--ds-line:'), 'console.css must re-bind the hairline token');

// Hairline tiling, not cards: shadows and rounded separators are CRM grammar.
assert(!css.includes('box-shadow'), 'console.css must not use box-shadow (hairline tiling only)');

// Chassis regions exist as named grid areas.
for (const area of ['tree', 'viewport', 'inspector', 'conductor', 'bottombar']) {
  assert(css.includes(`grid-area: ${area}`), `console.css must define grid-area: ${area}`);
}
assert(css.includes('grid-template-areas'), 'chassis must be a named-area CSS grid');

// Bottom strips are part of the instrument signal (no top chrome).
assert(css.includes('.console-modes'), 'console.css must style the bottom mode strip');
assert(css.includes('.console-status'), 'console.css must style the bottom status strip');

// CJK floor: no font-size below 13px except the documented Latin-only
// micro-label class (.console-micro) and mono numerics (.console-mono-9/10).
const tooSmall = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
  .map((m) => parseFloat(m[1]))
  .filter((v) => v < 13);
const allowed = [...css.matchAll(/\.console-(?:micro|mono-\d+)[^}]*font-size:\s*(\d+(?:\.\d+)?)px/gs)]
  .map((m) => parseFloat(m[1]));
assert(
  tooSmall.length === allowed.length,
  `CJK floor: ${tooSmall.length - allowed.length} sub-13px font-size rule(s) outside .console-micro/.console-mono-* — Chinese labels must stay >=13px`
);

console.log('Console design audit passed');
```

- [ ] **Step 2: Run to verify it fails**

Run: `node tests/console-design-audit.mjs`
Expected: `ENOENT ... assets/console/console.css`

- [ ] **Step 3: Create `assets/console/console.css`**

```css
/* ============================================================================
   Mission Console chassis — spec: docs/superpowers/specs/2026-06-10-*.md
   One tiled skeleton: tree | viewport | inspector / conductor / bottombar.
   Dark instrument ground, 1px hairline separators, NO cards/shadows/top chrome.
   Components restyle via --ds-* re-binding; this file owns structure only.
   ========================================================================== */

.console {
    /* token re-binding: dark instrument values for the --ds-* system that
       embodied.css components already consume */
    --ds-canvas: #141619;
    --ds-surface: #1a1d20;
    --ds-surface-sunk: #101214;
    --ds-line: #26292e;
    --ds-line-strong: #343a40;
    --ds-ink: #e8ecef;
    --ds-ink-soft: #9aa3ab;
    --ds-ink-faint: #6a7178;
    /* brand teal demoted out of chrome — controls take neutral ink */
    --ds-brand: #aebfbb;
    --ds-brand-strong: #cfdedb;
    --ds-brand-tint: rgba(255, 255, 255, 0.06);
    --ds-accent: #ff5a36;
    --ds-accent-tint: rgba(255, 90, 54, 0.14);
    --ds-shadow: none;
    --ds-shadow-strong: none;
    background: var(--ds-canvas);
    color: var(--ds-ink);
}

/* ---- chassis grid ------------------------------------------------------ */
.console-chassis {
    display: grid;
    height: 100vh;
    grid-template-areas:
        "tree viewport inspector"
        "conductor conductor conductor"
        "bottombar bottombar bottombar";
    grid-template-columns: 236px minmax(0, 1fr) 320px;
    grid-template-rows: minmax(0, 1fr) auto 42px;
}

.console-tree      { grid-area: tree; border-right: 1px solid var(--ds-line); overflow-y: auto; min-height: 0; }
.console-viewport  { grid-area: viewport; overflow-y: auto; min-height: 0; }
.console-inspector { grid-area: inspector; border-left: 1px solid var(--ds-line); overflow-y: auto; min-height: 0; }
.console-conductor { grid-area: conductor; border-top: 1px solid var(--ds-line); }
.console-bottombar {
    grid-area: bottombar;
    border-top: 1px solid var(--ds-line);
    background: var(--ds-surface-sunk);
    display: flex;
    align-items: stretch;
}

/* ---- rails ------------------------------------------------------------- */
.console-rail-section { padding: 10px 12px; border-bottom: 1px solid var(--ds-line); }
.console-rail-title {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 10px;            /* Latin/abbr only — see .console-micro note */
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--ds-ink-faint);
    margin-bottom: 8px;
}
.console-micro { font-size: 10px; }   /* Latin-only micro labels; CJK floor exception */
.console-mono-10 { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 10px; }

/* ---- tree -------------------------------------------------------------- */
.console-tree-filter {
    width: 100%;
    background: var(--ds-surface-sunk);
    border: 1px solid var(--ds-line);
    color: var(--ds-ink);
    font-size: 13px;
    padding: 5px 8px;
    margin-bottom: 8px;
}
.console-node {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    text-align: left;
    font-size: 13px;
    color: var(--ds-ink-soft);
    padding: 3px 6px;
    border: 0;
    background: transparent;
    cursor: pointer;
}
.console-node:hover { background: var(--ds-brand-tint); color: var(--ds-ink); }
.console-node[aria-current="true"] { background: #24303c; color: var(--ds-ink); }
.console-node .console-node-meta { margin-left: auto; font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 13px; color: var(--ds-ink-faint); }
.console-node-group { padding-left: 14px; }
.console-node-annotated { color: #7ec98f; }

/* ---- inspector --------------------------------------------------------- */
.console-kv { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; padding: 4px 0; border-bottom: 1px solid var(--ds-line); }
.console-kv:last-child { border-bottom: 0; }
.console-kv dt { color: var(--ds-ink-faint); }
.console-kv dd { color: var(--ds-ink); font-family: "IBM Plex Mono", ui-monospace, monospace; margin: 0; }

/* ---- bottom strips ------------------------------------------------------ */
.console-modes { display: flex; align-items: stretch; }
.console-mode {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 16px;
    font-size: 13px;
    color: var(--ds-ink-soft);
    border: 0;
    border-right: 1px solid var(--ds-line);
    background: transparent;
    text-decoration: none;
    cursor: pointer;
}
.console-mode:hover { color: var(--ds-ink); background: var(--ds-brand-tint); }
.console-mode[aria-current="page"] {
    color: var(--ds-ink);
    background: var(--ds-surface);
    box-sizing: border-box;
    border-top: 2px solid var(--ds-accent);
}
.console-status {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 14px;
    font-size: 13px;
    color: var(--ds-ink-faint);
}
.console-status kbd {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 13px;
    border: 1px solid var(--ds-line-strong);
    padding: 0 5px;
    color: var(--ds-ink-soft);
}

/* ---- command palette (⌘K) ---------------------------------------------- */
.console-cmdk { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); z-index: 60; display: flex; align-items: flex-start; justify-content: center; padding-top: 14vh; }
.console-cmdk.hidden { display: none; }
.console-cmdk-panel { width: min(560px, 92vw); background: var(--ds-surface); border: 1px solid var(--ds-line-strong); }
.console-cmdk-input {
    width: 100%;
    background: var(--ds-surface-sunk);
    border: 0;
    border-bottom: 1px solid var(--ds-line);
    color: var(--ds-ink);
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 14px;
    padding: 12px 14px;
    outline: none;
}
.console-cmdk-list { max-height: 320px; overflow-y: auto; }
.console-cmdk-item { display: flex; justify-content: space-between; gap: 10px; padding: 8px 14px; font-size: 13px; color: var(--ds-ink-soft); cursor: pointer; }
.console-cmdk-item[aria-selected="true"], .console-cmdk-item:hover { background: #24303c; color: var(--ds-ink); }
.console-cmdk-item .console-cmdk-hint { font-family: "IBM Plex Mono", ui-monospace, monospace; color: var(--ds-ink-faint); }

/* ---- ops console pieces ------------------------------------------------- */
.console-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.console-table th {
    text-align: left;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 10px;             /* Latin/abbr column heads only */
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ds-ink-faint);
    border-bottom: 1px solid var(--ds-line-strong);
    padding: 6px 8px;
}
.console-table td { border-bottom: 1px solid var(--ds-line); padding: 6px 8px; color: var(--ds-ink-soft); }
.console-table tr:hover td, .console-table tr[aria-selected="true"] td { background: var(--ds-brand-tint); color: var(--ds-ink); }
.console-meter { display: inline-block; width: 72px; height: 4px; background: var(--ds-line); vertical-align: middle; }
.console-meter > span { display: block; height: 4px; background: var(--ds-ink-soft); }
.console-meter > span.risk { background: #d98c5f; }
.console-event { display: flex; gap: 8px; font-size: 13px; padding: 3px 0; color: var(--ds-ink-soft); }
.console-event time { font-family: "IBM Plex Mono", ui-monospace, monospace; color: var(--ds-ink-faint); }
.console-event[data-kind="pass"]   { border-left: 2px solid #7ec98f; padding-left: 8px; }
.console-event[data-kind="risk"]   { border-left: 2px solid #d98c5f; padding-left: 8px; }
.console-event[data-kind="assign"] { border-left: 2px solid #7b9ec9; padding-left: 8px; }

/* state colors are data, not chrome */
.console-state-pass { color: #7ec98f; }
.console-state-risk { color: #d98c5f; }

/* ---- restyle overrides for existing embodied components ----------------- */
/* Cards dissolve into the tiling: regions separate by hairlines, not boxes. */
.console .embodied-card { background: transparent; border: 0; border-radius: 0; box-shadow: none; }
.console .text-light { color: var(--ds-ink) !important; }
.console .embodied-helpbar { display: none; }
```

NOTE for the implementer: the audit forbids `box-shadow` in this file — the last override block intentionally says `box-shadow: none`, which contains the substring. Adjust the audit line to allow `box-shadow: none`:

```js
assert(!/box-shadow:\s*(?!none)/.test(css), 'console.css must not cast shadows (hairline tiling only)');
```

(Use this regex version in Step 1, not the plain `includes` version.)

- [ ] **Step 4: Run the audit to verify it passes**

Run: `node tests/console-design-audit.mjs`
Expected: `Console design audit passed`

- [ ] **Step 5: Commit**

```bash
git add tests/console-design-audit.mjs assets/console/console.css
git commit -m "feat(console): chassis CSS + dark token re-binding, pinned by structural audit"
```

---

### Task 2: Restructure `embodied.html` into the chassis

**Files:**
- Modify: `embodied.html` (whole body skeleton; inner blocks move intact)
- Modify: `tests/embodied-design-audit.mjs` (assertions where the DOM legitimately moved)
- DO NOT TOUCH: `assets/embodied/embodied.js`

The existing sections move **wholesale, inner DOM unchanged**, so every `getElementById` in `embodied.js` keeps resolving:

| Existing block (current lines) | New parent |
|---|---|
| `#video-section` content (96–228: video-frame, controls, segment-status, scrub) | `.console-viewport` |
| `#palette-section` (230–244), `#segments-section` (306–363), `.embodied-savebar` (364–373) | `.console-inspector` |
| `#timeline-section` content (245–305) | `.console-conductor` |
| `#toast-container`, `#help-overlay` (376–413) | unchanged, direct children of `<body>` |
| header (34–76) + helpbar (78–92) | **deleted**; replaced by tree rail + bottombar below |

- [ ] **Step 1: Update the embodied audit first (failing)**

In `tests/embodied-design-audit.mjs`, replace these assertions:

```js
// OLD (delete):
assert(html.includes('id="episode-picker"'), 'header should expose the episode picker select');
// NEW (add):
// WHY: console grammar — navigation is selection in a data tree, not a select
// control in a top bar. The tree container is populated by embodied-console.js.
assert(html.includes('id="episode-tree"'), 'left rail must expose the episode tree container');
assert(/<body[^>]*class="[^"]*console/.test(html), 'labeler must opt into the console scope');
assert(!/<header class="app-header/.test(html), 'console pages must not have a top app header');
assert(html.includes('class="console-chassis"'), 'labeler must use the chassis grid');
assert(html.includes('console-modes'), 'labeler must carry the bottom mode strip');
assert(html.includes('assets/console/console.css'), 'labeler must load the console chassis CSS');
```

Also delete the now-false assertion `assert(html.includes('id="episode-picker"') ...)` from the episode-source block added on 2026-06-10 (`'header should expose the episode picker select'`), and keep every `js.includes(...)` assertion unchanged (`embodied.js` is not modified).

Run: `node tests/embodied-design-audit.mjs` → Expected: FAIL (`left rail must expose the episode tree container`).

- [ ] **Step 2: Restructure the body**

In `embodied.html`:

1. `<body class="embodied-page font-sans antialiased min-h-screen">` → `<body class="embodied-page console font-sans antialiased">`.
2. Delete the `<header class="app-header embodied-app-header">…</header>` block (lines 34–76) and the `<div class="embodied-helpbar">…</div>` block (78–92).
3. Replace `<main class="embodied-main">` with the chassis. Final body skeleton (existing blocks marked MOVE are cut-pasted byte-identical):

```html
<body class="embodied-page console font-sans antialiased">
    <div class="console-chassis">
        <aside class="console-tree" aria-label="数据层级">
            <div class="console-rail-section">
                <div class="console-rail-title">XINGJU<span style="color:var(--ds-accent)">_</span>LABEL</div>
                <input id="episode-tree-filter" class="console-tree-filter" type="text"
                       placeholder="筛选回合…" aria-label="筛选回合">
            </div>
            <nav id="episode-tree" class="console-rail-section" aria-label="数据集与回合">
                <!-- populated by assets/console/embodied-console.js -->
            </nav>
        </aside>

        <section class="console-viewport">
            <!-- MOVE: entire current <section id="video-section">…</section> here,
                 dropping its classes to class="embodied-video-card" (keep id) -->
        </section>

        <aside class="console-inspector" aria-label="检查器">
            <div class="console-rail-section">
                <!-- MOVE: entire current <section id="palette-section">…</section> -->
            </div>
            <div class="console-rail-section">
                <!-- MOVE: entire current <section id="segments-section">…</section> -->
            </div>
            <div class="console-rail-section">
                <!-- MOVE: entire current <div class="embodied-savebar">…</div> -->
            </div>
        </aside>

        <section class="console-conductor">
            <!-- MOVE: entire current <section id="timeline-section">…</section> -->
        </section>

        <footer class="console-bottombar">
            <nav class="console-modes" aria-label="模式">
                <a class="console-mode" href="ops.html"><i class="fa fa-th-large" aria-hidden="true"></i> 工作台</a>
                <a class="console-mode" aria-current="page" href="#"><i class="fa fa-pencil" aria-hidden="true"></i> 标注</a>
                <a class="console-mode" href="index.html#annotation"><i class="fa fa-check-square-o" aria-hidden="true"></i> 质检</a>
                <a class="console-mode" href="index.html#stats"><i class="fa fa-bar-chart" aria-hidden="true"></i> 统计</a>
                <a class="console-mode" href="index.html#marketplace"><i class="fa fa-exchange" aria-hidden="true"></i> 市场</a>
            </nav>
            <div class="console-status">
                <span id="dataset-label" class="console-mono-10">lerobot/droid_100 · ep 0 · ext_left</span>
                <span>⌘K 命令</span>
                <button id="help-btn" class="console-mode" title="键盘快捷键 (?)" aria-label="打开键盘快捷键" style="border-right:0"><kbd>?</kbd></button>
            </div>
        </footer>
    </div>

    <div id="toast-container" class="fixed top-4 right-4 space-y-2 z-50"></div>
    <!-- MOVE: existing #help-overlay block unchanged -->

    <script src="assets/embodied/embodied.js?v=24" type="module"></script>
    <script src="assets/console/embodied-console.js?v=1" type="module"></script>
</body>
```

Notes that keep `embodied.js` working unmodified:
- `#dataset-label` and `#help-btn` keep their ids (now in the status strip).
- `#episode-picker` is gone; `initEpisodePicker()` already no-ops when the element is absent (`if (!picker) return;`).
- Every other id (`#video`, `#scrub-bar`, `#gold-lane`, `#timeline-lanes`, `#thumb-strip`, `#gripper-plot`, `#segment-list`, `#save-btn`, `#help-overlay`, …) moves with its block, unrenamed.
- `embodied-console.js` does not exist yet (Task 3); the page must still fully work before it loads — the `<script>` tag 404s harmlessly in dev, so ADD THE TAG IN TASK 3 INSTEAD if you prefer strictness; if added now, note the 404 in the commit message.
4. In `<head>`, add after the existing stylesheet link: `<link rel="stylesheet" href="assets/console/console.css?v=1">`, and bump `embodied.css?v=27` → `?v=28` only if you edit it (Step 3 may).

- [ ] **Step 3: Dark-contrast pass on `assets/embodied/embodied.css`**

Open the page (Step 4 servers) and fix only what reads wrong on the dark ground by APPENDING `.console`-scoped overrides to `assets/console/console.css` (never edit light-theme rules in `embodied.css`). Known candidates from the token flip: `.embodied-page .text-light` override (already handled), `.embodied-video-meta` chip background, `.timeline-track-label small` contrast, `#thumb-strip` background-color. Keep each override one line where possible.

- [ ] **Step 4: Verify**

```bash
node --check assets/embodied/embodied.js          # unchanged, still parses
node tests/embodied-design-audit.mjs              # passes with new assertions
node tests/console-design-audit.mjs               # still passes
./scripts/dev.sh                                  # static :8000 + api :8001
```

Browser: open `http://127.0.0.1:8000/embodied.html?dataset=demo&episode=0` — video plays, S marks a segment, ⌘S saves (local or backend), timeline/gold/gripper render in the conductor, toasts and help overlay work. No console errors except the missing `embodied-console.js` if the tag was added early.

- [ ] **Step 5: Commit**

```bash
git add embodied.html assets/console/console.css tests/embodied-design-audit.mjs
git commit -m "feat(console): restructure labeler into mission-console chassis (logic untouched)"
```

---

### Task 3: Shared `console.js` (palette + tree builder) and labeler wiring `embodied-console.js`

**Files:**
- Create: `assets/console/console.js`
- Create: `assets/console/embodied-console.js`
- Modify: `embodied.html` (ensure the module tag from Task 2 exists)
- Modify: `tests/console-design-audit.mjs` (wiring assertions)

- [ ] **Step 1: Extend the console audit (failing)**

Append to `tests/console-design-audit.mjs` before the final `console.log`:

```js
const consoleJs = read('assets/console/console.js');
assert(consoleJs.includes('export function initCmdk'), 'console.js must export the palette factory');
assert(consoleJs.includes('export function renderTree'), 'console.js must export the tree renderer');
// Palette is keyboard-first but must stay mouse-discoverable (click items work).
assert(consoleJs.includes("addEventListener('click'"), 'palette items must be clickable');

const labelerHtml = read('embodied.html');
assert(labelerHtml.includes('assets/console/embodied-console.js'), 'labeler must load its console wiring module');

const glue = read('assets/console/embodied-console.js');
assert(glue.includes("from './console.js'"), 'labeler wiring must reuse the shared console module');
assert(glue.includes('/api/embodied/datasets'), 'episode tree must come from the dataset registry');
```

Run: `node tests/console-design-audit.mjs` → Expected: FAIL (`console.js` missing).

- [ ] **Step 2: Create `assets/console/console.js`**

```js
/**
 * Shared Mission Console components — vanilla ES module, no build step.
 * initCmdk: ⌘K palette. renderTree: data-hierarchy rail.
 * Pages import these and supply their own data/commands.
 */

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/**
 * commands: [{ id, label, hint, match(queryLower) -> bool|score, run() }]
 * Returns { open, close } for programmatic control.
 */
export function initCmdk(commands) {
    const overlay = el('div', 'console-cmdk hidden');
    overlay.id = 'console-cmdk';
    const panel = el('div', 'console-cmdk-panel');
    const input = el('input', 'console-cmdk-input');
    input.type = 'text';
    input.placeholder = '输入命令或回合编号… (EP 42 ⏎ 跳转)';
    input.setAttribute('aria-label', '命令输入');
    const list = el('div', 'console-cmdk-list');
    panel.append(input, list);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    let items = [];
    let selected = 0;

    function close() { overlay.classList.add('hidden'); input.value = ''; }
    function open() { overlay.classList.remove('hidden'); input.value = ''; refresh(); input.focus(); }

    function refresh() {
        const q = input.value.trim().toLowerCase();
        items = commands.filter((c) => c.match(q));
        selected = 0;
        list.textContent = '';
        for (const [i, c] of items.entries()) {
            const row = el('div', 'console-cmdk-item');
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', String(i === selected));
            row.append(el('span', '', c.label(q)), el('span', 'console-cmdk-hint', c.hint || ''));
            row.addEventListener('click', () => { close(); c.run(q); });
            list.appendChild(row);
        }
    }

    input.addEventListener('input', refresh);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
            e.preventDefault();
            overlay.classList.contains('hidden') ? open() : close();
            return;
        }
        if (overlay.classList.contains('hidden')) return;
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            selected = Math.max(0, Math.min(items.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1)));
            [...list.children].forEach((n, i) => n.setAttribute('aria-selected', String(i === selected)));
        } else if (e.key === 'Enter' && items[selected]) {
            e.preventDefault();
            const q = input.value.trim().toLowerCase();
            close();
            items[selected].run(q);
        }
    });

    return { open, close };
}

/**
 * groups: [{ id, label, meta, children: [{ id, label, meta, annotated, current, onSelect() }] }]
 * filter: current filter string (lowercase) — children not matching are hidden.
 */
export function renderTree(container, groups, filter = '') {
    container.textContent = '';
    for (const g of groups) {
        const head = el('div', 'console-node', '');
        head.append(el('span', '', `▾ ${g.label}`), el('span', 'console-node-meta', g.meta || ''));
        container.appendChild(head);
        const kids = el('div', 'console-node-group');
        for (const c of g.children) {
            if (filter && !`${c.id} ${c.label}`.toLowerCase().includes(filter)) continue;
            const btn = el('button', 'console-node');
            btn.type = 'button';
            if (c.current) btn.setAttribute('aria-current', 'true');
            const mark = c.annotated ? el('span', 'console-node-annotated', '●') : el('span', '', '○');
            btn.append(mark, el('span', '', c.label), el('span', 'console-node-meta', c.meta || ''));
            btn.addEventListener('click', c.onSelect);
            kids.appendChild(btn);
        }
        container.appendChild(kids);
    }
}
```

- [ ] **Step 3: Create `assets/console/embodied-console.js`**

```js
/**
 * Labeler-page console wiring: episode tree + ⌘K commands.
 * Reuses the page's existing controls — embodied.js stays untouched.
 */
import { initCmdk, renderTree } from './console.js';

const API_BASE = document.querySelector('meta[name="api-base"]')?.content?.trim()
    || 'http://127.0.0.1:8001';
const params = new URLSearchParams(window.location.search);
const CURRENT_DS = (params.get('dataset') || 'demo').replace(/[^A-Za-z0-9_-]/g, '') || 'demo';
const CURRENT_EP = CURRENT_DS === 'demo' ? 0 : Math.max(0, parseInt(params.get('episode') || '0', 10) || 0);

function gotoEpisode(ds, ix) {
    const dest = new URL(window.location.href);
    dest.searchParams.set('dataset', ds);
    dest.searchParams.set('episode', String(ix));
    window.location.href = dest.toString();   // full navigation; beforeunload guards dirty work
}

let episodeEntries = [];   // flat [{ds, ix, task, annotated}] for palette jumps

async function loadTree() {
    const container = document.getElementById('episode-tree');
    if (!container) return;
    try {
        const r = await fetch(`${API_BASE}/api/embodied/datasets`);
        if (!r.ok) return;
        const datasets = await r.json();
        const groups = [];
        for (const ds of datasets) {
            let eps = [];
            try {
                const er = await fetch(`${API_BASE}/api/embodied/datasets/${encodeURIComponent(ds.id)}/episodes`);
                if (er.ok) eps = await er.json();
            } catch (e) { /* one unreadable dataset must not hide the rest */ }
            episodeEntries.push(...eps.map((ep) => ({ ds: ds.id, ix: ep.episode_index, task: ep.task || '', annotated: !!ep.has_annotations })));
            groups.push({
                id: ds.id,
                label: ds.label || ds.id,
                meta: String(ds.episode_count ?? eps.length),
                children: eps.map((ep) => ({
                    id: `${ds.id}:${ep.episode_index}`,
                    label: `ep ${ep.episode_index}`,
                    meta: (ep.task || '').slice(0, 14),
                    annotated: !!ep.has_annotations,
                    current: ds.id === CURRENT_DS && ep.episode_index === CURRENT_EP,
                    onSelect: () => gotoEpisode(ds.id, ep.episode_index),
                })),
            });
        }
        const filterBox = document.getElementById('episode-tree-filter');
        const draw = () => renderTree(container, groups, (filterBox?.value || '').trim().toLowerCase());
        filterBox?.addEventListener('input', draw);
        draw();
    } catch (e) {
        // Backend down: tree stays empty; the labeler's own demo fallback still works.
    }
}

function clickIfPresent(id) { document.getElementById(id)?.click(); }

const EP_RE = /^(?:ep\s*)?(\d+)$/i;
initCmdk([
    {
        id: 'jump',
        match: (q) => EP_RE.test(q) || episodeEntries.some((e) => `${e.ds} ${e.task}`.toLowerCase().includes(q) && q.length > 1),
        label: (q) => {
            const m = q.match(EP_RE);
            if (m) return `跳转回合 ep ${m[1]}`;
            const hit = episodeEntries.find((e) => `${e.ds} ${e.task}`.toLowerCase().includes(q));
            return hit ? `跳转 ${hit.ds} · ep ${hit.ix} — ${hit.task}` : '跳转回合';
        },
        hint: 'EP n ⏎',
        run: (q) => {
            const m = q.match(EP_RE);
            if (m) return gotoEpisode(CURRENT_DS === 'demo' && episodeEntries.some((e) => e.ds !== 'demo') ? episodeEntries.find((e) => e.ds !== 'demo').ds : CURRENT_DS, parseInt(m[1], 10));
            const hit = episodeEntries.find((e) => `${e.ds} ${e.task}`.toLowerCase().includes(q));
            if (hit) gotoEpisode(hit.ds, hit.ix);
        },
    },
    { id: 'save',   match: (q) => !q || '保存 save'.includes(q),         label: () => '保存全部 Save all',      hint: '⌘S', run: () => clickIfPresent('save-btn') },
    { id: 'loop',   match: (q) => !q || '循环 loop'.includes(q),         label: () => '循环播放选中片段 Loop',   hint: '\\\\', run: () => clickIfPresent('btn-loop') },
    { id: 'schema', match: (q) => !q || '标签集 schema'.includes(q),     label: () => '切换标签集 Label schema', hint: '',   run: () => document.getElementById('label-schema-select')?.focus() },
    { id: 'help',   match: (q) => !q || '快捷键 帮助 help'.includes(q), label: () => '键盘快捷键 Shortcuts',    hint: '?',  run: () => clickIfPresent('help-btn') },
]);

loadTree();
```

- [ ] **Step 4: Verify**

```bash
node --check assets/console/console.js
node --check assets/console/embodied-console.js
node tests/console-design-audit.mjs && node tests/embodied-design-audit.mjs
```

Browser (servers from `./scripts/dev.sh`, recorded dataset env set): tree shows demo + recorded with ● markers; clicking `ep 1` navigates; filter box narrows; ⌘K → `EP 0 ⏎` jumps; ⌘K → 保存 saves (watch the toast).

- [ ] **Step 5: Commit**

```bash
git add assets/console/console.js assets/console/embodied-console.js embodied.html tests/console-design-audit.mjs
git commit -m "feat(console): episode tree + cmdk palette on the labeler"
```

---

### Task 4: Ops console — `ops.html` + `assets/console/ops.js`

**Files:**
- Create: `ops.html`
- Create: `assets/console/ops.js`
- Modify: `tests/console-design-audit.mjs` (ops assertions)

- [ ] **Step 1: Extend the console audit (failing)**

Append before the final `console.log`:

```js
const ops = read('ops.html');
assert(!/<header class="app-header/.test(ops), 'ops console must not have a top app header');
assert(/<body[^>]*class="[^"]*console/.test(ops), 'ops page must opt into the console scope');
assert(ops.includes('class="console-chassis"'), 'ops page must use the chassis grid');
assert(ops.includes('id="pipeline-diagram"'), 'ops viewport must carry the transit-line pipeline diagram');
assert(ops.includes('id="event-log"'), 'ops left rail must carry the live event log');
assert(ops.includes('id="ops-inspector"'), 'ops must have a selection-driven inspector');
assert(ops.includes('embodied.html'), 'ops mode strip must link to the labeler');
const opsJs = read('assets/console/ops.js');
assert(opsJs.includes("from './console.js'"), 'ops must reuse the shared console module');
assert(opsJs.includes('MOCK'), 'ops data is in-page mock data — no backend writes');
```

Run: `node tests/console-design-audit.mjs` → Expected: FAIL (`ops.html` missing).

- [ ] **Step 2: Create `ops.html`**

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>工作台 · 星聚任务控制台</title>
    <link href="https://cdn.jsdelivr.net/npm/font-awesome@4.7.0/css/font-awesome.min.css" rel="stylesheet">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans+SC:wght@300;400;500;600;700&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="assets/console/console.css?v=1">
    <style>
        /* page-local minimum: console.css owns the system */
        body { margin: 0; font-family: "IBM Plex Sans SC", sans-serif; font-size: 14px; }
        .ops-panel { padding: 12px 16px; border-bottom: 1px solid var(--ds-line); }
        .ops-panel h2 { font-size: 14px; font-weight: 600; color: var(--ds-ink); margin: 0 0 10px; }
    </style>
</head>
<body class="console">
    <div class="console-chassis">
        <aside class="console-tree" aria-label="组织与项目">
            <div class="console-rail-section">
                <div class="console-rail-title">XINGJU<span style="color:var(--ds-accent)">_</span>OPS</div>
            </div>
            <nav id="org-tree" class="console-rail-section" aria-label="项目与批次"></nav>
            <div class="console-rail-section">
                <div class="console-rail-title">EVENT LOG</div>
                <div id="event-log" aria-live="polite"></div>
            </div>
        </aside>

        <section class="console-viewport">
            <div class="ops-panel">
                <h2>进行中的管线</h2>
                <svg id="pipeline-diagram" width="100%" height="120" role="img" aria-label="标注管线各阶段实时计数"></svg>
            </div>
            <div class="ops-panel">
                <h2>到期批次</h2>
                <table class="console-table" id="batch-table" aria-label="到期批次"></table>
            </div>
            <div class="ops-panel">
                <h2>审核员产能</h2>
                <table class="console-table" id="reviewer-table" aria-label="审核员产能"></table>
            </div>
        </section>

        <aside class="console-inspector" aria-label="检查器">
            <div class="console-rail-section">
                <div class="console-rail-title">INSPECTOR</div>
                <div id="ops-inspector"><p style="font-size:13px;color:var(--ds-ink-faint)">选择左侧批次或表格行查看详情</p></div>
            </div>
        </aside>

        <section class="console-conductor" style="padding:8px 16px;">
            <span class="console-rail-title">今日 · 2026-06-10</span>
            <span id="ticker" style="font-size:13px;color:var(--ds-ink-soft)"></span>
        </section>

        <footer class="console-bottombar">
            <nav class="console-modes" aria-label="模式">
                <a class="console-mode" aria-current="page" href="#"><i class="fa fa-th-large" aria-hidden="true"></i> 工作台</a>
                <a class="console-mode" href="embodied.html"><i class="fa fa-pencil" aria-hidden="true"></i> 标注</a>
                <a class="console-mode" href="index.html#annotation"><i class="fa fa-check-square-o" aria-hidden="true"></i> 质检</a>
                <a class="console-mode" href="index.html#stats"><i class="fa fa-bar-chart" aria-hidden="true"></i> 统计</a>
                <a class="console-mode" href="index.html#marketplace"><i class="fa fa-exchange" aria-hidden="true"></i> 市场</a>
            </nav>
            <div class="console-status">
                <span>⌘K 命令</span>
                <span>原型数据 · 不写入后端</span>
            </div>
        </footer>
    </div>
    <script src="assets/console/ops.js?v=1" type="module"></script>
</body>
</html>
```

- [ ] **Step 3: Create `assets/console/ops.js`**

```js
/**
 * Ops role console — prototype over in-page MOCK data (same numbers the old
 * dashboard showed). Actions mutate the mock + append event-log lines only;
 * nothing is written to the backend.
 */
import { initCmdk, renderTree } from './console.js';

const MOCK = {
    projects: [
        { id: 'med-ct', label: '医疗 CT 肿瘤分割', batches: [
            { id: 'CT-2025-001', label: '三甲医院 · 86/142 层', due: '今日', risk: true,  pending: 56,  stage: '审核' },
            { id: 'CT-2025-002', label: '三甲医院 · 0/98 层',  due: '06-12', risk: false, pending: 98,  stage: '标注' },
        ]},
        { id: 'robot-grasp', label: '机器人抓取数据集 v3', batches: [
            { id: 'EP-0042', label: 'ep 0042 · 抓取方块', due: '今日', risk: false, pending: 1, stage: '审核' },
            { id: 'EP-0043', label: 'ep 0043 · 放置入箱', due: '06-11', risk: true,  pending: 1, stage: '标注' },
        ]},
    ],
    stages: ['采集', '标注', '审核', '验收', '交付'],
    stageCounts: { 采集: 312, 标注: 1248, 审核: 7, 验收: 41, 交付: 0 },
    riskStage: '审核',
    reviewers: [
        { name: '张慧', domain: '医疗影像', load: 0.92 },
        { name: '王怡', domain: '机器人',   load: 0.55 },
        { name: '刘欣', domain: '医疗影像', load: 0.78 },
    ],
    events: [
        { t: '12:04', kind: 'pass',   text: 'ep0041 通过质检（IoU 0.93）' },
        { t: '12:02', kind: 'risk',   text: 'CT-2025-001 一致性下降 3.2%' },
        { t: '11:58', kind: 'assign', text: '王怡 ← ep0043 已分配' },
    ],
};

const $ = (id) => document.getElementById(id);

function logEvent(kind, text) {
    const now = new Date();
    const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    MOCK.events.unshift({ t, kind, text });
    drawEvents();
}

function drawEvents() {
    const box = $('event-log');
    box.textContent = '';
    for (const ev of MOCK.events.slice(0, 12)) {
        const row = document.createElement('div');
        row.className = 'console-event';
        row.dataset.kind = ev.kind;
        const time = document.createElement('time');
        time.textContent = ev.t;
        const span = document.createElement('span');
        span.textContent = ev.text;
        row.append(time, span);
        box.appendChild(row);
    }
}

function drawPipeline() {
    const svg = $('pipeline-diagram');
    const W = svg.clientWidth || 760;
    const y = 46, r = 9, pad = 40;
    const step = (W - pad * 2) / (MOCK.stages.length - 1);
    let html = `<line x1="${pad}" y1="${y}" x2="${W - pad}" y2="${y}" stroke="var(--ds-line-strong)" stroke-width="4"/>`;
    MOCK.stages.forEach((s, i) => {
        const x = pad + i * step;
        const risk = s === MOCK.riskStage;
        const color = risk ? '#d98c5f' : '#7ec98f';
        html += `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--ds-canvas)" stroke="${color}" stroke-width="4"/>`;
        html += `<text x="${x}" y="${y + 28}" text-anchor="middle" font-size="13" fill="${risk ? '#d98c5f' : 'var(--ds-ink-soft)'}" font-family="IBM Plex Sans SC">${s}${risk ? ' ⚠' : ''}</text>`;
        html += `<text x="${x}" y="${y - 18}" text-anchor="middle" font-size="13" fill="var(--ds-ink)" font-family="IBM Plex Mono">${MOCK.stageCounts[s]}</text>`;
    });
    svg.innerHTML = html;   // all content is from the MOCK literal above — no user input
}

function inspect(batch, projectLabel) {
    const box = $('ops-inspector');
    box.textContent = '';
    const dl = document.createElement('dl');
    const kv = (k, v, cls) => {
        const row = document.createElement('div');
        row.className = 'console-kv';
        const dt = document.createElement('dt'); dt.textContent = k;
        const dd = document.createElement('dd'); dd.textContent = v;
        if (cls) dd.className = cls;
        row.append(dt, dd);
        dl.appendChild(row);
    };
    kv('批次', batch.id);
    kv('项目', projectLabel);
    kv('阶段', batch.stage);
    kv('待处理', String(batch.pending));
    kv('截止', batch.due);
    kv('风险', batch.risk ? '⚠ 一致性偏低' : '正常', batch.risk ? 'console-state-risk' : 'console-state-pass');
    const actions = document.createElement('div');
    actions.style.marginTop = '10px';
    for (const [label, kind, note] of [['分配审核员', 'assign', '已分配下一位空闲审核员'], ['提升优先级', 'risk', '已置顶处理队列']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'console-mode';
        b.style.borderRight = '0';
        b.textContent = label;
        b.addEventListener('click', () => logEvent(kind, `${batch.id} ${note}`));
        actions.appendChild(b);
    }
    box.append(dl, actions);
}

function drawTree() {
    renderTree($('org-tree'), MOCK.projects.map((p) => ({
        id: p.id,
        label: p.label,
        meta: String(p.batches.length),
        children: p.batches.map((b) => ({
            id: b.id,
            label: b.id,
            meta: b.stage,
            annotated: !b.risk,
            current: false,
            onSelect: () => inspect(b, p.label),
        })),
    })));
}

function drawTables() {
    const batches = MOCK.projects.flatMap((p) => p.batches.map((b) => ({ ...b, project: p.label })));
    const bt = $('batch-table');
    bt.innerHTML = '<thead><tr><th>BATCH</th><th>PROJECT</th><th>STAGE</th><th>PENDING</th><th>DUE</th></tr></thead>';
    const tbody = document.createElement('tbody');
    for (const b of batches) {
        const tr = document.createElement('tr');
        for (const v of [b.id, b.project, b.stage, String(b.pending), b.due]) {
            const td = document.createElement('td');
            td.textContent = v;
            tr.appendChild(td);
        }
        if (b.risk) tr.lastChild.className = 'console-state-risk';
        tr.addEventListener('click', () => inspect(b, b.project));
        tbody.appendChild(tr);
    }
    bt.appendChild(tbody);

    const rt = $('reviewer-table');
    rt.innerHTML = '<thead><tr><th>REVIEWER</th><th>DOMAIN</th><th>LOAD</th></tr></thead>';
    const rb = document.createElement('tbody');
    for (const r of MOCK.reviewers) {
        const tr = document.createElement('tr');
        const meter = `<span class="console-meter"><span ${r.load > 0.85 ? 'class="risk"' : ''} style="width:${Math.round(r.load * 100)}%"></span></span> ${Math.round(r.load * 100)}%`;
        tr.innerHTML = `<td>${r.name}</td><td>${r.domain}</td><td>${meter}</td>`;   // MOCK literals only
        rb.appendChild(tr);
    }
    rt.appendChild(rb);
}

$('ticker').textContent = ' 今日到期 3 批次 · 待审核 1,248 · 质量通过率 96.8%（目标 95%）';
drawTree(); drawEvents(); drawPipeline(); drawTables();
window.addEventListener('resize', drawPipeline);

initCmdk([
    { id: 'goto-label', match: (q) => !q || '标注 label'.includes(q), label: () => '前往标注台', hint: '', run: () => { window.location.href = 'embodied.html'; } },
    { id: 'goto-qc',    match: (q) => !q || '质检 qc'.includes(q),    label: () => '前往质检',   hint: '', run: () => { window.location.href = 'index.html#annotation'; } },
]);
```

- [ ] **Step 4: Verify**

```bash
node --check assets/console/ops.js
node tests/console-design-audit.mjs
```

Browser: `http://127.0.0.1:8000/ops.html` — transit diagram renders with counts and the amber 审核 station; clicking a tree batch or table row populates the inspector; 分配/提升 buttons append event-log lines; mode strip's 标注 opens the labeler.

- [ ] **Step 5: Commit**

```bash
git add ops.html assets/console/ops.js tests/console-design-audit.mjs
git commit -m "feat(console): ops role console — org tree, event log, transit pipeline, inspector"
```

---

### Task 5: Full verification + owner walkthrough

**Files:** none modified (fix-forward only if checks fail).

- [ ] **Step 1: Static + unit gates**

```bash
node --check assets/embodied/embodied.js
node --check assets/console/console.js assets/console/embodied-console.js assets/console/ops.js
for t in console-design-audit embodied-design-audit annotation-studio-audit sidebar-routing-audit control-design-audit; do node tests/$t.mjs; done
cd backend && .venv/bin/python -m pytest tests/embodied/ -q    # expect 60 passed — backend untouched
```

- [ ] **Step 2: Browser walkthrough (both screens, recorded dataset env set)**

`./scripts/dev.sh` with `XINGJU_EMBODIED_DATASET_ROOT` pointing at a dataset (the synthetic fixture works: see `backend/tests/embodied/fixtures.py`). Verify on `embodied.html?dataset=recorded&episode=0`: tree highlights current node; annotate → ⌘S → reload → segments restored; ⌘K `EP 1 ⏎` navigates; conductor lanes share the playhead. Verify on `ops.html`: all Task 4 interactions. Capture one screenshot of each screen for the owner.

- [ ] **Step 3: Owner judgment** — present both screens against the old design (the spec's exit gate). Rollout to CT workbench / marketplace / stats is a NEW plan after approval.

---

## Self-review notes (run after writing, fixed inline)

- Spec coverage: chassis/tokens → Task 1; labeler restructure + tree + palette → Tasks 2–3; ops console incl. transit diagram + event log + mock-mutating inspector actions → Task 4; verification incl. CJK-floor audit → Tasks 1, 5. Out-of-scope list respected (no index.html, no backend edits).
- Type consistency: `initCmdk(commands)` / `renderTree(container, groups, filter)` signatures match across Tasks 3–4; `console-*` class names in JS match Task 1 CSS.
- Known judgment calls for the implementer: exact dark palette values may be tuned during the Task 2 contrast pass — keep them inside `console.css` `.console` scope; the audit only pins structure, not hex values.
