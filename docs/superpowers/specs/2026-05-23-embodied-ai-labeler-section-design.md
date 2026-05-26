# Embodied-AI Trajectory Labeler — Section in the Medical Platform SPA

**Date:** 2026-05-23
**Status:** Brainstorm-approved; awaiting written-spec review
**Owner:** Solo
**Budget:** ~2–3 days
**Stance:** Demo-grade. "Useful demo" — functional labeler the user can actually click through, on-brand with the medical platform, grounded in industry UX conventions. Not multi-user, not auth'd, not multi-camera.

---

## 1. Goal

Add an **Embodied-AI sub-task annotation section** to the medical platform's SPA (`星聚 / Xingju`). A labeler scrubs through a single-camera DROID episode, marks sub-task time-segments by skill, and saves them as JSONL in the schema the LeRobot fork's QC scorer already understands.

**What this delivers:**
- A polished, on-brand annotator UX (not a Gradio prototype) embedded in the medical platform.
- A canonical labeler the team can demo and dogfood.
- A persistence path (FastAPI route + JSONL files on disk) that produces output the fork's scorer can consume unchanged.

**What this does NOT deliver** (deferred to "approach B" or later):
- Multi-camera sync
- Reviewer view (gold-vs-annotator overlay, IoU heatmaps, Beta gauges) — that's the work the fork's existing Gradio viewer was supposed to be
- Authentication / multi-tenant
- Model-assisted pre-labeling (SAM2, VLM proposals)

## 2. Success criteria (binary, verifiable)

1. The medical SPA gains a navigable section at `embodied.html` reachable from `index.html`.
2. The section loads `assets/embodied/demo_episode.mp4` (a real DROID front-camera clip, ≤ 15 s, committed to repo) and scrubs frame-by-frame.
3. The labeler can create sub-task segments using **all three** discoverable mechanics: keyboard (`S` toggle), buttons, click-and-drag on the timeline.
4. The label palette is **always visible** above the scrub bar; `1`–`5` activate the five fixed skills.
5. A proprio gripper-state plot shares the timeline's x-axis, derived from DROID's `observation.state` for the same episode.
6. **Save All** POSTs to `/api/embodied/segments`; the medical FastAPI backend writes JSONL at `backend/data/embodied/demo_episode/meta/annotations/<annotator-uuid>/subtask_segments.v1.jsonl` in the fork's `SubtaskSegment` schema.
7. Reloading the page calls GET `/api/embodied/segments?…` and restores the saved segments.
8. Five backend pytest tests pass: write, validate frame order, create-annotator-subdir, GET-empty, full-replace overwrite.
9. The manual frontend checklist in §8 passes on Chrome/Safari on macOS desktop.
10. Zero edits to the medical platform's medical-imaging routes; zero edits to the LeRobot fork repo. (Pure addition to both.)

## 3. Out of scope (explicit)

- Anything visible in the existing medical-imaging routes (bbox / polygon / mask / keypoint UIs).
- Anything in the LeRobot fork. The fork stays at `/Users/peter/Downloads/project/lerobot-trajectory-qc/` untouched; its `SubtaskSegment` schema is copied into the medical backend by hand (33 lines) to avoid a cross-repo path-dependency.
- The reviewer view (Beta-posterior gauges, IoU heatmaps, gold-vs-annotator diff). That's the fork's Gradio viewer and stays where it is.
- Multi-camera. One front camera only.
- Mobile / responsive. Desktop-only demo.
- Authentication, RBAC, multi-tenant.

## 4. Architecture

### 4.1 File layout

