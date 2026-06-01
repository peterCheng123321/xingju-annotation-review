# Embodied-platform code review — 2026-05-31 (xhigh recall)

Scope: `git diff 11f4f2c..codex/embodied-platform` — the keyboard-first rapid
segment-labeling frontend (`annotation.js`, `embodied-platform.js`,
`index.html`, `sw.js`) + the episode-identity dataset-scoping fix + ingest/
settings hardening (`backend/api/embodied_platform/{routes,ingest,schema}.py`)
+ added tests. 9 finder angles → 1-vote verify → gap sweep. Findings below are
ranked; correctness outranks cleanup/altitude. Verified against the committed
refs (a media-annotation branch was editing the working tree during review).

## Correctness

1. **[HIGH] `afterSave` advances the queue + wipes authored segments + shows a
   "已通过 · 进入下一片段" success toast on a FAILED live save.**
   `annotation.js` ~402/453. `runAction`'s catch (`embodied-platform.js:1107`)
   swallows every error and resolves; `passAndAdvance` (Enter, l.395) chains
   `.then(afterSave)` and the `#b-pass` click (l.453) `queueMicrotask(afterSave)`.
   `afterSave` gates advance/toast on **local segments being non-empty**, not on
   save success. Trigger (narrow but real): a write-eligible user whose live
   save fails (422 / network / timeout) — the read-only/RBAC path is unreachable
   (`#b-pass` is disabled by `syncWriteControls`). Result: false "passed" toast +
   queue advance + `selectEpisode` sets `segments=[]`, losing the work. The
   status bar shows "操作失败" simultaneously — contradictory. Fail-loud violation.
   *(The just-merged media-annotation agent independently flagged this same boundary.)*

2. **[HIGH] Stage `TOTAL=240` is hardcoded, never bound to the episode's real
   `frame_count`.** `annotation.js:29,259`. `seek`/`commitSegment` clamp to 240;
   authored `end_frame` can exceed the real `frame_count`, which the backend
   rejects 422 (`routes.py:576`). On any live episode <240f a legitimately-marked
   segment can't save; >240f the tail is unreachable. `buildQueue` already carries
   the real `frame_count` (`annotation.js:94`) but only displays it. This is the
   concrete trigger that feeds finding #1. *(Media branch fixes this for media
   episodes only — synthetic/live queue episodes still use 240.)*

3. **[MED] `advanceQueue` duplicate-commit + silent wrap-around.**
   `annotation.js:408`. `nextItem = queue[idx+1] || queue[0]`. For a single-item
   queue (the live fixture has exactly one `annotation_task`), `nextItem.id ===
   player.sel` takes the `renderQueue()` branch **without** resetting `segments`,
   so a second Enter re-POSTs the same labels as a duplicate task (no backend
   dedup). After the last item it wraps to `queue[0]` (an already-done episode)
   with no end-of-queue signal.

4. **[MED] `commitSegment` has no overlap/duplicate guard.** `annotation.js:296`.
   Overlapping or identical segments are committed and persisted (the backend
   `AnnotationLabel`/route validate only per-label `start<end` and
   `end<=frame_count`, never cross-label overlap). `curSeg` first-match hides the
   duplicate in the timeline, so the corruption is invisible in the viewer.

5. **[MED] `selectEpisode` doesn't reset the status/assignee/dataset inputs.**
   `annotation.js:131`. It clears `segments`/`markIn`/`#annotation-episode` only;
   `#annotation-status`, `#annotation-assignee`, `#annotation-dataset` are static
   inputs the save reads live (`embodied-platform.js:976,991-992`). After an
   auto-advance, the next episode's save inherits the previous episode's
   status/assignee/dataset. (Conditional: segments are cleared on advance, so it
   bites once the user authors+saves on the advanced episode.)

