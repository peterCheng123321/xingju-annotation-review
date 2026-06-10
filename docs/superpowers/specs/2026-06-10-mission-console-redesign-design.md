# Mission Console Redesign — 2-Screen Proof (Design)

**Date:** 2026-06-10
**Status:** Approved by owner (direction + scope + design sections)
**Decision trail:** Owner rejected the current CRM-style design ("too corporate/generic, too dense/busy") and rejected reskins ("they all look like modern CRM"). Research across pro tools (DaVinci, Ableton, Bloomberg, Zed), the labeling-competitor landscape (Labelbox, Encord, CVAT, V7, Foxglove, rerun.io), and non-SaaS design languages produced four structural directions; owner chose **B — 任务控制台 Mission Console** (Foxglove/Rerun/NASA-MCT grammar) blended with A's bottom mode strip and C's command palette, proven on two screens before platform-wide rollout.

## Why (the diagnosis)

The "modern CRM" read is carried by the **frame**, not the palette. Seven tells: top logo bar; route sidebar; white card grid (gap + radius + shadow as separators); stat-chip rows; no center of gravity; brand color spread across chrome; modal/page-based editing. Reskins keep the frame, so they keep the read (cf. W&B, Gumroad). Competitive seam: every labeling competitor pairs a dark instrument editor with a generic light-SaaS management shell — nobody carries the instrument grammar across the whole product. Xingju's robotics users live in Foxglove/rerun.io; adopting that grammar platform-wide is simultaneously familiar to users and unlike every competitor.

## The chassis (governing structure, both screens)

```
┌────────────┬──────────────────────────────┬─────────────┐
│ data tree  │       viewport (dominant)    │  inspector  │
│ + event log│                              │ (selection- │
│            │                              │   driven)   │
├────────────┴──────────────────────────────┴─────────────┤
│ time conductor / event strip (full width)               │
├──────────────────────────────────────────────────────────┤
│ mode strip: 工作台·标注·质检·统计·市场   │ status: sync ⌘K │
└──────────────────────────────────────────────────────────┘
```