**New files (medical platform repo):**
```
embodied.html                                          ← new SPA route
assets/embodied/demo_episode.mp4                       ← 5–10 MB, committed
assets/embodied/demo_episode.gripper.json              ← 1–2 KB, proprio
assets/embodied/sprite.png                             ← thumbnail strip
assets/embodied/NOTICE.md                              ← DROID CC-BY-4.0
assets/embodied/embodied.js                            ← all client logic
assets/embodied/embodied.css                           ← custom (minimal — most via Tailwind)
backend/api/embodied/__init__.py
backend/api/embodied/schema.py                         ← copied 33-line SubtaskSegment
backend/api/embodied/routes.py                         ← POST / GET endpoints
backend/data/embodied/.gitkeep                         ← output dir, gitignored otherwise
backend/tests/test_embodied.py
scripts/prep_embodied_demo.py                          ← one-time asset prep
```

**Modified files (one line each):**
```
index.html                                             ← add nav link to embodied.html
backend/api/main.py                                    ← app.include_router(embodied_router)
.gitignore                                             ← backend/data/embodied/ except .gitkeep
```

### 4.2 Schema reuse — pragmatic over pure

The fork's `lerobot.annotations.schema.SubtaskSegment` is 33 lines of Pydantic. We **copy** those 33 lines into `backend/api/embodied/schema.py` with a comment header citing the fork source. We do not depend on the fork as a path-dependency (couples the medical backend to a local checkout) and we do not vendor the whole `lerobot.annotations` package (over-imports).

Schema fields (unchanged from fork, except the one addition below):
```python
class SubtaskSegment(BaseModel):
    annotator_id: UUID
    episode_index: int = Field(ge=0)
    start_frame: int = Field(ge=0)
    end_frame: int = Field(ge=0)
    skill_id: str = Field(min_length=1)
    instruction_text: str | None = None
    ts_client: datetime | None = None
    schema_version: int = 1
    success: bool | None = None    # ← new optional field (ATLAS-inspired)

    @model_validator(mode="after")
    def _check_frame_order(self):
        if self.end_frame <= self.start_frame:
            raise ValueError("end_frame must be > start_frame")
        return self
```

The `success` field is the one industry-standard touch from ATLAS (TU Wien, 2025) that general video annotators omit. The fork's schema gains the field defensively too (separate task — see §11).

### 4.3 Backend routes

```
POST /api/embodied/segments
  body: { episode_id: str, annotator_id: UUID, segments: SubtaskSegment[] }
  effect: full-replace write to
          backend/data/embodied/{episode_id}/meta/annotations/{annotator_id}/subtask_segments.v1.jsonl
  response: 200 { written: int, path: str }

GET /api/embodied/segments?episode_id=…&annotator_id=…
  response: 200 SubtaskSegment[]  (empty list if file doesn't exist; never 404)
```

Both routes mount on the existing FastAPI app via one `include_router` line in `main.py`. No DB pool dependency.

### 4.4 Auth

None. Matches the platform's session-start decision ("leave the ports open"). The `annotator_id` UUID is generated client-side on first visit and stored in `localStorage`.

## 5. UI

### 5.1 Layout

Vertical stack, max-width 1440 px, centered. Same dark-card design system as `index.html`: zinc-900 backgrounds, zinc-800 panels, IBM Plex Sans SC for zh-CN, IBM Plex Mono for numerics, accent purple `#7c3aed`.

```
┌─────────────────────────────────────────────────────────────────────┐
│ ← 返回   嵌入式 AI 标注 · cadene/droid_100 · ep 0 · ext_left   ⓘ help │
├─────────────────────────────────────────────────────────────────────┤
│   Video panel (16:9, single front camera, large)                    │
├─────────────────────────────────────────────────────────────────────┤
│  Label palette  [1] ⬤reach  [2] ⬤grasp  [3] ⬤place  [4] ⬤lift  [5] ⬤idle │
├─────────────────────────────────────────────────────────────────────┤
│ ▶ ⏸ ◀1 1▶  ◀10 10▶   00:07.250 / 00:14.800   f 145 / 296            │
├─────────────────────────────────────────────────────────────────────┤
│ Timeline strip                                                      │
│  Lane 1: ▓▓▓░░░░░▓▓▓▓▓▓░░░░░░▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  │
│  Lane 2: ░░░░░▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  │
│  Thumbs: [■][■][■][■][■][■][■][■][■][■][■][■][■][■][■][■][■]        │
│  Gripper: ▔▔▔▔▔▔▔▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔                   │
├─────────────────────────────────────────────────────────────────────┤
│ Segment list                                                        │
│  ⬤ reach    0 → 47    ✓   ✎ ✕                                       │
│  ⬤ grasp   47 → 112   ✓   ✎ ✕                                       │
│  ⬤ place  112 → 196   ✗   ✎ ✕                                       │
├─────────────────────────────────────────────────────────────────────┤
│                                          [保存全部 Save all] →       │
└─────────────────────────────────────────────────────────────────────┘
```

