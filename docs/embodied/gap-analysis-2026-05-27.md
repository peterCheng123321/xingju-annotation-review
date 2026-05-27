# Embodied Labeler — Gap Analysis vs. Market Research

**Date:** 2026-05-27
**Branch:** `embodied/labeler`
**Inputs:** market research on Scale AI / Encord / LeRobot / Rerun (May 2026) + UX prior-art review in `annotation-ux-research-2026-05-23.md` + current code in `assets/embodied/`, `backend/api/embodied/`.

This compares **what we ship today** against the five evidence-backed gaps surfaced in the market research, plus the secondary workflows that VLA training (π0, OpenVLA, GR00T) actually demands. Each row ends with a concrete improvement and a rough size.

---

## 1. What we already have (the strong base)

The single-trajectory labeling loop is in good shape and already implements several of the patterns the research said were missing from incumbents:

| Capability | Where | Note |
|---|---|---|
| Episode-native data model | `backend/api/embodied/schema.py:16` `SubtaskSegment` keyed by `episode_index` + `start_frame`/`end_frame` + `skill_id` + optional `instruction_text` + `success` | This is exactly the "episode as primary object" abstraction the research flagged as absent from Scale/Encord/V7. |
| LeRobot-shaped output path | `routes.py:42` writes `<episode_id>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl` | Mirrors the LeRobot v3.0 dataset layout. Wire-compatible with the HF ecosystem in spirit, not yet in fact (see §3). |
| Atomic auto-save | `routes.py:74-89` tmp-file + `os.replace` | Multi-tab safe, survives mid-write crash. |
| Inline IoU-vs-gold review loop | `embodied.js:845` IoU calc + gold lane render at `embodied.js:936` | This is the single biggest research-validated differentiator — Scale/Encord/Labelbox don't show divergence-from-gold in the labeling UI in real time. |
| Keyboard-first ATLAS pattern | `embodied.html:362-379` JKL shuttle, S/I/O, ±1/±10 frame, Q/E segment jump, `[`/`]` edge nudge, Z/Shift+Z undo/redo, `\` loop, ⌘S save | Matches the consensus shortcut set in `annotation-ux-research-2026-05-23.md` §4 — already past the ATLAS baseline. |
| Proprio plot synced to timeline | `embodied.html:289` gripper signal under timeline | ATLAS-cited 5× boundary-error reduction. Single channel only — see §2. |
| Multi-schema label palettes | `assets/embodied/label_schemas.json` (tabletop / tool-use / navigation / handover) | Schema picker is in the UI. Good foundation; missing the "custom schema per project" loop. |

The honest read: **the per-episode labeler is mid-tier-commercial quality.** Where we lose to Scale/Encord/Labelbox is everything *around* the per-episode labeler — and where we lose to LeRobot/Rerun is the multi-rate, multi-modal time alignment story.

---

## 2. Gaps the research flagged — scored against our code

### Gap A — Multi-camera and multi-modal time alignment **(critical)**

**Research finding.** VLA training expects synchronized triplets from N cameras + action vector at control freq + language. Rerun does the visualization well; nobody lets you *correct* alignment in the labeling UI.

**Our state.** Single camera (`episode_meta.json` → `"camera": "exterior_image_1_left"`). Single proprio channel (gripper open/close). No joint-angle stream, no end-effector pose, no F/T, no action-vector cursor, no second/third camera view. The header even hardcodes `lerobot/droid_100 · ep 0 · ext_left`.

**What needs to change.**
- Add an N-camera viewport row with one synchronized scrubber driving all videos. Time-base is the canonical episode frame index; per-camera timestamp offsets are stored and editable.
- Generalize `gripper-plot` into a stacked proprio rail: pull every numeric column from the LeRobot Parquet (joint angles, end-effector x/y/z, gripper, optional F/T) and let the user toggle channels.
- Render the action stream as its own lane — the *commanded* action at each control step, aligned to the RGB frame cursor. This is the thing that's missing from every existing tool.

**Size.** Medium-large. Frontend: ~3 days for the camera grid + proprio rail; backend: ~2 days to ingest a real LeRobot episode and expose its arrays. Big credibility win.

---

### Gap B — Real LeRobot v3.0 import/export **(critical for credibility)**

**Research finding.** LeRobot v3.0 (Parquet for state/action + MP4-per-camera) is the de facto open format. Wire-compatibility is table stakes for adoption by any 50–2000-episode lab.

**Our state.** `schema.py:6` says "mirrors lerobot.annotations.schema.SubtaskSegment from the LeRobot fork at … Kept in sync by hand." There is **no actual import path** for an HF LeRobot dataset, no Parquet reader, no per-camera MP4 discovery, no episode-list endpoint. The demo episode is a single hardcoded MP4 + a JSON metadata sidecar baked into `assets/embodied/`.

**What needs to change.**
- `POST /api/embodied/datasets/import` that accepts an HF dataset slug (e.g. `lerobot/droid_100`) or a local LeRobot root. Discover `meta/episodes.parquet`, parse it, stream the per-episode Parquet and per-camera MP4 paths.
- `GET /api/embodied/datasets/{id}/episodes` and `…/episodes/{ix}` to drive a real episode picker in the UI.
- `GET /api/embodied/datasets/{id}/export` that emits annotations as a LeRobot-compatible additive sidecar (`meta/annotations/<annotator>/…`) — already half-done by the existing write path, just needs to round-trip and include the actual `LeRobotDataset` shape.

**Size.** Medium. ~3 days backend, ~1 day to wire the picker.

---

### Gap C — Failure-rollout triage view **(highest commercial leverage)**

**Research finding.** REFLECT / RoboFail prove the failure-mode-classification need is real; no product has shipped a "Linear for rollout triage" — cluster failures by VLM-tagged mode, route to reviewers, one-click new-failure-class.

**Our state.** `success: bool | None` on a `SubtaskSegment`. That is the entire failure model today. No rollout import, no failure taxonomy, no clustering view, no reviewer routing, no per-failure-mode aggregate. The medical platform plan in `PLATFORM_PLAN.md` has adjudication primitives we could borrow, but they're not wired to the embodied path.

**What needs to change (sequenced, MVP first).**
- Phase 1 (1 week): a second top-level view `/embodied/rollouts` listing imported policy-rollout episodes with a status filter (success / failure / disputed). Each row links into the existing labeler with `success` already prefilled from rollout metadata.
- Phase 2 (1 week): a failure-tag vocabulary on `SubtaskSegment` (additive, nullable `failure_modes: list[str]`). Surface failure-tag aggregates on the rollout list — "12 episodes tagged `grasp_slip`, 8 tagged `wrong_object`."
- Phase 3 (2 weeks): VLM-suggested failure tags (Claude or a local VLM) on a per-segment basis, human approves. This is the RoboFail / REFLECT productization the research said is open white space.

**Size.** 4 weeks for a credible cut. Phase 1 alone is ~5 days and unlocks the rest of the marketing story.

---

### Gap D — Per-segment language instruction editing **(small, high leverage)**

**Research finding.** Language relabeling at multiple granularities is one of the dominant workflows (NILS, RoboAnnotatorX, DeMiAn all auto-attack it). Humans hate it.

**Our state.** `instruction_text` is in the schema (`schema.py:24`) and is rendered **only** on gold-reference tooltips (`embodied.js:936`, `:939`). The labeler UI never lets you set or edit `instruction_text` on a segment you create. Free text input is missing entirely.

**What needs to change.**
- Add a text input to each segment row in the segment list (right next to the success toggle at `embodied.js:1428`). Auto-save on blur.
- Optional: a "draft from VLM" button per segment that prefills a Claude-generated language phrase keyed off the segment's frame range. Cheap to add given the language stream is just frames + skill_id.

**Size.** Small. ~1 day for the text field; ~2 days for the VLM-draft button. This single change converts the tool from "label skills" to "label skills + language" and closes the biggest research-flagged labeling-workflow gap.

---

### Gap E — Reviewer / vendor workflow **(medium, defining)**

**Research finding.** The lab↔vendor handoff is a Google Sheet today. The gold-IoU loop you already have *inside* the UI is exactly the primitive that solves it — but the surrounding workflow (assignment, reviewer view, divergence-against-gold dashboard, sign-off) is the product.

**Our state.** Per-annotator JSONL files per episode (`routes.py:42`), and a header-based "auth" that `routes.py:23-28` explicitly flags as TODO. No assignment, no reviewer role, no dispute queue, no "which of my vendor's labelers diverged most" aggregate.

**What needs to change.**
- Real auth: replace `X-Annotator-Id` header check with a session cookie or JWT issued by a login flow. Listed in code as the next-step blocker.
- Tasking model: `assignments` table mapping (episode, annotator, reviewer) with state machine (`assigned → submitted → approved | disputed`).
- Reviewer view: read-only labeler with diff-against-submitter, plus an aggregate page ranking annotators by mean IoU-vs-gold across their submitted episodes.

**Size.** Large — this is a feature, not a polish pass. ~3 weeks for a credible MVP. Probably the second-most commercially valuable item after Gap C.

---

### Gap F — Self-serve dataset + project management **(table stakes for shipping)**

**Research finding.** Scale/Encord are enterprise sales. The "Roboflow for VLAs" — a self-serve tier for 50–2000-episode labs — is empty.

**Our state.** Static page that opens to a hardcoded demo episode. No project, no dataset list, no upload, no signup. You can't onboard a second user without an engineer editing files.

**What needs to change.**
- Minimal project/dataset CRUD: `projects → datasets → episodes` hierarchy mirroring LeRobot.
- Upload/import flow (handles the same surface as Gap B, just from the user side).
- A landing page that's not the labeler.

**Size.** 2 weeks for a thin "you can sign up, create a project, import a LeRobot dataset, and label" path. Doesn't need to be polished — needs to exist.

---

### Gap G — VLM/SAM2-assisted segment proposals **(deferrable)**

**Research finding.** RoboInter ships SAM2-in-the-loop and VLM-drafted captions. Roboflow has Grounding DINO/SAM auto-labeling. Every serious 2026 tool has model-in-the-loop.

**Our state.** None. Every segment is hand-marked.

**What needs to change.** A "propose segments" button that runs a VLM or a small action-stream changepoint detector to suggest segment boundaries; user accepts/edits. Cheap heuristic first (changepoints on the gripper signal we already have), VLM later.

**Size.** Small-to-medium. 1 week for a gripper-changepoint proposer that's actually useful; 2-3 weeks for a real VLM-backed one.

---

### Gap H — Failure-mode taxonomy, multi-track timeline, RLDS export **(minor; round out the story)**

- **Failure modes.** Already covered as Gap C Phase 2.
- **Multi-track timeline (per-arm, per-effector).** Research §3 calls it out; we render one user track today. ATLAS / ELAN / RoboInter all stack tracks. Add when there's a bimanual dataset to motivate it.
- **RLDS export.** LeRobot v3 export covers most of this; a `rlds.tfrecord` writer is a half-day add when a user asks.

---

## 3. Priority stack (what I'd build in order)

Ranked by `(research-validated commercial leverage) × (current code's distance from "done")` — concrete, not aspirational.

1. **Gap D — per-segment instruction text editing.** ~1 day. The schema field exists. The UI doesn't expose it. Single biggest ROI on the board.
2. **Gap B — real LeRobot v3 import.** ~3-4 days. Without this the tool is a demo, with it the tool is wire-compatible with the entire open VLA ecosystem.
3. **Gap A — multi-camera + multi-channel proprio rail.** ~5 days. Single biggest credibility moat against incumbents that don't do it.
4. **Gap C Phase 1 — rollout triage list view.** ~5 days. Opens the failure-analysis product story the research said is white space.
5. **Gap E — real auth + assignment model.** ~3 weeks. The TODO in `routes.py:23` is also a sales-blocker the moment two labelers want to work in parallel.
6. **Gap F — self-serve project/dataset CRUD.** Bundled with Gap B's import path; ~2 weeks additional.
7. **Gap C Phases 2-3 — failure taxonomy + VLM-suggested tags.** ~3 weeks.
8. **Gap G — model-in-the-loop segment proposals.** Defer until the loop above is real.

Anything not in this list is polish or strictly speculative.

---

## 4. What we should *not* build (yet)

- **3D / point-cloud / LiDAR.** Encord owns this. The robot-manipulation lab segment we'd serve cares about RGB + proprio + action, not LiDAR. Revisit when an autonomous-mobile-manipulation customer asks.
- **Tactile.** Same — niche relative to where the VLA training money is.
- **Synthetic data generation.** `PLATFORM_PLAN.md` §10 covers this for medical. For embodied, it's a separate workstream — GR00T's Isaac pipeline is the bar, and we don't beat NVIDIA at simulation.
- **Cross-embodiment retargeting.** GR00T data-pyramid territory. Years of work; not a labeling-tool feature.

---

## 5. One-paragraph framing for the team

We have a small, sharp, keyboard-first per-episode labeler that already does the one thing every incumbent omits — inline IoU-against-gold review. The market research says the white space is (1) episode-and-action-stream-native data model, (2) failure-rollout triage, (3) self-serve for the 50-2000-episode lab. The current build is closer to (1) than I expected, has the primitive for the lab/vendor loop (2's prerequisite) already, and is furthest from (3). The next four weeks should be spent expanding the per-episode labeler from single-camera-single-proprio to multi-camera-multi-channel-with-language (Gaps A, B, D), then adding the rollout-triage view that makes this a *product* rather than a *tool* (Gap C). Everything else can wait.
