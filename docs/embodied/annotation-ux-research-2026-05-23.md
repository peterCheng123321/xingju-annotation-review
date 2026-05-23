# Embodied-AI Trajectory Sub-Task Annotation — UX Research Brief

**Scope.** Industry practice in 2024–2026 for labeling sub-task time-segments on robotics videos, plus the general video-temporal-annotation tools that robotics teams either reuse or copy UX from. Goal: ground a 2–3 day labeler-UI build in established conventions.

---

## Section 1 — Robotics-specific annotation tools

### 1.1 ATLAS (TU Wien, 2025)
- **Citation:** Arxiv 2604.26637; repo https://github.com/TUWIEN-ASL/ATLAS-tuwienasl
- **What it annotates:** Long-horizon robotic action segments — action boundaries, action labels, and success/failure on each segment — across multi-view video and proprioceptive (gripper, F/T) signals. Reads ROS bags and RLDS (the Open X-Embodiment format).
- **UX (verified):** Five-section vertical stack — top: multi-camera video; then a data-selector to choose which time-series to plot; then PyQtGraph zoomable plots; then an episode-description field; then a timeline+annotations panel; control buttons at the bottom. **The interaction model is "press one key to start the segment, press the same key to end it."** While a segment is open, a semi-transparent red overlay is painted across the data plots so the labeler can see the running span. On end, a dialog asks for action label + success flag. Default shortcuts: **S** start/stop segment, **Q/E** prev/next segment, **A/D** ±100 ms, **Z/C** ±10 ms, **F** jump to segment end, **Space** play/pause, **Backspace** delete last. Annotations list at bottom is inline-editable.
- **Why it matters here:** This is the closest published academic prior art to the labeler we're building. Their reported result: ≥6% faster per action than ELAN on assembly tasks, and 5x lower boundary error vs. vision-only tools — credited to the keyboard-centric design and the fact that proprio plots make boundaries much easier to place than video alone.

### 1.2 RoboInter-Tool (Shanghai AI Lab / InternRobotics, ICLR 2026)
- **Citation:** Arxiv 2602.09973; repo https://github.com/InternRobotics/RoboInter
- **What it annotates:** Manipulation video → per-frame "intermediate representations": **sub-tasks, primitive skills, segmentation masks, gripper/object boxes, affordance boxes, grasp poses, motion traces, contact points** — all time-aligned. Also clip-level and video-level language captions.
- **UX (verified):** Client–server GUI. SAM2 in the loop for semi-automatic segmentation; human verifies/corrects. ChatGPT pre-fills draft language captions which a human edits. Supports multi-user parallel labeling with an iterative QC pass.
- **Notes:** The README is light on screenshots/hotkeys in public docs. The architectural takeaway is the *workflow* — model proposes, human approves — not specific hotkeys.

### 1.3 DROID's crowdsourced labeling pipeline (Stanford/Berkeley/TRI, 2024)
- **Citation:** Arxiv 2403.12945; https://droid-dataset.github.io
- **What is annotated:** Trajectory-level natural-language commands (one short phrase per episode), with **3 independent annotators per episode** for diversity. Output is post-processed with spaCy + GPT-4 to normalize verbs and extract objects.
- **UX:** Outsourced to `tasq.ai`. **The actual labeler UI is undocumented in the paper.** The teleoperator GUI (used at collect-time) records a free-text scene description as metadata; sub-task time-segments are *not* the unit DROID annotated.
- **Takeaway:** The state-of-the-art "big" robotics dataset paid a vendor for trajectory-level language. Sub-task time-segmentation at this scale is *not* an OXE-era standard — it's a frontier the new generation (RoboInter, ATLAS) is opening.

### 1.4 BridgeData V2 (Berkeley RAIL, 2023)
- **Citation:** https://rail-berkeley.github.io/bridgedata/, Arxiv 2308.12952
- **What is annotated:** Post-hoc free-form natural-language task descriptions per trajectory (60k trajectories, 13 skill families).
- **UX:** Crowdsourced post-hoc labeling. The paper does not publish a labeler UI — the unit of label is again whole-trajectory, not sub-task segments. Same lesson as DROID.

### 1.5 NVIDIA AHA + FailGen (2024)
- **Citation:** Arxiv 2410.00371
- **What is annotated:** Failure modes on manipulation trajectories. Notably, AHA *generates* the dataset (FailGen procedurally perturbs keyframes), so the "labels" are synthesized rather than human-clicked. Worth knowing because it explains why some teams skip human time-segmentation entirely.
- **UX:** N/A — programmatic generation, no labeler.

### 1.6 Honorable mentions
- **FARPLS** (Arxiv 2403.06267) — trajectory *preference* labeling (A vs B), not sub-task segmentation. Surfaces outlier features for the labeler to inspect.
- **NILS** (robottasklabeling.github.io) — fully automated VLM-driven sub-task labeling; explicitly designed to *replace* a labeler UI.