### 5.2 Interaction model

**Industry-standard pick-label-first, then-mark-range.** The labeler:
1. Picks active label (click pill or press `1`–`5`).
2. Scrubs to start frame.
3. Presses `S` (or clicks ▶|Start). Translucent overlay paints across the in-progress timeline span.
4. Scrubs to end frame.
5. Presses `S` again (or clicks |▶End). Segment commits with the active label color — **no dialog**.

**Three discoverable creation paths**, all producing the same segment:
- **Keyboard** (primary, fastest — ATLAS measures ≥6% faster per segment): `S`…`S`
- **Buttons**: ▶|Start, then |▶End
- **Drag**: click-and-drag on an empty timeline lane to draft a span

### 5.3 Label palette

Five fixed pills, always visible above the scrub bar. Numbered `1`–`5` (badge shown). Active pill: brighter ring + filled badge. Colors:

| Skill | Hex | Tailwind class |
|---|---|---|
| reach | `#7c3aed` | violet-600 |
| grasp | `#10b981` | emerald-500 |
| place | `#f59e0b` | amber-500 |
| lift | `#0ea5e9` | sky-500 |
| idle | `#71717a` | zinc-500 |

### 5.4 Timeline strip — three rows, shared x-axis

- **Segment lanes:** colored rectangles per committed segment. Overlapping segments stack into lane 2/3 automatically — don't merge, don't hide.
- **Thumbnail strip:** sprite-sheet of every ~0.5 s frame, rendered as horizontal background-position offsets.
- **Proprio (gripper):** step-function SVG line, gripper-state (open=high, closed=low), derived from `observation.state` for the same episode. **5× boundary-error reduction** per ATLAS — non-negotiable per the research brief.

### 5.5 Custom scrub bar

Play / pause / ±1 frame / ±10 frame buttons (Font Awesome glyphs). Time readout `mm:ss.sss / mm:ss.sss` (IBM Plex Mono). Frame index `f N / total`. Click anywhere on the timeline = seek. Mouse wheel over timeline = zoom.

### 5.6 Keyboard map (ATLAS + VIA + V7 union)

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `S` | Start segment / end segment at playhead |
| `,` / `.` | Step −1 / +1 frame |
| `Shift+,` / `Shift+.` | Step −10 / +10 frames |
| `1`–`5` | Activate label palette slot |
| `Q` / `E` | Jump to previous / next segment boundary |
| `[` / `]` | Nudge selected segment's left/right edge ±1 frame |
| `Backspace` / `Delete` | Delete selected segment |
| `Z` | Undo last action |
| `?` | Show hotkey overlay |

### 5.7 Segment list

Bottom panel, full-width. Each row: color dot, skill label, frame range (`start → end`), success toggle (✓/✗), edit button (✎), delete (✕). Clicking a row seeks the video to segment start and selects the row. Inline edit on start/end fields.

The **per-segment success flag** is the one robotics-specific touch (ATLAS) that general video annotators don't include; we store it as the new optional `success: bool | None` field in `SubtaskSegment`.

## 6. Data flow

### 6.1 Save

