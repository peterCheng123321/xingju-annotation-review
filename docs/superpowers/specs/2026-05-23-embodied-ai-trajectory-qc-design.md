# Embodied AI Trajectory Quality-Control Prototype — Design

**Date:** 2026-05-23
**Status:** Brainstorm-approved; awaiting spec review
**Owner:** Solo (exploratory)
**Budget:** ~3–4 weeks solo
**Stance:** Throwaway-friendly prototype. The deliverable is a defensible working demo + documented research, not a production platform.

---

## 1. Goal

Prove that the medical platform's quality-control machinery — Dawid-Skene aggregation, Beta-posterior annotator scoring with Jeffreys prior, gold-pool versioning, adjudication — can be ported to **embodied robotic AI trajectory annotation** in a way that produces a defensible competitive claim:

> The first open-source implementation of temporal-IoU-based annotator quality scoring for embodied AI annotations, layered on the de-facto dataset format (LeRobotDataset v3).

The 2026-05-23 landscape research found this problem **unsolved** in open literature: no standard trajectory-IAA metric, "ad-hoc per lab" gold conventions, no consensus failure taxonomy. The medical platform has the closest existing infrastructure. The prototype is the smallest piece of work that turns that fact into a thing we can show.

## 2. Success criteria (binary, verifiable)

1. The fork loads a real LeRobot v3 DROID episode and renders it correctly (multi-stream RGB + proprio + action + language overlays).
2. The annotation layer accepts sub-task time-segments from 2–3 simulated annotators stored as `meta/annotations/<annotator>/<schema>.jsonl`.
3. The QC scorer computes per-(annotator, skill) **temporal IoU** against gold segments and updates a Beta(α, β) posterior with Jeffreys prior — matching the medical platform's `annotator_score_view` semantics.
4. The viewer overlays gold vs. annotator segments and shows live Beta-posterior gauges that update on episode navigation.
5. `RESEARCH-NOTES.md` documents (a) what's solved (sub-task IAA), (b) what's sketched (language IAA), (c) what's explicitly NOT solved (continuous-trajectory IAA, action-level agreement) with citations.
6. Existing LeRobot tests pass on the working branch — additions only, not invasive edits.

## 3. Out of scope (explicit)

The following are deliberately excluded so the 3–4 week budget holds:

- Multi-user backend, Postgres/Redis, WebSockets
- Auth, RBAC, consent
- The 14-route CRM shell from the earlier (abandoned) design pass
- Production deployment, Docker, CI
- Grasp-pose / success-failure / action-token annotation UIs
- Active-learning sampler, sim integrations, synthetic generation
- Persistence beyond the working DROID sample
- Continuous-trajectory IAA (research-noted in §5(c), not implemented)

These are post-prototype concerns.

## 4. Architecture

### 4.1 Repo strategy

A fork of `huggingface/lerobot` (Apache 2.0), cloned to:

```
/Users/peter/Downloads/project/
├── projects/                    # this medical repo — untouched
└── lerobot-trajectory-qc/       # the fork (NEW, sibling dir)
```

- Working branch: `xingju/main`
- Periodic rebases from `huggingface/main`
- Apache `NOTICE` + upstream attribution preserved; `XINGJU.md` at fork root documents additions
- Push to a personal/org GitHub fork when convenient; not blocking

### 4.2 Three layers (all additive)

| Layer | Path in fork | Responsibility |
|---|---|---|
| **L1: Annotation primitives** | `lerobot/annotations/` (new) | Schema + JSONL writer/reader for sub-task time-segments. Storage at `meta/annotations/<annotator>/<schema>.jsonl` per LeRobot dataset, schema-versioned. |
| **L2: Trajectory QC scorer** | `lerobot/quality/` (new) | Pure-Python module: temporal IoU, language similarity, Beta posterior. NumPy + SciPy only. |
| **L3: Episode Viewer + QC overlay** | `lerobot/quality/viewer.py` (Gradio) — fallback path; primary path extends `lerobot/scripts/visualize_dataset.py` if clean hooks exist | Multi-stream playback + annotation overlay + live Beta gauges. |

**Untouched:** LeRobot's core data path (Parquet+MP4 reader), format definitions, training utilities, existing tests.

### 4.3 Storage contract (sub-task annotations)

JSONL at `meta/annotations/<annotator_id>/subtask_segments.v1.jsonl`. One line per segment:

```json
{
  "annotator_id": "uuid",
  "episode_index": 0,
  "start_frame": 12,
  "end_frame": 87,
  "skill_id": "pick",
  "instruction_text": "pick up the red block",
  "ts_client": "2026-05-23T10:00:00Z",
  "schema_version": 1
}
```

Gold segments live at `meta/annotations/_gold/subtask_segments.v1.jsonl` with the same shape; the leading underscore is the convention for the gold namespace.

## 5. The QC algorithm (the substantive part)

Ported from `backend/db/schema.sql` `annotator_score_view` + Dawid-Skene + Beta posterior, Jeffreys prior (α₀=β₀=0.5).

### 5.1 Sub-task boundary agreement — fully implemented

**Input per (annotator, episode):** list of `(start_frame, end_frame, skill_id)` segments.
**Input per episode:** the gold list of the same shape.

**Algorithm:**

1. Build cost matrix `C[i,j]` = `1 - temporal_iou(annot_i, gold_j)` for all pairs where `annot_i.skill_id == gold_j.skill_id`. Pairs with skill mismatch get cost = 1.0 (no credit).
2. Solve assignment via Hungarian (`scipy.optimize.linear_sum_assignment`).
3. For each matched pair, record `iou = 1 - C[i*, j*]`.
4. Unmatched gold = miss (counts as 0). Unmatched annotator = false-positive segment (counts as 0 toward success rate; tracked separately for reporting).
5. Project-default success threshold: `iou >= 0.7`.
6. Per-(annotator, skill): `Beta(α, β)` with `α = successes + 0.5`, `β = failures + 0.5`. Same Jeffreys prior as the medical scorer.