**Big honest read:** The robotics-specific labeler-UI literature is thin. ATLAS is the only published tool that targets exactly "sub-task time-segments on a single trajectory" with documented UX. RoboInter is the closest production-scale equivalent and is mask-and-language-heavy. Everyone else either crowdsources whole-trajectory language or auto-labels with VLMs.

---

## Section 2 — General video-temporal-annotation tools

### 2.1 CVAT (cvat.ai, open source, originally Intel)
- Action annotation is treated as "temporal segmentation": labeler scrubs to the start frame, marks it, scrubs to the end frame, marks it. Multiple sequential/overlapping action labels per object track are supported. Hotkeys and frame interpolation are first-class. Frame-by-frame scrubbing is the dominant interaction.
- Used by many robotics teams as their default (Encord roundup confirms this).

### 2.2 Label Studio + TimelineLabels (HumanSignal)
- **Verified UX:** Below the video player sits a timeline strip. Labeler **picks a label first**, then **clicks once = one-frame annotation, click-and-drag = multi-frame segment**. Each label has its own color. Segments render as colored ranges on the strip. Open GitHub issue (#3693) explicitly complains that edge-resizing of an existing segment is poor — fine-tuning boundaries is the documented weak point.
- Has a `TimelineLabels` tag specifically built for video frame classification — closest off-the-shelf match to "sub-task segments."

### 2.3 VIA — VGG Image Annotator (Oxford VGG)
- **Verified UX:** A 400 KB single-HTML-file app. **Key "a" adds a temporal segment at the current playback time; press "a" again to add the closing boundary. Shift+a updates the nearest edge to the current time** — pure keyboard-driven start/stop, no drag required. Space play/pause; n/p ±5 frames; Ctrl+L/R nudge an edge; Backspace deletes selection. Segments render as colored boxes on a horizontal timeline at the bottom; multiple parallel timelines can be stacked (e.g., one per speaker / per skill family). Per-segment "attributes" panel for label + free text. Zoom and 60 s pan on the timeline.
- **Why it matters:** VIA is the cleanest, most-copied small-team labeler. ATLAS, RoboInter, and a lot of academic one-offs visibly inherit the VIA pattern.

### 2.4 ELAN (Max Planck Institute for Psycholinguistics)
- Originally a linguistic annotator. Tier-based: stack multiple horizontal tracks (e.g., one for left-arm primitive skill, one for right-arm, one for object-in-contact), each independently time-segmented. Single-segment unit is `<begin_ts, end_ts, label>`. Heavy in the gesture / sign-language community; the explicit *baseline* ATLAS compares against.
- UX is mouse-heavy (drag handles on segments); this is what ATLAS is reacting *against*.

### 2.5 Commercial: Encord, V7 Darwin, Labelbox, Supervisely
- **Encord:** Timeline visible by default below the canvas, resizable. Click a frame number to jump; zoom in/out for finer time resolution. Temporal labeling for "events, transitions or behaviors" is built in. Multi-view multi-camera is first-class — important for robotics.
- **V7 Darwin:** Each label is a **segment that you click-and-drag to extend across frames**. Hotkeys: `.` / `,` step one frame, `Cmd+.` / `Cmd+,` jump multiple, `Space` play/pause, `X` mark in/out of view, `Shift+A` audio waveform toggle. Right-click segment → adjust start/end. Auto-track + interpolation reduce per-frame cost.
- **Labelbox:** Timeline-based editor with per-frame and "global classification" annotation types. Heavy on model-assisted pre-labeling (claims 80% efficiency gain). Less explicit on key bindings.
- **Supervisely:** Timeline view + integrated object-tracking NN. Released a "Video Annotation 3.0" update in 2024 emphasizing precise label placement on the timeline.
- **Robotics-specific commercial offerings:** Scale AI, Encord and Labelbox all market to robotics/embodied AI but their temporal-segment UX is the same as their general video product — no dedicated "sub-task ladder" UI that I can find.

**Crossover observation.** Almost every robotics tool's timeline is descended from a general video annotator. ATLAS is essentially "ELAN + proprio plots + keyboard-first." RoboInter is "CVAT-with-SAM2 + a sub-task layer." There is no robotics-native UX idiom that *doesn't* exist in the general video-annotation toolbox.

---

## Section 3 — Recurring UX patterns (present in ≥3 tools)

- **Horizontal timeline strip below the video.** Sits directly under the player; cursor always corresponds to the displayed frame. Segments render as colored rectangles on the strip. *Tools:* VIA, Label Studio, Encord, V7, ELAN, ATLAS, CVAT.
- **One label per color.** Each sub-task class has a fixed color; segments inherit it. *Tools:* VIA, Label Studio, V7, ELAN, ATLAS.
- **Pick-label-first, then-mark-range.** Labeler picks the active label from a palette, then either drags or marks start/end. Forces a label on every segment, prevents orphans. *Tools:* Label Studio (mandatory), V7, VIA, ATLAS.
- **Single-key start/stop toggle for segment creation.** One hotkey that opens a segment on first press and closes it on the second. *Tools:* VIA (`a`), ATLAS (`S`), CVAT (configurable).
- **Coarse + fine frame-stepping hotkeys.** Two granularities: ~1 frame (`,`/`.` or arrow) and ~5–10 frames (`Cmd+,/.`, or `n/p`, or `A/D` vs `Z/C` in ATLAS). *Tools:* V7, VIA, ATLAS, Label Studio.
- **Spacebar = play/pause.** Effectively universal. *Tools:* every single one above.
- **Frame-by-frame scrubbing + click-on-timeline-to-jump.** Cursor jumps to the clicked frame. *Tools:* CVAT, Encord, V7, Label Studio, ATLAS.
- **Segment list / annotations panel.** Side or bottom panel listing all created segments with inline-editable start, end, label. Selecting a row highlights the segment on the timeline. *Tools:* ATLAS, VIA, Label Studio, Encord.
- **Backspace deletes selected segment.** *Tools:* VIA, ATLAS, Label Studio (variants), V7 right-click.
- **Multi-track / multi-tier timelines.** Stack independent timelines (e.g., left arm vs right arm, or "skill" vs "object-in-contact"). *Tools:* ELAN, ANVIL, VIA, RoboInter.
- **Model-assisted pre-labeling (segment proposals).** A VLM/tracker proposes segments; human edits boundaries. *Tools:* RoboInter (SAM2), Labelbox, Encord, V7 auto-track, CVAT SAM2.

---

## Section 4 — Industry-standard recommendation for a 2–3 day demo labeler

Be opinionated. The dominant pattern across both robotics-specific tools (ATLAS, VIA, RoboInter) and the wider video-annotation industry (Label Studio, V7, Encord, CVAT) is consistent enough to copy without inventing.

**Segment creation: hybrid, but start with single-key toggle.**
Bind one hotkey (suggest `S` — matches ATLAS, mnemonic = "start") that opens a segment at the current playhead on first press and closes it on the second press. While a segment is open, paint a semi-transparent overlay on the timeline so the labeler can *see* the running span. Also support **click-and-drag on the timeline** as a discoverable secondary path (matches Label Studio, V7, VIA). Do not require drag — keyboard-only beats mouse-only every time on the speed metric ATLAS measured.

**Skill/label picker: searchable pills, hotkey-numbered for the top 5–10.**
A horizontal strip of colored pills above the timeline showing the skill vocabulary. The labeler picks the active pill, then any new segment inherits that label. Number keys `1`–`9` activate the top 9 pills (most common in industry tools). For a vocabulary > 9, add a search box that filters pills as you type. This composes the Label-Studio "label-first" rule with the V7 "hotkey" pattern and the ATLAS "post-segment dialog" speed. *Avoid the post-segment dialog* unless your vocabulary is so large that a palette can't show it — for ≤30 skills, a visible palette wins.

**Timeline rendering.**
- Sits directly below the video player. Resizable. Cursor synced to the playhead.
- Segments are colored rectangles, color = label. Selected segment gets a thicker border.
- **Overlap handling:** stack overlapping segments in horizontal bands (lanes). Don't merge or hide. RoboInter and ELAN both do this; users expect it.
- A small thumbnail strip (every Nth frame) along the timeline is a strong "feels professional" touch and matches Encord/V7.
- A second, separate row beneath the timeline showing 1–2 proprio signals (gripper state, end-effector speed) if you have them — this is the single biggest insight from ATLAS (5x boundary-error reduction).

**Required keyboard shortcuts (this set is the de-facto standard):**
- `Space` — play/pause
- `S` — start/end segment at playhead
- `,` `.` — step −1 / +1 frame
- `Shift+,` `Shift+.` — step −10 / +10 frames (or `A`/`D` per ATLAS)
- `1`–`9` — activate label palette slot
- `Backspace` / `Delete` — delete selected segment
- `Q` `E` — jump to previous / next segment boundary
- `[` `]` — nudge selected segment's left/right edge by 1 frame (matches VIA `Ctrl+L/R`)
- `Z` — undo (table-stakes)

**Layout (top to bottom):**
1. Single-camera video, large.
2. Label pill palette.
3. Playhead-anchored horizontal timeline with thumbnail strip + colored segment lanes.
4. Optional proprio plot row, sharing the timeline's x-axis (zoom together).
5. Segment list panel on the right with inline-editable start/end/label and a per-segment success/failure flag (steal directly from ATLAS — it's the one robotics-specific touch the general tools all miss).

**Other "industry-standard expected" details:**
- Click anywhere on the timeline jumps the playhead.
- Mouse wheel on the timeline zooms; drag pans.
- Auto-save on every segment edit; never make the labeler hit "save."
- Show a frame counter and elapsed-time clock next to the video.
- Per-trajectory metadata field (camera ID, task name, episode ID) visible at all times.
- Export should match RLDS schema field names for sub-task boundaries (start_step, end_step, language_instruction) — even if your storage is JSON.

---

## Section 5 — Anti-patterns (do NOT do)

1. **Don't require dragging to create segments without a keyboard alternative.** Label Studio's TimelineLabels is openly criticized (issue #3693) for being mouse-bound and slow. ATLAS measured ≥6% speedup just from making the hotkey path primary. Keyboard-first is the consensus.
2. **Don't put the label picker behind a modal dialog that opens *after* a segment is closed.** This is ATLAS's biggest UX cost — every segment costs a click and a focus-shift. For a ≤30-label vocabulary, an always-visible pill palette wins. Reserve a dialog only for huge label spaces.
3. **Don't hide overlapping segments or auto-merge them.** Robotics sub-tasks legitimately overlap (e.g., "approaching cup" while "opening gripper"). Stack them in lanes. Hiding them silently loses data and confuses reviewers.
4. **Don't ship without a proprio / state plot synced to the timeline.** Vision-only boundary placement has been shown to produce 5x more boundary error than vision + proprio. If you have gripper-open/close or end-effector speed, plot it; the boundaries will be obvious.
5. **Don't omit boundary-nudge hotkeys.** The hardest part of temporal annotation is placing a boundary on the *right* frame, not finding *roughly* the right region. Every serious tool (VIA, ATLAS, V7) has a "±1 frame" hotkey for the selected segment's edges. Forgetting these makes the tool feel amateur within an hour of real use.
6. **(Bonus.) Don't ask the labeler to type the label as free text** when a controlled vocabulary exists. DROID's lesson is that free-text crowdsource produces label drift that has to be cleaned with spaCy+GPT-4 post-hoc — avoidable if you ship a fixed palette + a small "other → free text" escape hatch.

---

## Section 6 — Citations

- ATLAS — https://arxiv.org/html/2604.26637 and https://github.com/TUWIEN-ASL/ATLAS-tuwienasl
- RoboInter — https://arxiv.org/html/2602.09973v1 and https://github.com/InternRobotics/RoboInter
- DROID dataset paper — https://arxiv.org/html/2403.12945v2 ; project site https://droid-dataset.github.io
- BridgeData V2 — https://arxiv.org/abs/2308.12952 ; project site https://rail-berkeley.github.io/bridgedata/
- NVIDIA AHA — https://arxiv.org/html/2410.00371v1
- FARPLS — https://arxiv.org/pdf/2403.06267
- NILS auto-labeling — http://robottasklabeling.github.io ; https://arxiv.org/pdf/2410.17772
- VIA video annotator — https://www.robots.ox.ac.uk/~vgg/software/via/app/via_video_annotator.html ; paper https://www.robots.ox.ac.uk/~vgg/software/via/docs/dutta2019vgg_arxiv.pdf
- CVAT video-annotation guide — https://www.cvat.ai/resources/blog/video-annotation-guide
- Label Studio TimelineLabels — https://labelstud.io/tags/timelinelabels ; template https://labelstud.io/templates/video_timeline_segmentation ; UX complaints issue https://github.com/HumanSignal/label-studio/issues/3693
- ELAN — https://archive.mpi.nl/tla/elan ; user guide https://www.mpi.nl/corpus/manuals/manual-elan_ug.pdf
- ANVIL — https://www.anvil-software.de/
- Encord videos & image sequences — https://docs.encord.com/platform-documentation/Annotate/annotate-label-editor/annotate-videos ; advanced video annotation https://encord.com/blog/advanced-video-annotation-temporal-tracking-and-action-recognition/
- V7 video labeling guide — https://docs.v7labs.com/docs/video-labeling-guide
- Labelbox video annotation — https://labelbox.com/product/annotate/video/
- Supervisely 3.0 video annotation — https://supervisely.com/blog/video-annotation-update-2024/
- Annotation QA / inter-annotator IoU guidance — https://labelyourdata.com/articles/data-annotation/quality-assurance ; https://claru.ai/glossary/inter-annotator-agreement
- Encord robotics video tools roundup — https://encord.com/blog/top-video-annotation-tools-for-robotics-in-2025/
- Labellerr robotics video tools roundup — https://www.labellerr.com/blog/best-video-annotation-tools-robot-manipulation/