6. **[MED] Offline `requireNewEpisodeIdentity` is still GLOBAL while the backend
   `create_episode` was made dataset-scoped.** `embodied-platform.js:876/954` vs
   `routes.py:411`. Offline/demo mode rejects creating the same `episode_id` in a
   second dataset, which the live backend now accepts — offline is stricter than
   online (the fix's mirror was updated for `requireEpisodeInDataset` but not for
   `requireNewEpisodeIdentity`).

7. **[MED-LOW, latent] `enqueue_learning_item` resolves `episode_id` globally.**
   `routes.py:780`. First-match by `episode_id` + dedup on `episode_id` alone.
   The episode-identity fix made `episode_id` cross-dataset non-unique, so this
   binds to whichever dataset's episode was stored first and falsely rejects a
   distinct same-named episode as a duplicate. Latent today (no consumer joins a
   learning item back to a specific episode) — but a real ambiguity the fix
   introduced. `LearningQueueItemCreate` should carry `dataset_id`.

8. **[LOW] Sticky offline-work warning banner.** `embodied-platform.js:323`.
   After any offline use, `updateModeBanner` shows "未同步的离线演示数据" on every
   live render until the demo state is reset or the 7-day TTL expires.
   (Refinement: it *appends* to `#mode-banner`, it does **not** override the
   `#api-status` connected/read-only pill — lower impact than first flagged.)

9. **[LOW] `create_episode` dedup misses non-canonical `dataset_id`.**
   `routes.py:417`. The in-dataset duplicate check matches only canonical
   `dataset['id']`; an episode persisted with a dataset *name* (legacy/migrated
   state) escapes it → a duplicate `episode_id` within one logical dataset.

10. **[LOW] Unbounded finite fps.** `ingest.py:265`. The new guard rejects
    NaN/Inf, but a huge *finite* float (`1e308`) passes `math.isfinite`; `int()`
    yields an enormous int with no ceiling → corrupt frame-rate persisted.

11. **[LOW] Error-message regression.** `routes.py:251`. A genuinely-nonexistent
    `episode_id` now reports "is not part of dataset X" instead of "not found",
    masking the real cause when debugging annotation-task creation.

## Altitude / cleanup

12. **[ALTITUDE] Dataset-scoped episode resolution is hand-coded in 3 places** —
    `_require_episode_in_dataset`, `_materialize_episodes`, `create_episode` —
    plus a JS mirror (`requireEpisodeInDataset`), already inconsistent on the
    fields they match. The invariant lives in functions, not the model. Deeper
    fix: one `_episode_in_dataset(state, dataset, episode_id)` helper (or key
    episodes by composite `(dataset_id, episode_id)`). This is the root behind
    #6/#7.

13. **[CLEANUP] `recompute + renderTimeline + renderSegList (+ renderActiveSkill)`
    is copy-pasted** across `selectEpisode`/`commitSegment`/`deleteLastSegment`
    with variation; `deleteLastSegment` omits `renderActiveSkill()`. Extract one
    `refreshSegments()` so a future mutator can't forget a call.

14. **[EFFICIENCY] `renderTimeline` rebuilds the static `#ticks` ruler +
    `#lane-event` markers and reattaches every listener on each
    commit/delete/select** — now per-keystroke on the rapid-labeling hot path.
    Build the static lanes once at init; on a segment change touch only
    `#lane-seg`.

15. **[CLEANUP] Two source-of-truth duplications in the authoring path.**
    Committed segments denormalize `name`/`color` from `skill_id` (renaming a
    skill leaves stale labels) — have renderers resolve via `skillById(s.skill_id)`;
    and the `1`–`4` keys are 4 hardcoded branches duplicating `SKILLS[0..3]` —
    collapse to `SKILLS[+e.key-1]`.

## Notes
- REFUTED (not a finding): the `===` vs `str()` coercion mismatch between the
  offline guard and backend `_matches` — `strict=True` Pydantic rejects non-string
  ids at the boundary and the two checks are mutually exclusive per request.
- The new backend tests genuinely fail-before/pass-after (NaN-fps, NUL-byte);
  `sw.js`/`index.html` version parity is correct; no JKL/redo code in this diff.