```
Browser  ─POST /api/embodied/segments→  FastAPI ─validate→ ─write JSONL→  disk
         ←──── 200 {written:N, path} ──
```

Body shape:
```json
{
  "episode_id": "demo_episode",
  "annotator_id": "550e8400-e29b-41d4-a716-446655440000",
  "segments": [ { ...SubtaskSegment... }, ... ]
}
```

Full-replace write — the file is deleted (if exists) and rewritten with the posted list. Simpler than partial updates; fine for the demo's volume.

### 6.2 Load

```
Browser  ─GET /api/embodied/segments?episode_id=…&annotator_id=…→  FastAPI
         ←──── 200 SubtaskSegment[]  (empty if no file) ──
```

Fires on page mount. Empty list (not 404) when the annotator has never saved.

## 7. Asset prep — one-time recipe

`scripts/prep_embodied_demo.py` runs once, committed to the repo. Pseudo-code:

```python
# 1. hf_hub_download exactly one MP4 from cadene/droid_100:
#    videos/chunk-000/observation.images.exterior_image_1_left/episode_000000.mp4
# 2. hf_hub_download the matching parquet shard, pyarrow-read it, slice to episode_index==0,
#    extract observation.state[gripper_dim] (confirm dim against meta/info.json).
# 3. ffmpeg -i in.mp4 -t 15 -c:v libx264 -crf 23 -preset slow -an out.mp4
# 4. Slice gripper array to first 15s worth of frames, write JSON: list[float].
# 5. ffmpeg -i out.mp4 -vf "fps=2,scale=128:72,tile=N x 1" sprite.png  (~every 0.5s)
# 6. Write NOTICE.md with DROID CC-BY-4.0 attribution.
# 7. Print summary of frame counts, sizes.
```

Outputs (all committed to git):
- `assets/embodied/demo_episode.mp4` (~5–10 MB)
- `assets/embodied/demo_episode.gripper.json` (~1–2 KB)
- `assets/embodied/sprite.png` (~50–200 KB)
- `assets/embodied/NOTICE.md`

**Permission to download a backup:** the prep script supports `--source-episode N` and `--probe-only` flags so we can A/B two episodes before committing the better one. Only the chosen one ships.

## 8. Testing

### 8.1 Backend (pytest, `backend/tests/test_embodied.py`)

```python
def test_post_segments_writes_jsonl(client, tmp_data_dir):
    # POST 3 segments → GET reads back same 3 → file exists at expected path
def test_post_validates_frame_order(client):
    # POST end_frame <= start_frame → 422
def test_post_creates_annotator_subdir(client, tmp_data_dir):
    # First POST from new UUID → dir created
def test_get_empty_when_no_file(client):
    # GET for nonexistent annotator → 200 []
def test_post_full_replace(client, tmp_data_dir):
    # POST [s1, s2, s3], then POST [s1, s2] → file has only [s1, s2]
```

### 8.2 Frontend (manual checklist — no headless browser)

- Pill click activates; number key activates
- `S` opens segment, second `S` commits with active label
- Button path: ▶|Start then |▶End produces same segment
- Drag path: drag on empty lane produces same segment
- `[` / `]` nudge selected segment edges
- Click-on-timeline jumps the video
- Reload page → previously saved segments restore from backend
- Save All shows success toast; backend down shows error toast (segments stay in memory)
- MP4 load failure shows placeholder; UI stays interactive
- Hotkey overlay (`?`) renders all keys correctly

### 8.3 What's NOT tested

