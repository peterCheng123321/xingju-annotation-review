# Submission readiness — "a functional annotation tool, once we plug the data in"

**Verdict: NOT met as-is.** The platform today is a control console + an annotation-**task tracker** + a
**synthetic** episode viewer. You cannot yet point it at real episode data, *see* it, annotate against the
pixels, and get usable labels out. Code evidence + the concrete missing functionalities + the critical path below.

## What the code actually does today (evidence)
- **Episodes carry no media.** `schema.py EpisodeCreate` = `dataset_id, episode_id, robot_cell, frame_count` —
  **no video / frame / observation / camera reference.** Ingest (`ingest.py`) reads only `meta/info.json` +
  `meta/episodes.jsonl` (`episode_index, length, tasks`) — **metadata only, no frames/media.**
- **No media-serving route.** There is **no endpoint that serves an episode's frames/video/proprio** to a viewer
  (`routes.py` has none). The design's viewer (`annotation.js`) animates a **simulated** bounding box — a mock.
- **Annotation is "blind" frame-ranges.** `AnnotationLabel = {start_frame, end_frame, skill_id, confidence}`
  stored inside `annotation_tasks` in `state.json`. You record numbers, not labels made against visible frames.
- **No export.** The platform has **no way to export annotations** (e.g. LeRobot `subtask_segments.v1.jsonl`).
  The *separate* labeler (`projects/.../embodied/routes.py`) DOES export that format — but it's a different app,
  bound to one bundled demo clip, not plug-in-data-driven, and not integrated here.

## Missing functionalities to clear the bar (in priority order)
1. **Episode media pipeline (the #1 blocker).** (a) Episodes/ingest must capture media refs — video per camera +
   proprioception/gripper signals + a thumbnail sprite. (b) A backend route must **serve** those (frames/mp4 +
   signals) for a given episode. (c) The viewer must load the **real** frames (replace the synthetic stage).
   Without this, annotation is blind.
2. **Real annotation authoring in the viewer.** Create / edit / delete trajectory segments by marking in/out on
   real frames (frame-accurate), set success / language-grounding / safety-event, and **persist per annotator**
   via `runAction('save-annotation')`. (The design viewer's segments are hardcoded demo data — they must become
   user-authored against the loaded episode.)
3. **Export to a standard format.** Produce LeRobot-style `subtask_segments` JSONL (the format the separate
   labeler already emits) per episode+annotator, so: plug data in → annotate → **usable labeled data out**.
4. **Gold / reference + IoU QC on real annotations.** Import a gold reference, score user labels vs gold via
   temporal IoU (the labeler already does this), and feed the existing `qc.py` gate. Today `qc.py` does
   inter-annotator agreement but no gold-vs-user QC.
5. **Real assignment & queue.** The annotation queue must be fed by **live assigned `annotation_tasks` / episodes**
   (the design queue is hardcoded demo episodes); filters by status/assignee already exist in the data model.

## Fastest credible path (recommended)
The **separate labeler is already a real, frame-accurate annotation tool** (video + JKL scrub + mark in/out +
temporal-IoU-vs-gold + JSONL export). The highest-leverage move is to **bring its real capabilities into the
platform's annotation module + add the media pipeline (#1)** rather than rebuild from the synthetic mock:
- Backend: extend `Episode`/ingest with media refs; add an episode-media route (serve mp4/frames + gripper/proprio
  + sprite); add an **annotation export** endpoint (JSONL); add gold import + gold-vs-user IoU to `qc.py`.
- Frontend: wire the redesigned annotation viewer to the media route + real segment authoring/persist/export,
  porting the labeler's frame-accurate marking + IoU QC.
Then "plug the data in" = register dataset → ingest episodes (with media) → assign → annotate on real frames →
QC vs gold → export — an end-to-end functional annotation tool.

## Scope note
This is consistent with `NORTH-STAR.md` (the differentiated core is annotation+QC). The current builds (frontend
redesign, backend review) do **not** add the media pipeline — that's the next build, and it is the thing that
actually satisfies the submission requirement. Recommend sequencing it right after the redesign lands.