Rules:
1. **Navigation = selection.** The left rail is a data hierarchy (数据集 → 回合 / 项目 → 批次), never a list of page routes. Clicking a node repopulates viewport + inspector.
2. **One dominant surface.** Viewport owns ~60–80% of pixels; everything else serves it.
3. **Hairline tiling.** Regions separated by 1px rules on a shared dark ground. No cards, no shadows, no gaps, no border-radius as separator.
4. **No top chrome.** No logo bar. Identity lives in the bottom strip. Status/transport at the bottom (instrument convention).
5. **Selection-driven inspector, zero modals.** Click an object → its attributes edit in place in the right rail.
6. **Color is data.** Skill colors, state colors (green=pass, amber=risk, record-orange #ff5a36 for armed/destructive-adjacent actions). Brand teal is demoted out of chrome; it may appear as a data/identity color only.
7. **Coarse navigation = bottom mode strip** (from Direction A): 工作台 · 标注 · 质检 · 统计 · 市场. During the proof, modes not yet rebuilt link to the existing `index.html` sections.
8. **Fast jump = ⌘K palette** (from Direction C): type-to-jump (`EP 42 ⏎`), plus actions. Single overlay, keyboard-first, also mouse-discoverable.

### Design tokens

New `assets/console/console.css` defines `.console`-scoped tokens and chassis layout. Dark instrument ground (near-black neutrals, e.g. canvas ≈ #141619, panel ≈ #1a1d20, hairline ≈ #26292e — final values tuned during implementation); text neutrals warm-grey. **CJK floor: 13px minimum for Chinese labels** (IBM Plex Sans SC); IBM Plex Mono for timecodes, IDs, frame numbers, telemetry numerics; micro-labels (8–10px uppercase/letterspaced) reserved for Latin/abbreviation strings only.

**Restyle mechanism:** the labeler already styles components through `--ds-*` custom properties (`assets/embodied/embodied.css:4–18`). The `.console` scope **re-binds those variables to dark values** so existing components (palette pills, toasts, badges, segment list) restyle without rewriting their CSS; `console.css` adds only chassis structure + new components (tree, inspector, mode strip, palette, transit diagram).

## Screen 1 — Embodied labeler (`embodied.html`, restructured in place)

**Logic is untouched.** All of `embodied.js`'s behavior — save/load + X-Annotator-Id, localStorage fallback, JKL shuttle, undo/redo, segment CRUD, bundle fetching (`?dataset=&episode=`), sticky error handling, sprite measurement — stays as-is. This is a layout/DOM restructure plus two new vanilla components.

| Today | Becomes |
|---|---|
| Header `<select id="episode-picker">` | **Episode tree** in left rail: datasets → episodes from `GET /datasets` + `/episodes`, ● annotated markers, current node highlighted, type-to-filter box. Same navigation semantics (full page navigation with `?dataset=&episode=`, preserving the beforeunload guard). |
| Right column cards (skill palette, segment list, workflow panel) | **Inspector rail**: skill palette (compact) + selected-segment attribute editor (skill, frame range, success, IoU vs gold) + workflow/save state. Segment list stays as the inspector's list view; clicking a row selects + seeks (existing behavior). |
| Video card + scrub bar | **Viewport**: video dominant, source-status HUD overlaid on the image (bottom-right, mono), not a chip row. |
| Timeline card (lanes, gold lane, gripper, thumb strip) | **Time conductor**: full-width bottom panel stacking thumb strip, gold lane, user lanes, gripper trace — visually one instrument with shared playhead (logic already shared). |
| Header brand + back link + help/hotkey buttons | **Bottom strips**: mode strip (标注 active; 工作台 → `ops.html`, others → `index.html#...`) + status strip (storage-mode badge, autosave state, ⌘K hint, ? help). |
| — | **⌘K palette** (new, ~200 lines vanilla JS): episode jump (`EP 42`, fuzzy dataset/episode match), actions (保存, 切换标签集, 循环播放, 快捷键帮助). No framework. |

Keyboard model unchanged (S/I/O, JKL, Q/E, [/], Z, ⌘S); palette adds ⌘K. Existing cache-bust convention applies (bump `?v=` on changed assets).

## Screen 2 — Ops console (`ops.html`, new standalone page)

A new page proving the grammar on a management surface. **`index.html` is not modified** (its dashboard remains until the proof is judged; the 13.8k-line monolith is untouched). Data: the same demo/mock numbers the current dashboard shows, declared as a JS data module in the page — no backend changes.

- **Left rail:** org tree (项目 → 数据集/批次 → 任务) + **live event log** (scrolling, timestamped, state-colored: 通过/驳回/风险/分配 events) replacing notification chips.
- **Viewport:** dense **spec-grid telemetry tables** — 到期批次, 待审样本, 审核员产能 — set in mono with inline meters (no stat cards), plus the one artifact borrowed from Direction D: a **transit-line pipeline diagram** (SVG): 采集 → 标注 → 审核 → 验收 → 交付 as stations with live counts, one line per active project, amber station = risk concentration.
- **Inspector:** selecting a batch/task/row shows its attributes + actions in place (分配/提升优先级). Actions are prototype-level on this page: they mutate the in-page mock data and append a corresponding event-log line (no dead buttons, no backend writes).
- **Bottom strips:** same chassis; mode strip's 标注 links to `embodied.html`.

## Verification

1. **New `tests/console-design-audit.mjs`** pins the structural claims (Rule 9 — tests encode why): no top logo bar / no route-list sidebar in console pages; tree + viewport + inspector + conductor regions present; mode strip + status strip at bottom; `.console` token re-binding present; 13px CJK floor (no Chinese label below 13px in console CSS); no card/shadow separators in console CSS; ⌘K palette wired.
2. **Existing four audits stay green** (embodied audit will need its structural assertions updated where the DOM legitimately moved — e.g. picker→tree; changes paired with the restructure, intent preserved).
3. **Backend suite stays green** (60 passed; no backend changes).
4. **Browser walkthrough:** both screens exercised live (labeler annotate→save round-trip on recorded dataset; ops console tree/inspector/diagram interactions), side-by-side judgment by owner against current design.

## Out of scope (until the proof is judged)

CT workbench, marketplace, stats/统计大屏, all other `index.html` sections, any backend change, drag-to-rearrange docking (fixed tilings with collapsible rails only), saved per-role layouts (single layout per screen for the proof).

## Risks

- **Tree nav fatigue** for jump-around work → mitigated day one by ⌘K episode jump.
- **Dark + dense vs CJK legibility** → 13px floor enforced by audit; mono reserved for Latin/numeric.
- **Two design languages co-exist during the proof** (console pages vs CRM index.html) → accepted deliberately; mode strip bridges them; rollout decision comes after judgment.
- **embodied.html restructure touches a freshly-hardened page** → logic untouched, layout-only diffs; full e2e re-verification after restructure.