- Pixel-perfect rendering across browsers (manual eyeball on Chrome + Safari macOS desktop only)
- Mobile / tablet
- The asset-prep script in CI (it's a one-shot; tested locally during build)
- End-to-end fork-scorer-consumes-JSONL (handled in the spec's "Future work" section)

## 9. Error handling

| Failure | Behavior |
|---|---|
| Backend unreachable on save | Toast: "保存失败：后端无响应". Segments stay in memory; user can retry. |
| Backend 422 (validation) | Toast with first error message. Segment not committed. |
| Invalid client-side (end ≤ start) | Caught before POST; toast warning. |
| MP4 load failure | `<video>` falls back to a placeholder div. Timeline / palette stay interactive (user could still annotate "blind" against the proprio plot). |
| Proprio JSON load failure | Proprio row degrades to a blank strip with subdued styling. Everything else works. |
| GET fails on page mount | Toast: "无法加载已保存段". User starts with empty segment list. |

## 10. Industry-standard rationale

Every UX decision is grounded in the research brief at `/tmp/embodied-annotation-ux-research.md` (will be copied to `docs/embodied/annotation-ux-research-2026-05-23.md` during implementation). Anchor citations:

- **ATLAS (TU Wien, 2025, arxiv 2604.26637).** Single-key `S` start/stop toggle; segment list with inline edit + success flag; proprio plot sharing the timeline's x-axis. The closest published prior art to what we're building.
- **VIA — VGG Image Annotator (Oxford VGG).** Single-key `a` toggle; pill-style label palette always visible; small-team-friendly single-HTML pattern.
- **Label Studio TimelineLabels (HumanSignal).** Pick-label-first-then-mark-range. Open issue #3693 documents the cost of mouse-only segment creation (we avoid it by making keyboard primary).
- **V7 Darwin.** Standard hotkey set (`,`/`.` step, `Shift+.`/`Shift+,` jump). We copy this.
- **CVAT, Encord, ELAN.** Click-on-timeline-to-jump; segment lanes for overlapping; thumbnail strip on the timeline. All adopted.

Anti-patterns we explicitly avoid (per research §5):
1. Mouse-only segment creation
2. Post-segment label dialog
3. Auto-merging overlapping segments
4. Omitting the proprio plot (5× boundary-error penalty)
5. Omitting boundary-nudge hotkeys
6. Free-text labels for a controlled vocabulary

## 11. Risks / open questions

- **`hf_hub_download` rate-limiting** on the one-time prep run. Mitigation: cache locally; if needed, switch to `LeRobotDataset(..., download=False)` if user has it in their cache. The prep is one-shot so a 30-second retry loop is fine.
- **DROID `observation.state` gripper dim varies across episodes**. We hard-code the dim after confirming against `meta/info.json` for episode 0. Documented in the prep script comments.
- **Browser autoplay restrictions on `<video>`**. The user must click the page first before play. Acceptable; documented in the §8 manual checklist.
- **Schema duplication between fork and medical backend.** Both `SubtaskSegment` definitions need to stay in sync. Mitigation: comment header in each file pointing to the other; a future task syncs the `success` field back into the fork's schema (deferred — not in scope for this spec).
- **Single-camera limit might be questioned by demo viewers**. Documented as the deliberate "Approach A" scope in spec §3 and the `NOTICE.md`.
- **`embodied.html` is a second SPA file alongside `index.html`.** This is a small fork in the platform's structure. Acceptable for a section that's logically independent and saves us from ballooning `index.html`. If the platform later moves to a proper router, the two collapse cleanly.

## 12. Deliverables

- `embodied.html` + `assets/embodied/*` + `assets/embodied/embodied.js`
- `backend/api/embodied/{__init__.py, schema.py, routes.py}` + tests
- `scripts/prep_embodied_demo.py` + the committed assets it produces
- `docs/embodied/annotation-ux-research-2026-05-23.md` (research brief, archived from `/tmp/`)
- Nav-link addition in `index.html`
- One-line `include_router` in `backend/api/main.py`
- One-line `.gitignore` adjustment for `backend/data/embodied/`

---

*Implementation plan to be produced by the `writing-plans` skill next, saved to `docs/superpowers/plans/2026-05-23-embodied-ai-labeler-section-plan.md`. Plan will decompose into TDD tasks suitable for subagent-driven-development.*
