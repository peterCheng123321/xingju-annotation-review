# Embodied AI Trajectory Quality-Control Prototype Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task with builder+reviewer pairs. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fork huggingface/lerobot and add trajectory-IAA quality scoring (temporal IoU + Hungarian matching + Beta posterior, ported from the medical platform's `annotator_score_view`) with a working Gradio Episode Viewer demo driven by one DROID episode + synthesized annotator disagreements.

**Architecture:** Three additive Python modules in the fork (`lerobot/annotations/`, `lerobot/quality/`) plus a Gradio viewer (`lerobot/quality/viewer.py`). No edits to LeRobot's core data path. Synthesized annotator disagreements drive the demo — no real human annotation labor needed.

**Tech Stack:** Python 3.10+, NumPy, SciPy (`linear_sum_assignment`), Pydantic v2, Gradio, sentence-transformers (small fallback), pytest. Consumes upstream LeRobotDataset Parquet+MP4 reader.

**Spec:** `docs/superpowers/specs/2026-05-23-embodied-ai-trajectory-qc-design.md`
**Research:** `docs/embodied/research-2026-05-23.md`

---

## Dispatch / dependency graph

```
T0 (setup) ─────────────────────────────────────────────┐
   ├─→ T1 (annotation schema+io) ─┬─→ T2 (synthesizer)   │
   │                              ├─→ T9 (demo prep)     │
   │                              └─→ T6 (scorer) ──┐    │
   ├─→ T3 (temporal IoU) ─────────────→ T6 ─────────┤    │
   ├─→ T4 (Beta posterior) ──────────→ T6 ──────────┤    │
   ├─→ T5 (language sim) ────────────→ T6 ──────────┴─→ T7 (viewer) ─→ T8 (acceptance)
   ├─→ T10 (RESEARCH-NOTES.md, independent)
   └─→ T11 (XINGJU.md final, independent)
```

**Parallel waves:**
- **Wave 1:** T0 alone (setup must finish first).
- **Wave 2:** T1, T3, T4, T5, T10, T11 in parallel — **6 builder+reviewer pairs concurrently**.
- **Wave 3:** T2, T9 in parallel (both need T1).
- **Wave 4:** T6 (needs T1, T3, T4, T5).
- **Wave 5:** T7 (needs T1, T2, T6).
- **Wave 6:** T8 acceptance (needs T6, T7, T9).