**Why temporal IoU and not DTW:** IoU is interpretable, easy to threshold, matches the medical platform's vocabulary (Dice/IoU), and doesn't require an alignment policy. DTW is documented as an alternative in `RESEARCH-NOTES.md` but not implemented.

### 5.2 Language re-annotation agreement — partially implemented

For matched segments with `instruction_text` on both sides, cosine similarity in **USE-512** embedding space (RLDS-standard; no new dependency for users already on Open X-Embodiment). Fallback if USE-512 unavailable: `sentence-transformers/all-MiniLM-L6-v2`.

Same Beta-posterior wrapper, threshold-gated success (default 0.75 cosine).

### 5.3 Continuous-trajectory / action agreement — research-noted, NOT implemented

`RESEARCH-NOTES.md` documents proposed approaches and their tradeoffs:
- DTW with action-space metric
- Latent-action-codebook distance (GR00T-style VQ-VAE)
- SE(3) distance at grasp moments
- Open question: proper Beta-gating threshold for a continuous distance

The prototype surfaces this problem with citations; it does not solve it.

## 6. Working slice (the demo)

- Load one DROID episode (CC-BY-4.0; multi-camera Franka; picked from the ~95% with multiple language annotations).
- Render LeRobot's existing multi-stream visualization: 3 RGB tracks + proprio timeline + action timeline + language overlay.
- Overlay sub-task segments from **2–3 synthesized annotators** — synthesis policy: boundary jitter `±N frames` (configurable), occasional skill mislabel (configurable rate). No real human annotation needed. Synthesis function is unit-tested.
- Diff visualization: gold (purple) vs. annotator (green/orange), per-segment temporal-IoU inline.
- Live Beta-posterior gauges per annotator, updating as the user navigates segments.
- Pure local state (JSONL files); no DB, no server, no auth.

## 7. Risks / open questions

- **Skill-mismatch handling in Hungarian matching.** Default: unmatched on both sides (no partial credit). May want a partial-credit mode later (e.g., for "pick" vs. "reach" being semantically related). Not in scope for prototype.
- **Synthesized annotator disagreements may be unrealistic.** Mitigation: vary jitter and mislabel rates; document the synthesis policy in `RESEARCH-NOTES.md`; flag this explicitly as a synthetic demo, not a real-annotator study.
- **LeRobot visualizer extension hooks may be unclean.** Fallback path: thin Gradio app at `lerobot/quality/viewer.py` that consumes the dataset directly via LeRobot's reader. Primary path: extend `visualize_dataset.py`. Decision deferred to L3 implementation.
- **USE-512 availability.** Verify a permissive checkpoint is loadable; fallback to `sentence-transformers/all-MiniLM-L6-v2` documented above.
- **Rebase friction with upstream LeRobot.** Mitigation: keep all additions in new directories. If we must edit existing files (visualizer integration), keep edits surgical, document each one in `XINGJU.md`.
- **Budget.** 3–4 weeks solo for a person new to the LeRobot codebase, Hungarian matching, Beta posteriors, and Gradio is tight. Mitigation: the working slice (§6) is the MVP; if time pressure, drop §5.2 language scoring and ship sub-task only with §5.2 stubbed in `RESEARCH-NOTES.md`.

## 8. Acceptance criteria (commands that pass)

1. `cd lerobot-trajectory-qc && pip install -e ".[dev]" && pytest` — green (their tests + ours).
2. `python -m lerobot.quality.viewer --dataset cadene/droid_100 --episode 0` — opens the viewer with overlays and Beta gauges.
3. Beta-posterior gauges visible and updating on episode navigation.
4. `RESEARCH-NOTES.md` exists, > 100 lines, includes the §5.3 open-question discussion with citations.
5. `git diff huggingface/main --stat` shows additions in `lerobot/annotations/`, `lerobot/quality/`, optionally minor edits to `lerobot/scripts/visualize_dataset.py`. No edits to core data-path modules.
6. `XINGJU.md` at fork root summarizes additions, where they live, and how to run the demo.

## 9. Deliverables

- The fork repo at `/Users/peter/Downloads/project/lerobot-trajectory-qc/`
- L1 annotation primitives module + tests
- L2 QC scorer module + tests
- L3 Episode Viewer with overlay + manual-verification screenshot
- `XINGJU.md` at fork root
- `RESEARCH-NOTES.md` at fork root (or `lerobot/quality/RESEARCH-NOTES.md`)
- A 1-page demo screen-recording or screenshot set, suitable for sharing

## 10. What this prototype does NOT prove

To keep marketing honest:

- It does not prove the algorithm works on **real** annotator data (we synthesize disagreements).
- It does not solve continuous-trajectory IAA (§5.3).
- It does not handle adversarial annotators, fraud signals, or onboarding gates (those are post-prototype platform work).
- It does not integrate with active learning, sim-to-real, or synthetic generation.
- It is not multi-user, multi-tenant, or production-ready.

A future "v1 platform" would consume this prototype's algorithm module and wrap it in the multi-user/multi-tenant/authn/persistence infrastructure that the medical platform already has shape for. That work is deferred.

---

*Implementation plan to be produced by `writing-plans` skill next, saved to `docs/superpowers/plans/2026-05-23-embodied-ai-trajectory-qc-plan.md`. Plan will decompose into independent tasks suitable for parallel agent dispatch with per-task code review (subagent-driven-development pattern).*