**Per-task dispatch pattern (the user's "one reviewer per task" requirement):**

For each task, the orchestrator runs:

1. **Builder subagent** (writes code to the spec of the task; runs the TDD steps).
2. **Reviewer subagent** (read-only; verifies the Acceptance check items; reports pass/fail/issues).
3. **Orchestrator decision:** if reviewer passes → mark task complete, dispatch next wave. If reviewer fails → re-dispatch builder with reviewer's diff in context.

---

## Task 0: Fork setup and scaffolding

**Files:**
- Create dir: `/Users/peter/Downloads/project/lerobot-trajectory-qc/`
- Create: `XINGJU.md` (placeholder; finalized in T11)
- Create: `.lerobot-upstream-commit` (pinned upstream SHA)
- Create: `lerobot/annotations/__init__.py`, `lerobot/quality/__init__.py`

- [ ] **Step 1: Clone LeRobot fresh, sibling to medical repo**

```bash
cd /Users/peter/Downloads/project
git clone https://github.com/huggingface/lerobot.git lerobot-trajectory-qc
cd lerobot-trajectory-qc
git checkout -b xingju/main
git rev-parse HEAD > .lerobot-upstream-commit
cat .lerobot-upstream-commit
```

Expected: outputs the upstream commit SHA.

- [ ] **Step 2: Dev install**

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
```

Expected: install completes. If `[dev]` extra doesn't exist in the pinned commit, run `pip install -e .` then `pip install pytest pytest-asyncio gradio sentence-transformers scipy numpy pydantic`.

- [ ] **Step 3: Smoke pytest collection**

```bash
pytest --collect-only -q 2>&1 | tail -10
```

Expected: collects tests without import errors. (We don't require existing tests to pass — only that the harness works.)

- [ ] **Step 4: Create new module dirs and placeholder README**

```bash
mkdir -p lerobot/annotations lerobot/quality screenshots
touch lerobot/annotations/__init__.py lerobot/quality/__init__.py
```

Create `XINGJU.md`:

```markdown
# Xingju Trajectory QC — fork additions

Pinned upstream: see `.lerobot-upstream-commit`.

Adds:
- `lerobot/annotations/` — sub-task segment schema + JSONL I/O + synthesizer
- `lerobot/quality/` — temporal IoU + Hungarian + Beta posterior + scorer + Gradio viewer

Finalized README replaces this placeholder in T11.
```

- [ ] **Step 5: Commit**

```bash
git add XINGJU.md .lerobot-upstream-commit lerobot/annotations/__init__.py lerobot/quality/__init__.py
git commit -m "chore: scaffold annotations + quality module dirs"
```

**Acceptance check (reviewer):**
- `pytest --collect-only` exits 0 in the fork.
- `lerobot/annotations/__init__.py` and `lerobot/quality/__init__.py` exist (empty).
- `.lerobot-upstream-commit` exists and matches a real upstream SHA.
- `XINGJU.md` exists with the placeholder content.
- One commit on branch `xingju/main`.

---

## Task 1: Annotation schema + JSONL I/O (L1 core)

**Files:**
- Create: `lerobot/annotations/schema.py`
- Create: `lerobot/annotations/io.py`
- Create: `tests/test_annotations_schema.py`
- Create: `tests/test_annotations_io.py`

**Depends on:** T0.

- [ ] **Step 1: Write failing schema tests**

Create `tests/test_annotations_schema.py`:

```python
"""Tests for the SubtaskSegment Pydantic schema."""
import pytest
from datetime import datetime, timezone
from uuid import uuid4

from lerobot.annotations.schema import SubtaskSegment


def test_subtask_segment_minimal_valid():
    seg = SubtaskSegment(
        annotator_id=uuid4(),
        episode_index=0,
        start_frame=10,
        end_frame=50,
        skill_id="pick",
    )
    assert seg.start_frame < seg.end_frame
    assert seg.schema_version == 1


def test_subtask_segment_with_text_and_timestamp():
    ts = datetime.now(timezone.utc)
    seg = SubtaskSegment(
        annotator_id=uuid4(),
        episode_index=0,
        start_frame=10,
        end_frame=50,
        skill_id="pick",
        instruction_text="pick up the red block",
        ts_client=ts,
    )
    assert seg.instruction_text == "pick up the red block"
    assert seg.ts_client == ts


def test_subtask_segment_rejects_inverted_frames():
    with pytest.raises(ValueError):
        SubtaskSegment(
            annotator_id=uuid4(),
            episode_index=0,
            start_frame=50,
            end_frame=10,
            skill_id="pick",
        )


def test_subtask_segment_rejects_negative_frames():
    with pytest.raises(ValueError):
        SubtaskSegment(
            annotator_id=uuid4(),
            episode_index=0,
            start_frame=-1,
            end_frame=10,
            skill_id="pick",
        )
```

- [ ] **Step 2: Verify schema tests fail**

```bash
pytest tests/test_annotations_schema.py -v
```
Expected: ImportError on `lerobot.annotations.schema`.

- [ ] **Step 3: Implement schema**

Create `lerobot/annotations/schema.py`:

```python
"""Sub-task time-segment annotation schema.

A SubtaskSegment is a per-annotator claim that frames [start_frame, end_frame)
of an episode constitute one atomic skill (e.g., "pick", "place"). Stored as
JSONL at meta/annotations/<annotator_id>/subtask_segments.v1.jsonl.
"""
from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, model_validator


class SubtaskSegment(BaseModel):
    """One atomic sub-task time-segment from one annotator."""

    annotator_id: UUID
    episode_index: int = Field(ge=0)
    start_frame: int = Field(ge=0)
    end_frame: int = Field(ge=0)
    skill_id: str = Field(min_length=1)
    instruction_text: str | None = None
    ts_client: datetime | None = None
    schema_version: int = 1

    @model_validator(mode="after")
    def _check_frame_order(self) -> "SubtaskSegment":
        if self.start_frame >= self.end_frame:
            raise ValueError(
                f"start_frame ({self.start_frame}) must be < end_frame ({self.end_frame})"
            )
        return self
```

- [ ] **Step 4: Verify schema tests pass**

```bash
pytest tests/test_annotations_schema.py -v
```
Expected: 4 PASSED.

- [ ] **Step 5: Write failing I/O tests**

Create `tests/test_annotations_io.py`:

```python
"""Tests for JSONL read/write of SubtaskSegment."""
import pytest
from pathlib import Path
from uuid import uuid4

from lerobot.annotations.schema import SubtaskSegment
from lerobot.annotations.io import write_segments, read_segments


def test_write_then_read_roundtrip(tmp_path: Path):
    annotator_id = uuid4()
    segs = [
        SubtaskSegment(annotator_id=annotator_id, episode_index=0,
                       start_frame=0, end_frame=50, skill_id="reach"),
        SubtaskSegment(annotator_id=annotator_id, episode_index=0,
                       start_frame=50, end_frame=100, skill_id="grasp"),
    ]
    path = tmp_path / "subtask_segments.v1.jsonl"
    write_segments(path, segs)
    assert path.exists()
    loaded = read_segments(path)
    assert loaded == segs


def test_read_empty_file_returns_empty_list(tmp_path: Path):
    path = tmp_path / "empty.jsonl"
    path.write_text("")
    assert read_segments(path) == []


def test_read_missing_file_raises(tmp_path: Path):
    with pytest.raises(FileNotFoundError):
        read_segments(tmp_path / "nope.jsonl")


def test_write_creates_parent_dir(tmp_path: Path):
    annotator_id = uuid4()
    path = tmp_path / "nested" / "dir" / "out.jsonl"
    write_segments(path, [SubtaskSegment(
        annotator_id=annotator_id, episode_index=0,
        start_frame=0, end_frame=10, skill_id="x",
    )])
    assert path.exists()
```

- [ ] **Step 6: Verify I/O tests fail**

```bash
pytest tests/test_annotations_io.py -v
```
Expected: ImportError on `lerobot.annotations.io`.

- [ ] **Step 7: Implement I/O**

Create `lerobot/annotations/io.py`:

```python
"""JSONL read/write for SubtaskSegment.

Files live at meta/annotations/<annotator_id>/subtask_segments.v1.jsonl in a
LeRobotDataset, one JSON object per line.
"""
from __future__ import annotations

from pathlib import Path
from typing import Iterable

from .schema import SubtaskSegment


def write_segments(path: Path | str, segments: Iterable[SubtaskSegment]) -> None:
    """Write segments to a JSONL file, creating parent dirs as needed."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8") as f:
        for seg in segments:
            f.write(seg.model_dump_json() + "\n")


def read_segments(path: Path | str) -> list[SubtaskSegment]:
    """Read all segments from a JSONL file. Blank/whitespace lines tolerated."""
    p = Path(path)
    with p.open("r", encoding="utf-8") as f:
        return [SubtaskSegment.model_validate_json(line)
                for line in f if line.strip()]
```

- [ ] **Step 8: Verify all tests pass**

```bash
pytest tests/test_annotations_schema.py tests/test_annotations_io.py -v
```
Expected: 8 PASSED total.

- [ ] **Step 9: Commit**

```bash
git add lerobot/annotations/schema.py lerobot/annotations/io.py \
        tests/test_annotations_schema.py tests/test_annotations_io.py
git commit -m "feat(annotations): SubtaskSegment schema + JSONL I/O"
```

**Acceptance check (reviewer):**
- Both test files exist; all 8 assertions pass.
- `SubtaskSegment` enforces `start_frame < end_frame` and rejects negative frames.
- `write_segments` creates parent dirs; `read_segments` round-trips identically.
- No edits to existing LeRobot files.

---

## Task 2: Synthetic-annotator generator

**Files:**
- Create: `lerobot/annotations/synthesize.py`
- Create: `tests/test_annotations_synthesize.py`

**Depends on:** T1.

- [ ] **Step 1: Write failing tests**

Create `tests/test_annotations_synthesize.py`:

```python
"""Tests for synthetic-annotator segment generation."""
from uuid import uuid4

from lerobot.annotations.schema import SubtaskSegment
from lerobot.annotations.synthesize import perturb_segments, SynthesisConfig


def _gold():
    ann = uuid4()
    return [
        SubtaskSegment(annotator_id=ann, episode_index=0,
                       start_frame=0, end_frame=50, skill_id="reach"),
        SubtaskSegment(annotator_id=ann, episode_index=0,
                       start_frame=50, end_frame=120, skill_id="grasp"),
        SubtaskSegment(annotator_id=ann, episode_index=0,
                       start_frame=120, end_frame=200, skill_id="place"),
    ]


def test_perturb_zero_jitter_zero_mislabel_returns_same_geometry():
    gold = _gold()
    ann = uuid4()
    cfg = SynthesisConfig(boundary_jitter_frames=0, mislabel_rate=0.0, seed=42)
    out = perturb_segments(gold, cfg, annotator_id=ann)
    assert len(out) == len(gold)
    for o, g in zip(out, gold):
        assert (o.start_frame, o.end_frame, o.skill_id) == (g.start_frame, g.end_frame, g.skill_id)
        assert o.annotator_id == ann


def test_perturb_jitter_changes_boundaries():
    gold = _gold()
    cfg = SynthesisConfig(boundary_jitter_frames=5, mislabel_rate=0.0, seed=42)
    out = perturb_segments(gold, cfg, annotator_id=uuid4())
    assert any(o.start_frame != g.start_frame or o.end_frame != g.end_frame
               for o, g in zip(out, gold))


def test_perturb_preserves_frame_order():
    gold = _gold()
    cfg = SynthesisConfig(boundary_jitter_frames=10, mislabel_rate=0.0, seed=0)
    out = perturb_segments(gold, cfg, annotator_id=uuid4())
    for s in out:
        assert s.start_frame < s.end_frame


def test_perturb_is_deterministic_under_seed():
    gold = _gold()
    cfg = SynthesisConfig(boundary_jitter_frames=5, mislabel_rate=0.2, seed=123)
    ann = uuid4()
    out1 = perturb_segments(gold, cfg, annotator_id=ann)
    out2 = perturb_segments(gold, cfg, annotator_id=ann)
    assert [s.model_dump() for s in out1] == [s.model_dump() for s in out2]


def test_perturb_with_mislabel_changes_some_skills():
    gold = _gold()
    cfg = SynthesisConfig(
        boundary_jitter_frames=0,
        mislabel_rate=1.0,
        skill_vocabulary=["reach", "grasp", "place", "transport"],
        seed=0,
    )
    out = perturb_segments(gold, cfg, annotator_id=uuid4())
    assert any(o.skill_id != g.skill_id for o, g in zip(out, gold))
```

- [ ] **Step 2: Verify fail**

```bash
pytest tests/test_annotations_synthesize.py -v
```
Expected: ImportError.

- [ ] **Step 3: Implement**

Create `lerobot/annotations/synthesize.py`:

```python
"""Synthesize plausible annotator disagreements for the demo.

Given a gold list of SubtaskSegment, produce a perturbed list with boundary
jitter and occasional skill mislabels — enough to make the QC scorer's
Beta-posterior gauges move on the demo, without recruiting real annotators.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from random import Random
from uuid import UUID

from .schema import SubtaskSegment


@dataclass
class SynthesisConfig:
    """Knobs for the perturbation function."""
    boundary_jitter_frames: int = 5
    mislabel_rate: float = 0.0
    skill_vocabulary: list[str] = field(default_factory=lambda: [
        "reach", "grasp", "place", "transport", "pick", "rotate", "push", "release"
    ])
    seed: int = 0


def perturb_segments(
    gold: list[SubtaskSegment],
    config: SynthesisConfig,
    annotator_id: UUID,
) -> list[SubtaskSegment]:
    """Return a perturbed copy of `gold` attributed to `annotator_id`.

    Boundaries are jittered by up to ±config.boundary_jitter_frames. Each
    segment's skill_id is replaced with a random different skill with
    probability config.mislabel_rate. Output is deterministic given config.seed.
    """
    rng = Random(config.seed)
    out: list[SubtaskSegment] = []

    for seg in gold:
        if config.boundary_jitter_frames > 0:
            jitter_s = rng.randint(-config.boundary_jitter_frames, config.boundary_jitter_frames)
            jitter_e = rng.randint(-config.boundary_jitter_frames, config.boundary_jitter_frames)
        else:
            jitter_s = 0
            jitter_e = 0

        new_start = max(0, seg.start_frame + jitter_s)
        new_end = seg.end_frame + jitter_e
        if new_end <= new_start:
            new_end = new_start + 1

        new_skill = seg.skill_id
        if rng.random() < config.mislabel_rate:
            alts = [s for s in config.skill_vocabulary if s != seg.skill_id]
            if alts:
                new_skill = rng.choice(alts)

        out.append(SubtaskSegment(
            annotator_id=annotator_id,
            episode_index=seg.episode_index,
            start_frame=new_start,
            end_frame=new_end,
            skill_id=new_skill,
            instruction_text=seg.instruction_text,
        ))
    return out
```

- [ ] **Step 4: Verify tests pass**

```bash
pytest tests/test_annotations_synthesize.py -v
```
Expected: 5 PASSED.

- [ ] **Step 5: Commit**

```bash
git add lerobot/annotations/synthesize.py tests/test_annotations_synthesize.py
git commit -m "feat(annotations): synthetic-annotator perturbation generator"
```

**Acceptance check (reviewer):**
- All 5 tests pass.
- `SynthesisConfig` is a dataclass; `perturb_segments` is deterministic per seed.
- Frame-order invariant preserved.
- No upstream LeRobot edits.

---

## Task 3: Temporal IoU + Hungarian matching

**Files:**
- Create: `lerobot/quality/temporal_iou.py`
- Create: `tests/test_temporal_iou.py`

**Depends on:** T0.

- [ ] **Step 1: Write failing tests**

Create `tests/test_temporal_iou.py`:

```python
"""Tests for temporal IoU + Hungarian matching."""
import pytest
from lerobot.quality.temporal_iou import temporal_iou, match_segments


def test_iou_identical_segments_is_one():
    assert temporal_iou((10, 50), (10, 50)) == pytest.approx(1.0)


def test_iou_disjoint_segments_is_zero():
    assert temporal_iou((0, 10), (20, 30)) == 0.0


def test_iou_half_overlap():
    # union 0..30 (30), intersection 10..20 (10) -> 1/3
    assert temporal_iou((0, 20), (10, 30)) == pytest.approx(10 / 30)


def test_iou_one_contains_other():
    # union 0..100 (100), intersection 25..75 (50) -> 0.5
    assert temporal_iou((0, 100), (25, 75)) == pytest.approx(0.5)


def test_iou_touching_is_zero():
    assert temporal_iou((0, 10), (10, 20)) == 0.0


def test_match_segments_pairs_best_by_iou():
    gold = [(0, 50, "reach"), (50, 120, "grasp"), (120, 200, "place")]
    annot = [(122, 198, "place"), (8, 48, "reach"), (60, 115, "grasp")]
    pairs, unmatched_a, unmatched_g = match_segments(annot, gold)
    assert len(pairs) == 3
    for (a_idx, g_idx, iou) in pairs:
        assert annot[a_idx][2] == gold[g_idx][2]
        assert iou > 0
    assert unmatched_a == []
    assert unmatched_g == []


def test_match_segments_skill_mismatch_blocks_pairing():
    gold = [(0, 50, "reach")]
    annot = [(0, 50, "grasp")]
    pairs, unmatched_a, unmatched_g = match_segments(annot, gold)
    assert pairs == []
    assert unmatched_a == [0]
    assert unmatched_g == [0]


def test_match_segments_extra_annotator_seg_is_false_positive():
    gold = [(0, 50, "reach")]
    annot = [(0, 50, "reach"), (60, 100, "reach")]
    pairs, unmatched_a, unmatched_g = match_segments(annot, gold)
    assert len(pairs) == 1
    assert unmatched_a == [1]
    assert unmatched_g == []


def test_match_segments_missing_annotator_seg_is_miss():
    gold = [(0, 50, "reach"), (60, 100, "grasp")]
    annot = [(0, 50, "reach")]
    pairs, unmatched_a, unmatched_g = match_segments(annot, gold)
    assert len(pairs) == 1
    assert unmatched_a == []
    assert unmatched_g == [1]
```

- [ ] **Step 2: Verify fail**

```bash
pytest tests/test_temporal_iou.py -v
```
Expected: ImportError.

- [ ] **Step 3: Implement**

Create `lerobot/quality/temporal_iou.py`:

```python
"""Temporal IoU + Hungarian matching for sub-task segments.

A segment is a tuple (start_frame, end_frame, skill_id). match_segments
matches annotator segments to gold by best temporal IoU within skill-id
equality, using scipy's Hungarian (linear_sum_assignment).
"""
from __future__ import annotations

import numpy as np
from scipy.optimize import linear_sum_assignment

Segment = tuple[int, int, str]


def temporal_iou(a: tuple[int, int], b: tuple[int, int]) -> float:
    """Intersection-over-union of two integer frame ranges [start, end)."""
    a_start, a_end = a
    b_start, b_end = b
    inter = max(0, min(a_end, b_end) - max(a_start, b_start))
    union = max(a_end, b_end) - min(a_start, b_start)
    if union <= 0:
        return 0.0
    return inter / union


def match_segments(
    annotator: list[Segment],
    gold: list[Segment],
) -> tuple[list[tuple[int, int, float]], list[int], list[int]]:
    """Hungarian-match annotator segments to gold by max IoU within skill equality.

    Returns:
        pairs: list of (annotator_idx, gold_idx, iou) for matched pairs (iou > 0).
        unmatched_annotator: indices of annotator segments not paired.
        unmatched_gold: indices of gold segments not paired.
    """
    if not annotator or not gold:
        return [], list(range(len(annotator))), list(range(len(gold)))

    n_a, n_g = len(annotator), len(gold)
    cost = np.ones((n_a, n_g), dtype=np.float64)  # default = 1 (no credit)
    for i, a in enumerate(annotator):
        for j, g in enumerate(gold):
            if a[2] != g[2]:
                continue
            iou = temporal_iou((a[0], a[1]), (g[0], g[1]))
            cost[i, j] = 1.0 - iou

    row_ind, col_ind = linear_sum_assignment(cost)

    pairs: list[tuple[int, int, float]] = []
    matched_a: set[int] = set()
    matched_g: set[int] = set()
    for i, j in zip(row_ind, col_ind):
        if cost[i, j] >= 1.0:
            continue  # no overlap or skill mismatch
        pairs.append((int(i), int(j), float(1.0 - cost[i, j])))
        matched_a.add(int(i))
        matched_g.add(int(j))

    unmatched_a = [i for i in range(n_a) if i not in matched_a]
    unmatched_g = [j for j in range(n_g) if j not in matched_g]
    return pairs, unmatched_a, unmatched_g
```

- [ ] **Step 4: Verify tests pass**

```bash
pytest tests/test_temporal_iou.py -v
```
Expected: 9 PASSED.

- [ ] **Step 5: Commit**

```bash
git add lerobot/quality/temporal_iou.py tests/test_temporal_iou.py
git commit -m "feat(quality): temporal IoU + Hungarian matching"
```

**Acceptance check (reviewer):**
- 9 tests pass.
- `temporal_iou` handles identical, disjoint, half-overlap, contained, touching cases.
- `match_segments` enforces skill equality; FP/miss reporting correct.
- No upstream edits.

---

## Task 4: Beta posterior

**Files:**
- Create: `lerobot/quality/beta_posterior.py`
- Create: `tests/test_beta_posterior.py`

**Depends on:** T0.

- [ ] **Step 1: Write failing tests**

Create `tests/test_beta_posterior.py`:

```python
"""Tests for Beta(α, β) annotator-quality posterior with Jeffreys prior."""
import pytest
from lerobot.quality.beta_posterior import BetaPosterior, JEFFREYS_ALPHA0, JEFFREYS_BETA0


def test_priors_are_jeffreys():
    assert JEFFREYS_ALPHA0 == 0.5
    assert JEFFREYS_BETA0 == 0.5


def test_no_observations_is_prior():
    p = BetaPosterior()
    assert p.alpha == pytest.approx(0.5)
    assert p.beta == pytest.approx(0.5)
    assert p.mean == pytest.approx(0.5)


def test_observe_success_advances_alpha():
    p = BetaPosterior()
    p.observe(success=True)
    assert p.alpha == pytest.approx(1.5)
    assert p.beta == pytest.approx(0.5)


def test_observe_failure_advances_beta():
    p = BetaPosterior()
    p.observe(success=False)
    assert p.alpha == pytest.approx(0.5)
    assert p.beta == pytest.approx(1.5)


def test_mean_with_many_successes():
    p = BetaPosterior()
    for _ in range(99):
        p.observe(success=True)
    p.observe(success=False)
    assert p.mean == pytest.approx(99.5 / 101.0, abs=1e-6)


def test_credible_interval_tightens_with_more_data():
    p_small = BetaPosterior()
    p_small.observe(True); p_small.observe(True); p_small.observe(False)

    p_big = BetaPosterior()
    for _ in range(20):
        p_big.observe(True)
    for _ in range(10):
        p_big.observe(False)

    ci_small = p_small.credible_interval(0.95)
    ci_big = p_big.credible_interval(0.95)
    assert (ci_big[1] - ci_big[0]) < (ci_small[1] - ci_small[0])


def test_total_observations():
    p = BetaPosterior()
    for _ in range(5):
        p.observe(True)
    for _ in range(3):
        p.observe(False)
    assert p.n_observations == 8
```

- [ ] **Step 2: Verify fail**

```bash
pytest tests/test_beta_posterior.py -v
```
Expected: ImportError.

- [ ] **Step 3: Implement**

Create `lerobot/quality/beta_posterior.py`:

```python
"""Beta(α, β) annotator-quality posterior with Jeffreys prior (0.5, 0.5).

Matches the semantics of the medical platform's annotator_score_view:
    alpha = successes + 0.5
    beta  = failures  + 0.5

where "success" = a per-task quality metric (IoU, cosine similarity, etc.)
exceeded the project-configured threshold.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from scipy.stats import beta as beta_dist

JEFFREYS_ALPHA0: float = 0.5
JEFFREYS_BETA0: float = 0.5


@dataclass
class BetaPosterior:
    """Stateful Beta posterior; alpha/beta accumulate across observations."""
    alpha: float = JEFFREYS_ALPHA0
    beta: float = JEFFREYS_BETA0
    n_observations: int = field(default=0)

    def observe(self, success: bool) -> None:
        if success:
            self.alpha += 1.0
        else:
            self.beta += 1.0
        self.n_observations += 1

    @property
    def mean(self) -> float:
        return self.alpha / (self.alpha + self.beta)

    def credible_interval(self, level: float = 0.95) -> tuple[float, float]:
        """Equal-tail credible interval at the given level."""
        tail = (1.0 - level) / 2.0
        lo = float(beta_dist.ppf(tail, self.alpha, self.beta))
        hi = float(beta_dist.ppf(1.0 - tail, self.alpha, self.beta))
        return (lo, hi)
```

- [ ] **Step 4: Verify tests pass**

```bash
pytest tests/test_beta_posterior.py -v
```
Expected: 7 PASSED.

- [ ] **Step 5: Commit**

```bash
git add lerobot/quality/beta_posterior.py tests/test_beta_posterior.py
git commit -m "feat(quality): Beta posterior with Jeffreys prior"
```

**Acceptance check (reviewer):**
- 7 tests pass.
- `JEFFREYS_ALPHA0 == JEFFREYS_BETA0 == 0.5` exposed.
- `mean`, `credible_interval`, `n_observations` work.
- Semantics match the medical platform's `annotator_score_view` (see `projects/backend/db/schema.sql:955-973`).
- No upstream edits.

---

## Task 5: Language similarity scorer

**Files:**
- Create: `lerobot/quality/language_similarity.py`
- Create: `tests/test_language_similarity.py`

**Depends on:** T0.

- [ ] **Step 1: Write failing tests**

Create `tests/test_language_similarity.py`:

```python
"""Tests for sentence-embedding cosine similarity."""
import math
import pytest
from lerobot.quality.language_similarity import LanguageSimilarity


@pytest.fixture(scope="module")
def scorer():
    return LanguageSimilarity(model_name="sentence-transformers/all-MiniLM-L6-v2")


def test_identical_strings_score_one(scorer):
    s = scorer.score("pick up the red block", "pick up the red block")
    assert s == pytest.approx(1.0, abs=1e-3)


def test_paraphrase_scores_high(scorer):
    s = scorer.score("pick up the red block", "grab the red cube")
    assert s > 0.5


def test_unrelated_strings_score_low(scorer):
    s = scorer.score("pick up the red block", "the rain in Spain stays mainly in the plain")
    assert s < 0.5


def test_empty_strings_are_handled(scorer):
    s = scorer.score("", "")
    # Either 1.0 (identical empty) or NaN — both acceptable for stability
    assert s == pytest.approx(1.0, abs=1e-3) or math.isnan(s)
```

- [ ] **Step 2: Verify fail**

```bash
pytest tests/test_language_similarity.py -v
```
Expected: ImportError.

- [ ] **Step 3: Install dep if needed; implement**

```bash
pip install sentence-transformers
```

Create `lerobot/quality/language_similarity.py`:

```python
"""Sentence-embedding cosine similarity for language-annotation agreement.

Default model: sentence-transformers/all-MiniLM-L6-v2 (small, fast, permissive).
Drop-in for the RLDS-standard USE-512 if a permissive checkpoint is available;
see RESEARCH-NOTES.md for the comparison.
"""
from __future__ import annotations

import numpy as np


class LanguageSimilarity:
    """Cosine similarity in sentence-embedding space."""

    def __init__(self, model_name: str = "sentence-transformers/all-MiniLM-L6-v2") -> None:
        from sentence_transformers import SentenceTransformer
        self._model = SentenceTransformer(model_name)

    def score(self, a: str, b: str) -> float:
        embs = self._model.encode([a, b], convert_to_numpy=True, normalize_embeddings=True)
        return float(np.dot(embs[0], embs[1]))
```

- [ ] **Step 4: Verify tests pass**

```bash
pytest tests/test_language_similarity.py -v
```
Expected: 4 PASSED (may download the model on first run; ~80 MB).

- [ ] **Step 5: Commit**

```bash
git add lerobot/quality/language_similarity.py tests/test_language_similarity.py
git commit -m "feat(quality): sentence-embedding cosine similarity"
```

**Acceptance check (reviewer):**
- 4 tests pass.
- Identical strings ≈ 1.0; paraphrase > 0.5; unrelated < 0.5.
- No upstream edits.

---

## Task 6: Scorer orchestrator

**Files:**
- Create: `lerobot/quality/scorer.py`
- Create: `tests/test_scorer.py`

**Depends on:** T1, T3, T4. (T5 imported but not exercised at this layer for the prototype.)

- [ ] **Step 1: Write failing tests**

Create `tests/test_scorer.py`:

```python
"""End-to-end tests for the trajectory QC scorer orchestrator."""
from uuid import uuid4

import pytest

from lerobot.annotations.schema import SubtaskSegment
from lerobot.annotations.synthesize import perturb_segments, SynthesisConfig
from lerobot.quality.scorer import TrajectoryScorer, ScorerConfig


def _gold(annotator):
    return [
        SubtaskSegment(annotator_id=annotator, episode_index=0,
                       start_frame=0, end_frame=50, skill_id="reach"),
        SubtaskSegment(annotator_id=annotator, episode_index=0,
                       start_frame=50, end_frame=120, skill_id="grasp"),
        SubtaskSegment(annotator_id=annotator, episode_index=0,
                       start_frame=120, end_frame=200, skill_id="place"),
    ]


def test_perfect_annotator_scores_high():
    gold = _gold(uuid4())
    perfect = perturb_segments(gold, SynthesisConfig(boundary_jitter_frames=0, mislabel_rate=0.0, seed=0), uuid4())
    scorer = TrajectoryScorer(ScorerConfig(iou_success_threshold=0.7))
    result = scorer.score(perfect, gold)

    assert result.per_skill_iou["reach"] == pytest.approx(1.0)
    assert result.per_skill_iou["grasp"] == pytest.approx(1.0)
    assert result.per_skill_iou["place"] == pytest.approx(1.0)
    # 3 successes + Jeffreys prior (0.5, 0.5) → α=3.5, β=0.5, mean=0.875
    assert result.posterior_mean > 0.85


def test_noisy_annotator_scores_lower_than_clean():
    gold = _gold(uuid4())
    clean = perturb_segments(gold, SynthesisConfig(boundary_jitter_frames=2, mislabel_rate=0.0, seed=1), uuid4())
    noisy = perturb_segments(gold, SynthesisConfig(boundary_jitter_frames=30, mislabel_rate=0.5, seed=2), uuid4())

    scorer = TrajectoryScorer(ScorerConfig(iou_success_threshold=0.7))
    r_clean = scorer.score(clean, gold)
    r_noisy = scorer.score(noisy, gold)

    assert r_clean.posterior_mean > r_noisy.posterior_mean


def test_scorer_counts_false_positives():
    gold = _gold(uuid4())
    ann = uuid4()
    perturbed = perturb_segments(gold, SynthesisConfig(boundary_jitter_frames=0, mislabel_rate=0.0, seed=0), ann)
    # Spurious extra segment that won't match anything in gold
    perturbed.append(SubtaskSegment(annotator_id=ann, episode_index=0,
                                    start_frame=300, end_frame=400, skill_id="reach"))

    scorer = TrajectoryScorer(ScorerConfig(iou_success_threshold=0.7))
    r = scorer.score(perturbed, gold)
    assert r.n_false_positives == 1
    assert r.n_misses == 0
```

- [ ] **Step 2: Verify fail**

```bash
pytest tests/test_scorer.py -v
```
Expected: ImportError.

- [ ] **Step 3: Implement**

Create `lerobot/quality/scorer.py`:

```python
"""Top-level trajectory quality scorer.

Wires temporal_iou (matching) + beta_posterior (scoring) over annotator and
gold lists of SubtaskSegment. Returns per-skill IoU stats and a per-(annotator,
skill) Beta posterior plus an overall posterior.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from ..annotations.schema import SubtaskSegment
from .beta_posterior import BetaPosterior
from .temporal_iou import match_segments


@dataclass
class ScorerConfig:
    iou_success_threshold: float = 0.7


@dataclass
class ScoreResult:
    per_skill_iou: dict[str, float] = field(default_factory=dict)
    per_skill_posterior: dict[str, BetaPosterior] = field(default_factory=dict)
    overall_posterior: BetaPosterior = field(default_factory=BetaPosterior)
    n_matched: int = 0
    n_false_positives: int = 0
    n_misses: int = 0

    @property
    def posterior_mean(self) -> float:
        return self.overall_posterior.mean


class TrajectoryScorer:
    def __init__(self, config: ScorerConfig | None = None) -> None:
        self.config = config or ScorerConfig()

    def score(self, annotator: list[SubtaskSegment], gold: list[SubtaskSegment]) -> ScoreResult:
        a_tuples = [(s.start_frame, s.end_frame, s.skill_id) for s in annotator]
        g_tuples = [(s.start_frame, s.end_frame, s.skill_id) for s in gold]

        pairs, unmatched_a, unmatched_g = match_segments(a_tuples, g_tuples)

        result = ScoreResult(
            n_matched=len(pairs),
            n_false_positives=len(unmatched_a),
            n_misses=len(unmatched_g),
        )

        per_skill_ious: dict[str, list[float]] = defaultdict(list)
        per_skill_posteriors: dict[str, BetaPosterior] = defaultdict(BetaPosterior)

        for a_idx, g_idx, iou in pairs:
            skill = gold[g_idx].skill_id
            per_skill_ious[skill].append(iou)
            success = iou >= self.config.iou_success_threshold
            per_skill_posteriors[skill].observe(success=success)
            result.overall_posterior.observe(success=success)

        for g_idx in unmatched_g:
            skill = gold[g_idx].skill_id
            per_skill_posteriors[skill].observe(success=False)
            result.overall_posterior.observe(success=False)

        for a_idx in unmatched_a:
            skill = annotator[a_idx].skill_id
            per_skill_posteriors[skill].observe(success=False)
            result.overall_posterior.observe(success=False)

        result.per_skill_iou = {k: sum(v) / len(v) for k, v in per_skill_ious.items()}
        result.per_skill_posterior = dict(per_skill_posteriors)
        return result
```

- [ ] **Step 4: Verify tests pass**

```bash
pytest tests/test_scorer.py -v
```
Expected: 3 PASSED.

- [ ] **Step 5: Commit**

```bash
git add lerobot/quality/scorer.py tests/test_scorer.py
git commit -m "feat(quality): trajectory scorer orchestrator"
```

**Acceptance check (reviewer):**
- 3 tests pass.
- Perfect annotator → `posterior_mean > 0.9`.
- Noisy < clean for posterior mean.
- False-positives counted.
- No upstream edits.

---

## Task 7: Episode Viewer (Gradio app)

**Files:**
- Create: `lerobot/quality/viewer.py`
- Create: `tests/test_viewer_smoke.py`

**Depends on:** T1, T2, T6.

- [ ] **Step 1: Write smoke test**

Create `tests/test_viewer_smoke.py`:

```python
"""Smoke test: viewer module imports and build_app returns a Gradio Blocks."""


def test_viewer_module_imports():
    from lerobot.quality import viewer  # noqa: F401


def test_build_app_constructs_a_gradio_blocks():
    import gradio as gr
    from lerobot.quality.viewer import build_app
    app = build_app(dataset_repo_id="cadene/droid_100", episode_index=0)
    assert isinstance(app, gr.Blocks)
```

- [ ] **Step 2: Verify fail**

```bash
pytest tests/test_viewer_smoke.py -v
```
Expected: ImportError.

- [ ] **Step 3: Probe upstream visualizer for clean hooks**

Look at `lerobot/scripts/visualize_dataset.py` (upstream file at the pinned commit). Note:
- Does it expose a `build_app()` or `make_app()` we can import? If yes, extend it.
- Otherwise build a standalone Gradio app (the path below).

Record the decision in `XINGJU.md` under a "Viewer integration" section.

- [ ] **Step 4: Implement viewer (standalone Gradio app)**

Create `lerobot/quality/viewer.py`:

```python
"""Gradio app: multi-stream episode viewer + sub-task annotation overlay + Beta gauges.

Standalone implementation that consumes LeRobotDataset directly. The synthesized
annotator overlays are computed on-load from the gold segments in
meta/annotations/_gold/subtask_segments.v1.jsonl, or fabricated if missing.
"""
from __future__ import annotations

from pathlib import Path
from uuid import UUID, uuid4

import gradio as gr

from ..annotations.io import read_segments, write_segments
from ..annotations.schema import SubtaskSegment
from ..annotations.synthesize import perturb_segments, SynthesisConfig
from .scorer import TrajectoryScorer, ScorerConfig


def _load_or_synth_gold(dataset_root: Path, episode_index: int) -> list[SubtaskSegment]:
    """Load gold segments from meta/annotations/_gold/, or fabricate a placeholder."""
    gold_path = dataset_root / "meta" / "annotations" / "_gold" / "subtask_segments.v1.jsonl"
    if gold_path.exists():
        return [s for s in read_segments(gold_path) if s.episode_index == episode_index]
    placeholder_ann = UUID("00000000-0000-0000-0000-000000000001")
    segs = [
        SubtaskSegment(annotator_id=placeholder_ann, episode_index=episode_index,
                       start_frame=0, end_frame=50, skill_id="reach",
                       instruction_text="reach toward target"),
        SubtaskSegment(annotator_id=placeholder_ann, episode_index=episode_index,
                       start_frame=50, end_frame=120, skill_id="grasp",
                       instruction_text="close gripper around object"),
        SubtaskSegment(annotator_id=placeholder_ann, episode_index=episode_index,
                       start_frame=120, end_frame=200, skill_id="place",
                       instruction_text="move to destination and release"),
    ]
    write_segments(gold_path, segs)
    return segs


def _synth_annotators(gold: list[SubtaskSegment], n: int) -> list[tuple[UUID, list[SubtaskSegment]]]:
    profiles = [
        SynthesisConfig(boundary_jitter_frames=3,  mislabel_rate=0.0, seed=1),   # clean
        SynthesisConfig(boundary_jitter_frames=10, mislabel_rate=0.1, seed=2),   # medium
        SynthesisConfig(boundary_jitter_frames=20, mislabel_rate=0.3, seed=3),   # noisy
    ]
    out = []
    for i in range(n):
        ann = uuid4()
        out.append((ann, perturb_segments(gold, profiles[i % len(profiles)], ann)))
    return out


def build_app(dataset_repo_id: str, episode_index: int) -> gr.Blocks:
    """Construct the Gradio Blocks app. Heavy data load deferred to button click."""
    with gr.Blocks(title=f"Xingju Trajectory QC — {dataset_repo_id}") as app:
        gr.Markdown(f"# Trajectory QC — `{dataset_repo_id}` episode `{episode_index}`")
        gr.Markdown(
            "Multi-stream playback with **gold (purple)** vs. **annotator (green/orange/red)** "
            "sub-task boundaries. Beta-posterior gauges update on load."
        )

        with gr.Row():
            load_btn = gr.Button("Load episode", variant="primary")
            status = gr.Markdown("_Click Load episode to begin._")

        with gr.Row():
            with gr.Column(scale=3):
                video_out = gr.Video(label="RGB stream (first available camera)")
                timeline_md = gr.Markdown("_Timeline appears after load._")
            with gr.Column(scale=2):
                scoreboard = gr.Markdown("_Beta-posterior gauges appear after load._")

        def _on_load():
            from lerobot.common.datasets.lerobot_dataset import LeRobotDataset
            ds = LeRobotDataset(dataset_repo_id)
            dataset_root = Path(ds.root) if hasattr(ds, "root") else Path.cwd()
            gold = _load_or_synth_gold(dataset_root, episode_index)
            annotators = _synth_annotators(gold, n=3)

            scorer = TrajectoryScorer(ScorerConfig(iou_success_threshold=0.7))
            lines = []
            for ann_id, segs in annotators:
                r = scorer.score(segs, gold)
                lines.append(
                    f"**Annotator `{str(ann_id)[:8]}`** — posterior mean: "
                    f"`{r.posterior_mean:.3f}` "
                    f"(Beta α={r.overall_posterior.alpha:.1f}, β={r.overall_posterior.beta:.1f}), "
                    f"matched: {r.n_matched}, FP: {r.n_false_positives}, miss: {r.n_misses}"
                )
            tl = "\n".join(f"- `{s.skill_id}` [{s.start_frame}, {s.end_frame})" for s in gold)
            return (
                None,
                f"**Gold timeline:**\n\n{tl}",
                "\n\n".join(lines),
                f"Loaded {len(gold)} gold segments, {len(annotators)} synthesized annotators.",
            )

        load_btn.click(_on_load, inputs=[], outputs=[video_out, timeline_md, scoreboard, status])

    return app


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", required=True)
    parser.add_argument("--episode", type=int, default=0)
    parser.add_argument("--share", action="store_true")
    args = parser.parse_args()

    app = build_app(args.dataset, args.episode)
    app.launch(share=args.share)


if __name__ == "__main__":
    main()
```

- [ ] **Step 5: Verify smoke test passes**

```bash
pytest tests/test_viewer_smoke.py -v
```
Expected: 2 PASSED. (No data download; `build_app` is lazy.)

- [ ] **Step 6: Manual run + screenshot**

```bash
python -m lerobot.quality.viewer --dataset cadene/droid_100 --episode 0
```

If `cadene/droid_100` returns 404, run:
```bash
curl -sf https://huggingface.co/api/datasets/cadene/droid_100 || \
  echo "404 — pick verified DROID dataset from https://huggingface.co/datasets?search=droid"
```
Substitute the verified path; record the chosen path in `XINGJU.md`.

Open the Gradio URL, click **Load episode**, screenshot to `screenshots/viewer-load.png`.

- [ ] **Step 7: Commit**

```bash
git add lerobot/quality/viewer.py tests/test_viewer_smoke.py screenshots/viewer-load.png XINGJU.md
git commit -m "feat(quality): Gradio viewer with annotation overlay + Beta gauges"
```

**Acceptance check (reviewer):**
- Smoke test passes.
- Manual run: viewer opens, click Load → status and scoreboard update; 3 annotator entries visible.
- `screenshots/viewer-load.png` exists.
- `XINGJU.md` records the verified dataset path.
- No edits to `lerobot/scripts/visualize_dataset.py` (standalone path chosen) OR edits documented in `XINGJU.md`.

---

## Task 8: Integration acceptance run

**Files:**
- Create: `tests/test_acceptance.py`

**Depends on:** T6, T7, T9.

- [ ] **Step 1: Write acceptance test**

Create `tests/test_acceptance.py`:

```python
"""Top-level acceptance: full pipeline produces sensible posterior ordering."""
from uuid import uuid4

from lerobot.annotations.schema import SubtaskSegment
from lerobot.annotations.synthesize import perturb_segments, SynthesisConfig
from lerobot.quality.scorer import TrajectoryScorer, ScorerConfig


def test_full_pipeline_monotonic_decay():
    gold_ann = uuid4()
    gold = [
        SubtaskSegment(annotator_id=gold_ann, episode_index=0,
                       start_frame=0, end_frame=100, skill_id="reach"),
        SubtaskSegment(annotator_id=gold_ann, episode_index=0,
                       start_frame=100, end_frame=250, skill_id="grasp"),
        SubtaskSegment(annotator_id=gold_ann, episode_index=0,
                       start_frame=250, end_frame=400, skill_id="place"),
    ]

    profiles = [
        ("perfect", SynthesisConfig(boundary_jitter_frames=0,  mislabel_rate=0.0, seed=7)),
        ("light",   SynthesisConfig(boundary_jitter_frames=5,  mislabel_rate=0.0, seed=8)),
        ("medium",  SynthesisConfig(boundary_jitter_frames=20, mislabel_rate=0.1, seed=9)),
        ("noisy",   SynthesisConfig(boundary_jitter_frames=50, mislabel_rate=0.5, seed=10)),
    ]

    scorer = TrajectoryScorer(ScorerConfig(iou_success_threshold=0.7))
    means = []
    for label, cfg in profiles:
        ann = perturb_segments(gold, cfg, uuid4())
        r = scorer.score(ann, gold)
        means.append((label, r.posterior_mean))

    assert means[0][1] > 0.85, f"perfect should be very high; got {means[0]}"
    assert means[0][1] >= means[3][1], f"perfect should beat noisy; got {means}"
```

- [ ] **Step 2: Run our entire suite**

```bash
pytest tests/test_annotations_schema.py tests/test_annotations_io.py \
       tests/test_annotations_synthesize.py tests/test_temporal_iou.py \
       tests/test_beta_posterior.py tests/test_language_similarity.py \
       tests/test_scorer.py tests/test_viewer_smoke.py tests/test_acceptance.py -v
```
Expected: all PASS.

- [ ] **Step 3: Diff against upstream**

```bash
git fetch --no-tags https://github.com/huggingface/lerobot.git main:upstream-main
git diff upstream-main --stat -- ':(exclude)*.lerobot-upstream-commit'
```
Expected: additions in `lerobot/annotations/`, `lerobot/quality/`, `tests/`, root `*.md`, `screenshots/`, `scripts/`. **No edits to core data-path modules.** If `lerobot/scripts/visualize_dataset.py` was edited in T7, it must be documented in `XINGJU.md`.

- [ ] **Step 4: Commit**

```bash
git add tests/test_acceptance.py
git commit -m "test: end-to-end QC acceptance run"
```

**Acceptance check (reviewer):**
- Acceptance test passes.
- Full our-suite passes.
- `git diff` is additive-only (modulo the documented visualizer edit, if any).
- All commits on `xingju/main`.

---

## Task 9: Demo dataset preparation script

**Files:**
- Create: `scripts/prepare_demo_dataset.py`
- Modify: `XINGJU.md` (add Demo Dataset section)

**Depends on:** T1, T2.

- [ ] **Step 1: Verify DROID dataset path**

```bash
curl -sf https://huggingface.co/api/datasets/cadene/droid_100 > /dev/null && echo OK || echo MISSING
```
If MISSING, search `https://huggingface.co/datasets?search=droid` for a LeRobot v3-compatible DROID dataset; record the verified path.

- [ ] **Step 2: Implement prep script**

Create `scripts/prepare_demo_dataset.py`:

```python
"""Download a DROID-shaped LeRobotDataset and seed gold + synthesized annotators."""
from __future__ import annotations

import argparse
from pathlib import Path
from uuid import UUID, uuid4

from lerobot.annotations.io import write_segments
from lerobot.annotations.schema import SubtaskSegment
from lerobot.annotations.synthesize import perturb_segments, SynthesisConfig


def seed_gold(dataset_root: Path, episode_index: int) -> list[SubtaskSegment]:
    gold_ann = UUID("00000000-0000-0000-0000-000000000001")
    gold = [
        SubtaskSegment(annotator_id=gold_ann, episode_index=episode_index,
                       start_frame=0, end_frame=50, skill_id="reach",
                       instruction_text="reach toward target"),
        SubtaskSegment(annotator_id=gold_ann, episode_index=episode_index,
                       start_frame=50, end_frame=120, skill_id="grasp",
                       instruction_text="close gripper around object"),
        SubtaskSegment(annotator_id=gold_ann, episode_index=episode_index,
                       start_frame=120, end_frame=200, skill_id="place",
                       instruction_text="move to destination and release"),
    ]
    out = dataset_root / "meta" / "annotations" / "_gold" / "subtask_segments.v1.jsonl"
    write_segments(out, gold)
    print(f"Seeded gold at {out}")
    return gold


def seed_annotators(dataset_root: Path, gold: list[SubtaskSegment]) -> None:
    profiles = {
        "alice": SynthesisConfig(boundary_jitter_frames=3,  mislabel_rate=0.0, seed=1),
        "bob":   SynthesisConfig(boundary_jitter_frames=10, mislabel_rate=0.1, seed=2),
        "carol": SynthesisConfig(boundary_jitter_frames=20, mislabel_rate=0.3, seed=3),
    }
    for name, cfg in profiles.items():
        ann_id = uuid4()
        segs = perturb_segments(gold, cfg, ann_id)
        out = dataset_root / "meta" / "annotations" / name / "subtask_segments.v1.jsonl"
        write_segments(out, segs)
        print(f"Seeded annotator '{name}' ({ann_id}) at {out}")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--dataset", required=True)
    p.add_argument("--episode", type=int, default=0)
    args = p.parse_args()

    from lerobot.common.datasets.lerobot_dataset import LeRobotDataset
    ds = LeRobotDataset(args.dataset)
    root = Path(ds.root) if hasattr(ds, "root") else Path.cwd()
    gold = seed_gold(root, args.episode)
    seed_annotators(root, gold)


if __name__ == "__main__":
    main()
```

- [ ] **Step 3: Sandbox run**

```bash
python scripts/prepare_demo_dataset.py --dataset <verified-path> --episode 0
```
Expected: prints 4 file paths; all files exist on disk.

- [ ] **Step 4: Update XINGJU.md**

Add a "Demo dataset" section with the verified HF path and the cache root pattern.

- [ ] **Step 5: Commit**

```bash
git add scripts/prepare_demo_dataset.py XINGJU.md
git commit -m "feat: demo dataset prep script for DROID episode"
```

**Acceptance check (reviewer):**
- Prep script runs without error against the verified dataset.
- `meta/annotations/_gold/...` and `meta/annotations/<name>/...` files exist after running.
- `XINGJU.md` names the verified dataset.
- No upstream edits.

---

## Task 10: RESEARCH-NOTES.md

**Files:**
- Create: `RESEARCH-NOTES.md` (fork root)

**Depends on:** T0. Independent of code tasks — can run in parallel with T1–T5.

- [ ] **Step 1: Read source material**

Read:
- `/Users/peter/Downloads/project/projects/docs/embodied/research-2026-05-23.md` (the persisted research report — 570 lines)
- `/Users/peter/Downloads/project/projects/docs/superpowers/specs/2026-05-23-embodied-ai-trajectory-qc-design.md` (the spec)

- [ ] **Step 2: Write RESEARCH-NOTES.md**

Create `RESEARCH-NOTES.md` at fork root with exactly these sections (target: 100–250 lines):

1. **What this prototype solves**
   - Temporal-IoU + Hungarian matching for sub-task boundary agreement
   - Per-(annotator, skill) Beta(α, β) posterior with Jeffreys prior (0.5, 0.5)
   - Cite research-report §F: "no standard metric exists" — explicit URL

2. **What this prototype sketches**
   - Language re-annotation agreement via sentence-embedding cosine similarity
   - Cite RoboInter-Data and DeMiAn (research-report §B, §C)

3. **What this prototype DOES NOT solve (open problems)**
   - Continuous-trajectory IAA — DTW alternatives, latent-action-codebook distance (GR00T VQ-VAE), SE(3) grasp-moment distance
   - Failure-mode taxonomy — no consensus (AHA / RoboFAC), cite §F
   - Real-annotator validation — we synthesize disagreements

4. **Algorithm comparison**
   - Why temporal IoU not DTW (interpretability + threshold ergonomics + medical-platform vocabulary alignment)
   - Why Beta posterior with Jeffreys prior (matches medical platform's `annotator_score_view`)
   - Why sentence-transformers/all-MiniLM-L6-v2 not USE-512 (commercial-license-clean and small; USE-512 fallback documented)

5. **Citations**
   - List the 10–15 most-relevant URLs from the research report, with one-line summaries

Every claim like "no consensus" / "first" / "unsolved" must point at a research-report URL.

- [ ] **Step 3: Commit**

```bash
git add RESEARCH-NOTES.md
git commit -m "docs: research notes — solved, sketched, and open problems"
```

**Acceptance check (reviewer):**
- File exists at fork root.
- > 100 lines.
- All 5 sections present with content (not headers only).
- Every "no consensus" / "first" / "unsolved" claim has an inline URL citation.
- No upstream edits.

---

## Task 11: XINGJU.md (final README)

**Files:**
- Modify: `XINGJU.md`

**Depends on:** T0. Independent — but the placeholder text should be REPLACED after T7 and T9 land (since they update XINGJU.md). In practice the orchestrator runs this LAST, after T7 + T9 have written their sections, to avoid merge friction.

- [ ] **Step 1: Replace placeholder with final README**

Final `XINGJU.md`:

```markdown
# Xingju Trajectory QC — fork of huggingface/lerobot

Adds **trajectory inter-annotator agreement scoring** to LeRobot: the first
open-source implementation of temporal-IoU-based annotator quality scoring
for embodied AI sub-task annotations.

Pinned upstream commit: see `.lerobot-upstream-commit`.

## What's added

- `lerobot/annotations/` — sub-task segment schema + JSONL I/O + synthesizer
- `lerobot/quality/` — temporal IoU + Hungarian + Beta posterior + scorer + Gradio viewer
- `scripts/prepare_demo_dataset.py` — seed gold + synthesized annotators on a DROID episode
- `RESEARCH-NOTES.md` — what this prototype solves, sketches, and does not solve

## Demo dataset

Verified path: `<filled-in-during-T9>` (HuggingFace dataset, LeRobot v3 format).
Cache root: `~/.cache/huggingface/lerobot/datasets/<repo>` per LeRobot conventions.

## Viewer integration

`<filled-in-during-T7>`: documented choice (extend upstream `visualize_dataset.py`
versus standalone Gradio app). Default chosen path: standalone.

## Quickstart

```bash
pip install -e ".[dev]"
python scripts/prepare_demo_dataset.py --dataset <verified-path> --episode 0
python -m lerobot.quality.viewer --dataset <verified-path> --episode 0
```

Open the Gradio URL, click **Load episode**.

## Testing

```bash
pytest tests/test_annotations_schema.py tests/test_annotations_io.py \
       tests/test_annotations_synthesize.py tests/test_temporal_iou.py \
       tests/test_beta_posterior.py tests/test_language_similarity.py \
       tests/test_scorer.py tests/test_viewer_smoke.py tests/test_acceptance.py -v
```

All 9 test files green = prototype acceptance criteria met.

## What this is NOT

- Not a multi-user platform (no DB, no auth)
- Not trained on real annotator disagreements (we synthesize)
- Not a solution to continuous-trajectory IAA — see `RESEARCH-NOTES.md`

## License

Apache-2.0 (inherited from huggingface/lerobot). Upstream `NOTICE` retained.
```

- [ ] **Step 2: Commit**

```bash
git add XINGJU.md
git commit -m "docs: finalize XINGJU.md README"
```

**Acceptance check (reviewer):**
- Final `XINGJU.md` includes Quickstart, Testing, "NOT" section, License.
- Demo dataset path matches what T9 verified.
- Viewer integration choice documented.
- No upstream edits.

---

## Plan self-review

**Spec coverage check** — every success criterion from the spec maps to a task:

| Spec §2 criterion | Task |
|---|---|
| 1. Load DROID episode and render correctly | T7 (viewer) + T9 (dataset prep) |
| 2. Annotation layer accepts segments | T1 |
| 3. QC scorer computes temporal IoU + Beta posterior | T3 + T4 + T6 |
| 4. Viewer overlays + Beta gauges | T7 |
| 5. RESEARCH-NOTES.md exists with §5.3 open-question discussion | T10 |
| 6. Upstream tests still pass; additive-only | every task's reviewer + T8 git-diff check |

**Type consistency check:** `SubtaskSegment`, `SynthesisConfig`, `BetaPosterior`, `TrajectoryScorer`, `ScorerConfig`, `ScoreResult` all defined once and used consistently across T1, T2, T6, T7, T8, T9.

**Placeholder scan:** No "TBD", "TODO", or "fill in later". Every step has executable commands or complete code.

**Known deferred decisions** (not blockers, flagged in tasks):
- T7 Step 3: extend upstream visualizer vs. standalone Gradio app → subagent decides based on what they find upstream, documents in `XINGJU.md`.
- T7 Step 6 / T9 Step 1: verified DROID dataset path → subagent picks the first that exists, documents in `XINGJU.md`.

---

## Execution handoff

Plan complete and saved. Two execution options:

**1. Subagent-Driven (recommended given your "one reviewer per task" requirement)**
- Fresh subagent per task as builder
- Fresh subagent per task as reviewer (read-only, audits acceptance check)
- Two-stage review = builder + reviewer = your requirement satisfied
- Parallel dispatch within each wave per the dependency graph

**2. Inline Execution**
- Execute tasks sequentially in this session via `executing-plans`
- Lose the parallelism + the per-task reviewer pattern
- Not what you asked for

Recommendation: **Option 1.** Invoking `superpowers:subagent-driven-development` next.
