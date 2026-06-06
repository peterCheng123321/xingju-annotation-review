# Embodied Robot-Connect Infra — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the labeler-side infra so a recorded LeRobot dataset can be discovered, an episode picked, labeled, and labels round-tripped into the fork's `lerobot.annotations` — proven against `lerobot/droid_100` + a synthetic fixture — before the physical arm arrives.

**Architecture:** Approach A (materialize-per-episode, cached). A pure-read `lerobot_reader` lists episodes from `meta/episodes/*.parquet`; an `episode_materializer` extracts a per-episode bundle (clip + proprio + sprite + authoritative meta) via ffmpeg; new dataset/episode routes serve them; annotations are written into the dataset's fork-native `meta/annotations/<annotator>/subtask_segments.v1.jsonl` (episode_index discriminator); a surgical frontend picker + `?dataset=&episode=` addressing replaces the hardcoded demo path. The demo stays as a zero-config built-in dataset.

**Tech Stack:** Python 3.13 / FastAPI / pydantic v2 / pyarrow / ffmpeg+ffprobe (backend); vanilla ES-module JS (frontend); pytest + node design-audit (tests). Build in place on `embodied/labeler`.

**Spec:** `docs/superpowers/specs/2026-06-06-embodied-robot-connect-infra-design.md` (findings traceability B1-B3, H1-H2, L1-L5 in its section 9).

**Global prerequisites (Phase 1 Step 0 installs pyarrow):** `ffmpeg`/`ffprobe` on PATH; backend venv at `backend/.venv`; run pytest from `backend/` as `.venv/bin/python -m pytest tests/embodied/ -q` (baseline: 19 passed).

---


## Phase 1 — Synthetic fixture + `lerobot_reader`

Foundation layer: a pure-Python reader (pyarrow + json, **no ffmpeg**) plus a synthetic LeRobotDataset v3.0 fixture builder it can be tested against. Every later phase (materializer, datasets registry, routes) builds on these two modules, so they are sequenced first and developed strictly TDD.

**Scope of this phase:** exactly the pyarrow prerequisite step, Task A (fixture builder), and Task B (reader). The fork-schema `success` change, `datasets.py`, `episode_materializer.py`, and route changes are later phases and are intentionally NOT touched here.

**ffmpeg note (resolves the apparent "no ffmpeg" contradiction):** the *reader* (`lerobot_reader.py`) is pure pyarrow/json and shells out to nothing — its tests in Task B touch zero `.mp4` files, so its ffmpeg-free property is genuinely exercised. The *fixture* in Task A does shell out to `ffmpeg` once to emit a tiny real `.mp4`, purely so the Phase 2 materializer has something to consume; the reader never reads it.

Grounding facts captured during planning (do not re-derive):
- Backend venv: `/Users/peter/Downloads/project/projects/backend/.venv/` (Python 3.13.12). **pyarrow is NOT installed and is NOT in `backend/pyproject.toml`** — Step 0 fixes this.
- `ffmpeg`/`ffprobe` are on PATH at `/opt/homebrew/bin/`.
- Existing embodied tests: `19 passed in 0.07s` via `.venv/bin/python -m pytest tests/embodied/ -q` (run from `backend/`).
- Real DROID v3.0 `info.json` shape confirmed from the HF cache: top-level `codebase_version:"v3.0"`, `fps:15`, and a `features` map whose camera keys are `observation.images.*` (dtype `"video"`) and whose proprio key is `observation.state` (dtype `"float32"`, `shape:[7]`). Primary camera = first `observation.images.*` key = `observation.images.exterior_image_1_left`.
- meta/episodes parquet columns (from `scripts/prep_embodied_demo.py::_episode_meta`): `episode_index`, `dataset_from_index`, `dataset_to_index`, `length` (ints), `videos/<cam>/from_timestamp`, `videos/<cam>/to_timestamp` (floats — slash names are valid pyarrow field names), and `tasks` (**`list<string>`**; prep reads `tasks[i]` then takes `[0]`).
- Real layout is chunked: `meta/episodes/chunk-000/file-000.parquet`. The reader must `rglob` so it generalizes past the single-file fixture.

---

### Step 0 — Add pyarrow as a runtime dependency

`lerobot_reader.py` imports pyarrow at module load, so it is a production dependency (not dev-only). Without it, pytest collection itself dies with `ModuleNotFoundError`, which would corrupt every later "run-fails" expected output in this phase. Fix it first.

**Edit** `/Users/peter/Downloads/project/projects/backend/pyproject.toml`, in the `[project].dependencies` list, change:

```toml
dependencies = [
    "fastapi>=0.115",
    "uvicorn[standard]>=0.32",
    "psycopg[binary,pool]>=3.2",
    "pydantic>=2.11",
]
```

to:

```toml
dependencies = [
    "fastapi>=0.115",
    "uvicorn[standard]>=0.32",
    "psycopg[binary,pool]>=3.2",
    "pydantic>=2.11",
    "pyarrow>=16",
]
```

**Run** (from `/Users/peter/Downloads/project/projects/backend`):

```bash
.venv/bin/pip install "pyarrow>=16"
```

Expected (last lines; version may differ, that is fine):

```
Successfully installed pyarrow-<X.Y.Z>
```

**Verify** the import now works:

```bash
.venv/bin/python -c "import pyarrow as pa; print('pyarrow', pa.__version__)"
```

Expected:

```
pyarrow <X.Y.Z>
```

**Commit:**

```bash
git add backend/pyproject.toml
git commit -m "build(embodied): add pyarrow runtime dep for lerobot_reader"
```

---

### Task A — Synthetic LeRobotDataset fixture builder

`build_synthetic_lerobot_dataset` writes a minimal but *real* v3.0 dataset to a tmp dir so the reader (Task B) and the Phase 2 materializer can be tested with no network and no HF download. It mirrors the exact files/columns the prep script reads. It is a fixture *builder* (plain function), separate from the self-test that proves it loads.

- [ ] **A1 — Write the failing self-test for the fixture**

The fixture has no caller yet, so its first consumer is its own self-test. This test encodes *why* the fixture exists: it must produce the four file groups the downstream reader/materializer depend on, with the `tasks` column as a `list<string>` (the single likeliest mistake — a scalar string would silently break `tasks[i][0]` in the reader).

**Create** `/Users/peter/Downloads/project/projects/backend/tests/embodied/fixtures.py` with ONLY the self-test for now (builder added in A3):

```python
"""Synthetic LeRobotDataset v3.0 fixture builder for embodied tests.

build_synthetic_lerobot_dataset writes a minimal valid v3.0 dataset to a tmp
dir: meta/info.json, meta/episodes parquet (per-episode offsets), data parquet
(observation.state rows), and one tiny real .mp4 per camera. No network, no HF.
The reader (api.embodied.lerobot_reader) and the Phase 2 materializer are tested
against the output of this builder.
"""
from __future__ import annotations

import json
from pathlib import Path


# Builder is implemented in step A3 below.


def _self_test_fixture_loads(tmp_path: Path) -> None:
    """Self-test (invoked by test_fixtures.py): the written dataset is valid."""
    import pyarrow.parquet as pq

    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)

    info = json.loads((root / "meta" / "info.json").read_text())
    assert info["codebase_version"] == "v3.0"
    assert info["fps"] == 10
    cam_keys = [k for k in info["features"] if k.startswith("observation.images.")]
    assert cam_keys == ["observation.images.exterior_image_1_left"]
    assert info["features"]["observation.state"]["dtype"] == "float32"

    eps_files = sorted((root / "meta" / "episodes").rglob("*.parquet"))
    assert len(eps_files) == 1
    t = pq.read_table(eps_files[0])
    assert t.num_rows == 2
    assert t.column("episode_index").to_pylist() == [0, 1]
    # The tasks column MUST be list<string>, not scalar string: the reader does
    # tasks[i][0]. A scalar would pass a naive write and break the reader.
    import pyarrow as pa
    assert pa.types.is_list(t.schema.field("tasks").type)
    assert t.column("tasks").to_pylist()[0] == ["pick up the cube"]

    data_files = sorted((root / "data").rglob("*.parquet"))
    assert len(data_files) == 1
    d = pq.read_table(data_files[0])
    # observation.state rows total = sum of episode lengths.
    assert d.num_rows == t.column("length").to_pylist()[0] + t.column("length").to_pylist()[1]

    cam = cam_keys[0]
    mp4s = sorted((root / "videos" / cam).rglob("*.mp4"))
    assert len(mp4s) == 1 and mp4s[0].stat().st_size > 0
```

**Create** `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_fixtures.py`:

```python
"""Tests for the synthetic LeRobotDataset fixture builder."""
from __future__ import annotations

from tests.embodied import fixtures


def test_fixture_builds_and_loads(tmp_path):
    fixtures._self_test_fixture_loads(tmp_path)
```

**Run** (from `/Users/peter/Downloads/project/projects/backend`):

```bash
.venv/bin/python -m pytest tests/embodied/test_fixtures.py -q
```

Expected — fails because `build_synthetic_lerobot_dataset` does not exist yet:

```
E   NameError: name 'build_synthetic_lerobot_dataset' is not defined
1 failed in ...
```

- [ ] **A2 — (no-op marker) confirm the red bar is for the right reason**

Inspect the failure text from A1. It MUST be the `NameError` above (builder missing), NOT a `ModuleNotFoundError: No module named 'pyarrow'` (that would mean Step 0 was skipped) and NOT a `ModuleNotFoundError` for `tests.embodied.fixtures` (that would mean the file path is wrong). If you see either of the latter, stop and fix Step 0 / the path before implementing.

- [ ] **A3 — Implement `build_synthetic_lerobot_dataset` (make it green)**

**Edit** `/Users/peter/Downloads/project/projects/backend/tests/embodied/fixtures.py`, replacing the line:

```python
# Builder is implemented in step A3 below.
```

with the complete builder:

```python
import subprocess

import pyarrow as pa
import pyarrow.parquet as pq

CAMERA_KEY = "observation.images.exterior_image_1_left"
STATE_DIM = 7
TASK_TEXT = "pick up the cube"


def build_synthetic_lerobot_dataset(
    tmp_path: Path, *, n_episodes: int = 2, fps: int = 10
) -> Path:
    """Write a minimal valid LeRobotDataset v3.0 to tmp_path/dataset and return it.

    Layout (mirrors lerobot/droid_100):
      meta/info.json
      meta/episodes/chunk-000/file-000.parquet   (one row per episode)
      data/chunk-000/file-000.parquet            (observation.state rows)
      videos/<CAMERA_KEY>/chunk-000/file-000.mp4  (tiny real mp4)

    Each episode is EP_LEN frames. Per-episode video timestamps run
    [episode_index*EP_SECONDS, (episode_index+1)*EP_SECONDS). dataset_from/to_index
    slice the concatenated data parquet.
    """
    EP_LEN = 8  # frames per episode (kept tiny so the mp4 is small/fast)
    root = tmp_path / "dataset"

    # --- meta/info.json (real v3.0 shape, single camera + observation.state) ---
    info = {
        "codebase_version": "v3.0",
        "robot_type": "unknown",
        "total_episodes": n_episodes,
        "total_frames": EP_LEN * n_episodes,
        "fps": fps,
        "chunks_size": 1000,
        "data_path": "data/chunk-{chunk_index:03d}/file-{file_index:03d}.parquet",
        "video_path": "videos/{video_key}/chunk-{chunk_index:03d}/file-{file_index:03d}.mp4",
        "features": {
            CAMERA_KEY: {
                "dtype": "video",
                "shape": [180, 320, 3],
                "names": ["height", "width", "channel"],
                "video_info": {
                    "video.fps": float(fps),
                    "video.codec": "h264",
                    "video.pix_fmt": "yuv420p",
                    "video.is_depth_map": False,
                    "has_audio": False,
                },
            },
            "observation.state": {
                "dtype": "float32",
                "shape": [STATE_DIM],
                "names": {"motors": [f"motor_{i}" for i in range(STATE_DIM)]},
                "fps": float(fps),
            },
        },
    }
    info_path = root / "meta" / "info.json"
    info_path.parent.mkdir(parents=True, exist_ok=True)
    info_path.write_text(json.dumps(info, indent=2))

    # --- meta/episodes parquet (per-episode offsets) ---
    ep_seconds = EP_LEN / fps
    episode_index, from_idx, to_idx, length, from_ts, to_ts, tasks = [], [], [], [], [], [], []
    for ep in range(n_episodes):
        episode_index.append(ep)
        from_idx.append(ep * EP_LEN)
        to_idx.append((ep + 1) * EP_LEN)
        length.append(EP_LEN)
        from_ts.append(ep * ep_seconds)
        to_ts.append((ep + 1) * ep_seconds)
        tasks.append([TASK_TEXT])  # list<string> — reader does tasks[i][0]

    eps_table = pa.table(
        {
            "episode_index": pa.array(episode_index, type=pa.int64()),
            "dataset_from_index": pa.array(from_idx, type=pa.int64()),
            "dataset_to_index": pa.array(to_idx, type=pa.int64()),
            "length": pa.array(length, type=pa.int64()),
            f"videos/{CAMERA_KEY}/from_timestamp": pa.array(from_ts, type=pa.float64()),
            f"videos/{CAMERA_KEY}/to_timestamp": pa.array(to_ts, type=pa.float64()),
            "tasks": pa.array(tasks, type=pa.list_(pa.string())),
        }
    )
    eps_path = root / "meta" / "episodes" / "chunk-000" / "file-000.parquet"
    eps_path.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(eps_table, eps_path)

    # --- data parquet (observation.state, one list[float] per frame) ---
    n_frames = EP_LEN * n_episodes
    state_rows = [[float(i + j * 0.1) for j in range(STATE_DIM)] for i in range(n_frames)]
    data_table = pa.table(
        {"observation.state": pa.array(state_rows, type=pa.list_(pa.float32()))}
    )
    data_path = root / "data" / "chunk-000" / "file-000.parquet"
    data_path.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(data_table, data_path)

    # --- one tiny real mp4 (ffmpeg testsrc) for the Phase 2 materializer ---
    mp4_path = root / "videos" / CAMERA_KEY / "chunk-000" / "file-000.mp4"
    mp4_path.parent.mkdir(parents=True, exist_ok=True)
    total_seconds = ep_seconds * n_episodes
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-f", "lavfi",
            "-i", f"testsrc=size=320x180:rate={fps}:duration={total_seconds:.3f}",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
            str(mp4_path),
        ],
        check=True,
        capture_output=True,
    )

    return root
```

**Run:**

```bash
.venv/bin/python -m pytest tests/embodied/test_fixtures.py -q
```

Expected:

```
1 passed in ...
```

- [ ] **A4 — Confirm no regressions**

```bash
.venv/bin/python -m pytest tests/embodied/ -q
```

Expected (19 prior + 1 new):

```
20 passed in ...
```

**Commit:**

```bash
git add backend/tests/embodied/fixtures.py backend/tests/embodied/test_fixtures.py
git commit -m "test(embodied): synthetic LeRobotDataset v3.0 fixture builder"
```

---

### Task B — `lerobot_reader` (EpisodeMeta + list_episodes + get_episode_meta)

Pure read module: parses `meta/info.json` (fps, camera keys) and the `meta/episodes` parquet (per-episode offsets), generalizing `prep_embodied_demo.py::_episode_meta` off the network. No ffmpeg, no HF.

- [ ] **B1 — Write the failing reader test**

Tests assert the reader recovers exactly what the fixture wrote, which is *why* they matter: a wrong column name, a scalar-vs-list `tasks` bug, or a primary-camera misselection would silently mislabel real episodes downstream. Includes the not-found case (the contract & prep both signal a missing episode via `IndexError`).

**Create** `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_lerobot_reader.py`:

```python
"""Tests for api.embodied.lerobot_reader against the synthetic fixture."""
from __future__ import annotations

import pytest

from api.embodied.lerobot_reader import (
    EpisodeMeta,
    get_episode_meta,
    list_episodes,
)
from tests.embodied.fixtures import build_synthetic_lerobot_dataset


def test_list_episodes_returns_all_with_correct_meta(tmp_path):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    eps = list_episodes(root)
    assert [e.episode_index for e in eps] == [0, 1]
    assert all(isinstance(e, EpisodeMeta) for e in eps)

    e0 = eps[0]
    assert e0.fps == 10.0
    assert e0.length == 8
    assert e0.task == "pick up the cube"
    assert e0.camera_keys == ["observation.images.exterior_image_1_left"]
    # Offsets into the concatenated data parquet for episode 0.
    assert e0.dataset_from_index == 0
    assert e0.dataset_to_index == 8
    # Per-episode video seek window (seconds) for the primary camera.
    assert e0.from_timestamp == 0.0
    assert e0.to_timestamp == pytest.approx(0.8)

    e1 = eps[1]
    assert e1.episode_index == 1
    assert e1.dataset_from_index == 8
    assert e1.dataset_to_index == 16
    assert e1.from_timestamp == pytest.approx(0.8)


def test_get_episode_meta_single(tmp_path):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    e = get_episode_meta(root, 1)
    assert isinstance(e, EpisodeMeta)
    assert e.episode_index == 1
    assert e.task == "pick up the cube"
    assert e.camera_keys == ["observation.images.exterior_image_1_left"]


def test_get_episode_meta_not_found_raises(tmp_path):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    with pytest.raises(IndexError):
        get_episode_meta(root, 99)
```

**Run:**

```bash
.venv/bin/python -m pytest tests/embodied/test_lerobot_reader.py -q
```

Expected — fails because the module does not exist yet:

```
E   ModuleNotFoundError: No module named 'api.embodied.lerobot_reader'
```

- [ ] **B2 — Implement `lerobot_reader.py` (make it green)**

**Create** `/Users/peter/Downloads/project/projects/backend/api/embodied/lerobot_reader.py`:

```python
"""Pure-read access to a LeRobotDataset v3.0 root — fps, camera keys, and
per-episode offsets. No ffmpeg, no HuggingFace, no network: just pyarrow + json.

Generalizes scripts/prep_embodied_demo.py::_episode_meta off the Hub so the
backend can serve any locally-recorded dataset root (XINGJU_EMBODIED_DATASET_ROOT).
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import pyarrow.parquet as pq


@dataclass(frozen=True)
class EpisodeMeta:
    episode_index: int
    length: int
    fps: float
    task: str
    camera_keys: list[str]
    from_timestamp: float
    to_timestamp: float
    dataset_from_index: int
    dataset_to_index: int


def _info(dataset_root: Path) -> dict:
    return json.loads((dataset_root / "meta" / "info.json").read_text())


def _camera_keys(info: dict) -> list[str]:
    """All observation.images.* feature keys, in declaration order."""
    return [
        k for k, v in info.get("features", {}).items()
        if k.startswith("observation.images.") and v.get("dtype") == "video"
    ]


def _episodes_table_path(dataset_root: Path) -> Path:
    """First meta/episodes parquet (chunked layout: chunk-000/file-000.parquet).

    rglob so this generalizes past the single-file synthetic fixture to real
    multi-chunk datasets.
    """
    matches = sorted((dataset_root / "meta" / "episodes").rglob("*.parquet"))
    if not matches:
        raise FileNotFoundError(
            f"no meta/episodes parquet under {dataset_root}"
        )
    return matches[0]


def list_episodes(dataset_root: Path) -> list[EpisodeMeta]:
    info = _info(dataset_root)
    fps = float(info["fps"])
    cam_keys = _camera_keys(info)
    if not cam_keys:
        raise ValueError(f"no observation.images.* camera in {dataset_root}")
    primary = cam_keys[0]

    cols = [
        "episode_index",
        "dataset_from_index",
        "dataset_to_index",
        "length",
        f"videos/{primary}/from_timestamp",
        f"videos/{primary}/to_timestamp",
        "tasks",
    ]
    table = pq.read_table(_episodes_table_path(dataset_root), columns=cols)

    ep_idx = table.column("episode_index").to_pylist()
    from_idx = table.column("dataset_from_index").to_pylist()
    to_idx = table.column("dataset_to_index").to_pylist()
    lengths = table.column("length").to_pylist()
    from_ts = table.column(f"videos/{primary}/from_timestamp").to_pylist()
    to_ts = table.column(f"videos/{primary}/to_timestamp").to_pylist()
    tasks = table.column("tasks").to_pylist()

    out: list[EpisodeMeta] = []
    for i in range(len(ep_idx)):
        task_list = tasks[i] or []
        out.append(
            EpisodeMeta(
                episode_index=int(ep_idx[i]),
                length=int(lengths[i]),
                fps=fps,
                task=task_list[0] if task_list else "",
                camera_keys=cam_keys,
                from_timestamp=float(from_ts[i]),
                to_timestamp=float(to_ts[i]),
                dataset_from_index=int(from_idx[i]),
                dataset_to_index=int(to_idx[i]),
            )
        )
    return out


def get_episode_meta(dataset_root: Path, episode_index: int) -> EpisodeMeta:
    for ep in list_episodes(dataset_root):
        if ep.episode_index == episode_index:
            return ep
    raise IndexError(
        f"episode {episode_index} not found in {dataset_root}"
    )
```

**Run:**

```bash
.venv/bin/python -m pytest tests/embodied/test_lerobot_reader.py -q
```

Expected:

```
3 passed in ...
```

- [ ] **B3 — Confirm full phase + no regressions**

```bash
.venv/bin/python -m pytest tests/embodied/ -q
```

Expected (19 prior + 1 fixture self-test + 3 reader = 23):

```
23 passed in ...
```

**Commit:**

```bash
git add backend/api/embodied/lerobot_reader.py backend/tests/embodied/test_lerobot_reader.py
git commit -m "feat(embodied): lerobot_reader — pure-read EpisodeMeta off a v3.0 root"
```

---

**Phase 1 done when:** `pytest tests/embodied/ -q` reports `23 passed`, `lerobot_reader.py` imports no ffmpeg/HF/network, and the fixture builder is the single source of synthetic datasets reused by Phase 2.

Plan file: `/Users/peter/Downloads/project/projects/docs/embodied/plan-phase1.md`

## Phase 2 — `episode_materializer` (ffmpeg)

**Depends on Phase 1** (`backend/api/embodied/lerobot_reader.py` with `get_episode_meta` + `EpisodeMeta`, and the synthetic fixture builder `backend/tests/embodied/fixtures.py::build_synthetic_lerobot_dataset`). Phase 1 also lands `pyarrow` in `backend/.venv`. The first Task-A test-run is **expected to error on `import pyarrow` / missing `lerobot_reader`** if Phase 1 isn't merged yet — that's a Phase-1 precondition, called out in the run step below.

**Stated preconditions inherited from Phase 1 (the materializer reuses these, does NOT re-derive them):**
- `get_episode_meta(dataset_root, episode_index) -> EpisodeMeta` supplies `from_timestamp`, `to_timestamp`, `fps`, `task`, `length`, `dataset_from_index`, `dataset_to_index`, `camera_keys` (primary = index 0, e.g. DROID `observation.images.exterior_image_1_left`). The materializer calls this — it must NOT re-read `meta/episodes/*.parquet` the way `scripts/prep_embodied_demo.py::_episode_meta` does.
- The synthetic fixture's `meta/info.json` has shape:
  `info.json["features"]["observation.state"]["shape"][0]` = the state dim count `D`. Default proprio channel = `D-1` (last dim, DROID gripper convention). This `info.json` read is the only place Phase 2 re-opens `info.json`; it is the Phase-1↔Phase-2 seam — the fixture author and this reader are bound to this exact key path.
- Combined-file layout: video at `dataset_root/videos/<camera_key>/chunk-000/file-000.mp4`; proprio at `dataset_root/data/chunk-000/file-000.parquet`.

**Three deliberate divergences from `prep_embodied_demo.py` (adapt, do not copy):**
1. **No `TRIM_SECONDS` cap** — materialize the full episode: ffmpeg `-t (to_timestamp - from_timestamp)`.
2. **No `max_frames` cap on proprio** — the full `[dataset_from_index:dataset_to_index]` slice must survive (Test B asserts `len(proprio) == episode length`).
3. **Library raises, never `sys.exit`** — on missing ffmpeg/ffprobe → `RuntimeError`; on `subprocess.CalledProcessError` → re-raise `RuntimeError` with decoded `e.stderr`.

`dataset_id = dataset_root.name` (the contract's output dir `cache_root/<dataset_id>/ep<index>/` only gets `dataset_root`, so derive the id from the root's name).

---

### Task A — `episode_materializer.py`

**A1. Write the failing test file** (drives the module into existence).

File: `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_episode_materializer.py`

```python
"""Tests for episode_materializer: ffmpeg clip + parquet proprio + sprite + meta."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from api.embodied.fixtures import build_synthetic_lerobot_dataset
from api.embodied.episode_materializer import BundlePaths, materialize


def _ffprobe_frame_count(mp4: Path) -> int:
    res = subprocess.run(
        ["ffprobe", "-v", "0", "-select_streams", "v:0", "-count_frames",
         "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(mp4)],
        check=True, capture_output=True, text=True,
    )
    return int(res.stdout.strip())


pytestmark = pytest.mark.skipif(
    shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
    reason="ffmpeg/ffprobe not on PATH",
)


@pytest.fixture
def dataset_root(tmp_path) -> Path:
    return build_synthetic_lerobot_dataset(tmp_path / "ds", n_episodes=2, fps=10)


def test_materialize_writes_four_bundle_files(dataset_root, tmp_path):
    cache = tmp_path / "cache"
    bundle = materialize(dataset_root, 0, cache_root=cache)
    assert isinstance(bundle, BundlePaths)
    for p in (bundle.clip, bundle.proprio, bundle.sprite, bundle.meta):
        assert p.exists(), f"missing {p}"
    # Output dir convention: cache_root/<dataset_id>/ep<index>/
    assert bundle.clip.parent == cache / dataset_root.name / "ep0"
    assert bundle.clip.name == "clip.mp4"
    assert bundle.proprio.name == "proprio.json"
    assert bundle.sprite.name == "sprite.png"
    assert bundle.meta.name == "episode_meta.json"


def test_proprio_length_equals_episode_length(dataset_root, tmp_path):
    from api.embodied.lerobot_reader import get_episode_meta
    bundle = materialize(dataset_root, 1, cache_root=tmp_path / "cache")
    proprio = json.loads(bundle.proprio.read_text())
    ep_len = get_episode_meta(dataset_root, 1).length
    assert len(proprio) == ep_len
    # default single channel -> flat list[float]
    assert all(isinstance(v, float) for v in proprio)


def test_episode_meta_total_frames_matches_ffprobe(dataset_root, tmp_path):
    bundle = materialize(dataset_root, 0, cache_root=tmp_path / "cache")
    meta = json.loads(bundle.meta.read_text())
    assert meta["total_frames"] == _ffprobe_frame_count(bundle.clip)
    assert meta["episode_index"] == 0
    assert meta["dataset_from_index"] == 0  # ep0 starts at row 0
    assert isinstance(meta["fps"], (int, float)) and meta["fps"] > 0
    assert meta["camera"]  # non-empty primary camera key
    assert "task" in meta


def test_default_camera_and_channel_resolution(dataset_root, tmp_path):
    """camera_key=None, proprio_channels=None resolve from Phase-1 meta / info.json."""
    from api.embodied.lerobot_reader import get_episode_meta
    meta_obj = get_episode_meta(dataset_root, 0)
    bundle = materialize(dataset_root, 0, cache_root=tmp_path / "cache")
    meta = json.loads(bundle.meta.read_text())
    # primary camera = first camera key from Phase-1 reader
    assert meta["camera"] == meta_obj.camera_keys[0]
    # default channel = last observation.state dim, read from info.json shape
    info = json.loads((dataset_root / "meta" / "info.json").read_text())
    state_dim = info["features"]["observation.state"]["shape"][0]
    proprio = json.loads(bundle.proprio.read_text())
    assert len(proprio) == meta_obj.length  # one value per frame, single channel
    assert state_dim >= 1


def test_multi_channel_proprio_is_list_of_lists(dataset_root, tmp_path):
    bundle = materialize(dataset_root, 0, cache_root=tmp_path / "cache",
                         proprio_channels=[0, 1])
    proprio = json.loads(bundle.proprio.read_text())
    from api.embodied.lerobot_reader import get_episode_meta
    assert len(proprio) == get_episode_meta(dataset_root, 0).length
    assert all(isinstance(row, list) and len(row) == 2 for row in proprio)


def test_idempotent_second_call_is_noop(dataset_root, tmp_path):
    cache = tmp_path / "cache"
    first = materialize(dataset_root, 0, cache_root=cache)
    mtimes = {p: p.stat().st_mtime_ns
              for p in (first.clip, first.proprio, first.sprite, first.meta)}
    second = materialize(dataset_root, 0, cache_root=cache)
    assert second == first
    for p, m in mtimes.items():
        assert p.stat().st_mtime_ns == m, f"{p} was rewritten on idempotent call"


def test_missing_ffmpeg_raises_runtimeerror(dataset_root, tmp_path, monkeypatch):
    import api.embodied.episode_materializer as mod
    monkeypatch.setattr(mod.shutil, "which", lambda name: None)
    with pytest.raises(RuntimeError, match="ffmpeg"):
        materialize(dataset_root, 0, cache_root=tmp_path / "cache")
```

> Note: the test imports `build_synthetic_lerobot_dataset` from `api.embodied.fixtures`. If the Phase-1 fixture lives at `backend/tests/embodied/fixtures.py` instead, change that import to `from tests.embodied.fixtures import build_synthetic_lerobot_dataset` to match Phase-1's actual placement. The contract lists it at `backend/tests/embodied/fixtures.py`; use whichever import path Phase 1 established — do not duplicate the builder.

**A2. Run — expect failure (collection error: module does not exist).**

```
/Users/peter/Downloads/project/projects/backend/.venv/bin/python -m pytest \
  backend/tests/embodied/test_episode_materializer.py -q
```

Expected: `ModuleNotFoundError: No module named 'api.embodied.episode_materializer'` (or, if Phase 1 not yet merged, `No module named 'api.embodied.lerobot_reader'` / `pyarrow` — a Phase-1 precondition, not a Phase-2 defect).

**A3. Implement the module.**

File: `/Users/peter/Downloads/project/projects/backend/api/embodied/episode_materializer.py`

```python
"""Materialize one LeRobot episode into a self-contained bundle for the labeler.

Given a recorded LeRobotDataset root and an episode index, produce:
    cache_root/<dataset_id>/ep<index>/clip.mp4          full-episode H.264 clip
                                       /proprio.json      per-frame proprio (selected channels)
                                       /sprite.png        thumbnail filmstrip
                                       /episode_meta.json authoritative fps/frames/camera/task

Reuses the exact ffmpeg/ffprobe invocations from scripts/prep_embodied_demo.py,
adapted for variable-length episodes (no TRIM_SECONDS cap, no proprio max_frames
cap) and library semantics (raises instead of sys.exit). Episode timing/offsets/
camera come from the Phase-1 reader (get_episode_meta); this module never re-reads
meta/episodes/*.parquet. Its only pyarrow use is slicing observation.state.
"""
from __future__ import annotations

import json
import math
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .lerobot_reader import get_episode_meta

# Sprite tiling — one thumb per 0.5s, matches prep_embodied_demo.py.
SPRITE_FPS = 2
SPRITE_W, SPRITE_H = 128, 72


@dataclass(frozen=True)
class BundlePaths:
    clip: Path
    proprio: Path
    sprite: Path
    meta: Path


def _require(tool: str) -> None:
    if shutil.which(tool) is None:
        raise RuntimeError(
            f"{tool} not on PATH — install ffmpeg (brew install ffmpeg) to materialize episodes"
        )


def _run(cmd: list[str]) -> subprocess.CompletedProcess:
    """Run a subprocess, capturing stderr; on failure re-raise as RuntimeError."""
    try:
        return subprocess.run(cmd, check=True, capture_output=True, text=True)
    except subprocess.CalledProcessError as e:
        raise RuntimeError(
            f"{cmd[0]} failed (exit {e.returncode}): {e.stderr.strip()}"
        ) from e


def _ffprobe_frame_count(mp4: Path) -> int:
    res = _run([
        "ffprobe", "-v", "0", "-select_streams", "v:0", "-count_frames",
        "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(mp4),
    ])
    return int(res.stdout.strip())


def _default_state_dim(dataset_root: Path) -> int:
    """Last observation.state dim index, from info.json shape (Phase-1 seam)."""
    info = json.loads((dataset_root / "meta" / "info.json").read_text())
    shape = info["features"]["observation.state"]["shape"]
    return int(shape[0]) - 1


def _trim_clip(src_mp4: Path, dst: Path, from_ts: float, duration: float) -> None:
    """Seek to episode start, copy full episode (no TRIM_SECONDS cap), re-encode.

    Exact ffmpeg flags from prep_embodied_demo.py::trim_video: -ss BEFORE -i
    (fast input seek), libx264 / crf 23 / preset slow, audio stripped.
    """
    dst.parent.mkdir(parents=True, exist_ok=True)
    _run([
        "ffmpeg", "-y", "-ss", f"{from_ts:.3f}", "-i", str(src_mp4),
        "-t", f"{duration:.3f}",
        "-c:v", "libx264", "-crf", "23", "-preset", "slow", "-an", str(dst),
    ])


def _generate_sprite(clip_mp4: Path, dst_png: Path, duration: float) -> None:
    """One frame per 0.5s tiled into a horizontal filmstrip.

    Tile count is computed from the actual episode duration — prep hardcodes
    TRIM_SECONDS*SPRITE_FPS (=30), which mis-tiles variable-length episodes.
    """
    n_tiles = max(1, math.ceil(duration * SPRITE_FPS))
    _run([
        "ffmpeg", "-y", "-i", str(clip_mp4),
        "-vf", f"fps={SPRITE_FPS},scale={SPRITE_W}:{SPRITE_H},tile={n_tiles}x1",
        "-frames:v", "1", str(dst_png),
    ])


def _extract_proprio(
    dataset_root: Path,
    from_index: int,
    to_index: int,
    channels: list[int],
) -> list:
    """Slice observation.state rows [from_index:to_index] from the combined parquet.

    No max_frames cap (prep caps to TRIM_SECONDS); the full slice survives so the
    proprio length equals the episode length. Single channel -> flat list[float];
    multiple channels -> list[list[float]], one inner list per frame.
    """
    import pyarrow.parquet as pq_lib  # Phase-1 dependency

    pq_path = dataset_root / "data" / "chunk-000" / "file-000.parquet"
    t = pq_lib.read_table(pq_path, columns=["observation.state"])
    state = t["observation.state"].to_pylist()  # list[list[float]]
    sliced = state[from_index:to_index]
    if len(channels) == 1:
        c = channels[0]
        return [float(row[c]) if row else 0.0 for row in sliced]
    return [[float(row[c]) for c in channels] if row else [0.0] * len(channels)
            for row in sliced]


def materialize(
    dataset_root: Path,
    episode_index: int,
    *,
    cache_root: Path,
    camera_key: str | None = None,
    proprio_channels: list[int] | None = None,
) -> BundlePaths:
    """Materialize one episode into cache_root/<dataset_id>/ep<index>/.

    Idempotent: if all four bundle files already exist, return immediately
    without invoking ffmpeg. Camera/channel defaults resolve from the Phase-1
    reader and info.json. Raises RuntimeError if ffmpeg/ffprobe is missing or
    fails.
    """
    dataset_root = Path(dataset_root)
    dataset_id = dataset_root.name
    out_dir = Path(cache_root) / dataset_id / f"ep{episode_index}"
    bundle = BundlePaths(
        clip=out_dir / "clip.mp4",
        proprio=out_dir / "proprio.json",
        sprite=out_dir / "sprite.png",
        meta=out_dir / "episode_meta.json",
    )

    # Idempotent skip — all four present, no work.
    if all(p.exists() for p in (bundle.clip, bundle.proprio, bundle.sprite, bundle.meta)):
        return bundle

    _require("ffmpeg")
    _require("ffprobe")

    ep = get_episode_meta(dataset_root, episode_index)
    camera = camera_key or ep.camera_keys[0]
    channels = proprio_channels or [_default_state_dim(dataset_root)]
    duration = ep.to_timestamp - ep.from_timestamp
    src_mp4 = dataset_root / "videos" / camera / "chunk-000" / "file-000.mp4"

    out_dir.mkdir(parents=True, exist_ok=True)

    _trim_clip(src_mp4, bundle.clip, ep.from_timestamp, duration)
    _generate_sprite(bundle.clip, bundle.sprite, duration)

    proprio = _extract_proprio(
        dataset_root, ep.dataset_from_index, ep.dataset_to_index, channels
    )
    bundle.proprio.write_text(json.dumps(proprio))

    total_frames = _ffprobe_frame_count(bundle.clip)  # authoritative, from the clip
    bundle.meta.write_text(json.dumps({
        "episode_index": episode_index,
        "fps": ep.fps,
        "total_frames": total_frames,
        "dataset_from_index": ep.dataset_from_index,
        "camera": camera,
        "task": ep.task,
    }))

    return bundle
```

**A4. Run — expect pass.**

```
/Users/peter/Downloads/project/projects/backend/.venv/bin/python -m pytest \
  backend/tests/embodied/test_episode_materializer.py -q
```

Expected: `8 passed` (or `8 skipped` if ffmpeg absent on the runner — the module-level `skipif` guards every ffmpeg test).

**A5. Confirm the existing suite is still green.**

```
/Users/peter/Downloads/project/projects/backend/.venv/bin/python -m pytest \
  backend/tests/embodied/ -q
```

Expected: previous count + new tests pass (the 19 pre-existing tests stay green; Phase-1 tests added separately).

**A6. Commit.**

```
git add backend/api/embodied/episode_materializer.py \
        backend/tests/embodied/test_episode_materializer.py
git commit -m "feat(embodied): episode_materializer — ffmpeg clip + proprio + sprite + meta bundle

materialize() reuses prep_embodied_demo's exact ffmpeg/ffprobe invocations,
adapted for full-length episodes (no TRIM_SECONDS cap), variable sprite tiling
(ceil(duration*SPRITE_FPS) not hardcoded 30), full proprio slice (no max_frames
cap), and library semantics (RuntimeError with decoded ffmpeg stderr, not
sys.exit). Episode timing/camera come from the Phase-1 reader; idempotent
skip-if-cached.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task B — verification coverage (already authored in A1)

Task B's required assertions are all encoded in `test_episode_materializer.py` from step A1; no separate file. Mapping to the contract's Task-B checklist:

| Task-B requirement | Test |
|---|---|
| 4 bundle files exist | `test_materialize_writes_four_bundle_files` |
| proprio length == episode length | `test_proprio_length_equals_episode_length` (vs `get_episode_meta(...).length`) |
| episode_meta `total_frames` matches ffprobe | `test_episode_meta_total_frames_matches_ffprobe` (fresh ffprobe call — **never** asserts `total_frames == len(proprio)`; seek/encode boundaries can differ by a frame) |
| idempotent second call is a no-op | `test_idempotent_second_call_is_noop` (compares `st_mtime_ns`, asserts identical `BundlePaths` returned, no rewrite) |
| channel default resolution from info.json | `test_default_camera_and_channel_resolution` (last dim via `info.json["features"]["observation.state"]["shape"]`) |
| camera default resolution | `test_default_camera_and_channel_resolution` (primary = `get_episode_meta(...).camera_keys[0]`) |
| multi-channel shape (no placeholder) | `test_multi_channel_proprio_is_list_of_lists` (`proprio_channels=[0,1]` → `list[list[float]]`) |
| ffmpeg-missing → clear error | `test_missing_ffmpeg_raises_runtimeerror` (patches `shutil.which`, expects `RuntimeError` matching `ffmpeg`) |

No extra commit for Task B — its tests ship in the Task-A commit (TDD: the tests were written first, in A1).

---

**Phase 2 done when:** `pytest backend/tests/embodied/test_episode_materializer.py -q` is all-green with ffmpeg present (all-skipped without), the full `backend/tests/embodied/` suite stays green, and the two divergences-from-prep (full duration, full proprio slice) plus computed sprite tiling are exercised by the synthetic fixture from Phase 1.

## Phase 3 — Dataset/episode routes, static serving, config & ops

**Goal:** Expose the recorded LeRobot dataset(s) to the labeler over HTTP — a dataset/episode registry, an episode bundle endpoint that materializes on demand, static serving of the materialized clips/sprites/proprio, plus CORS-from-env config and a one-command dev runner.

**Architecture:** A new `datasets.py` registry resolves a `dataset_id` (`"demo"` always; `"recorded"` iff `XINGJU_EMBODIED_DATASET_ROOT` is set) to an on-disk root. New read-only routes in `routes.py` list datasets/episodes (via `lerobot_reader.list_episodes` from Phase 1) and serve one episode bundle (via `episode_materializer.materialize` from Phase 2, idempotent). `main.py` mounts the materializer cache and the demo asset dir as `StaticFiles`, and reads its CORS allow-list from `XINGJU_CORS_ORIGINS`. `scripts/dev.sh` boots the static page on :8000 and uvicorn on :8001.

**Tech Stack:** FastAPI, Starlette `StaticFiles`, Pydantic v2, pyarrow (read), ffmpeg/ffprobe (materialize), pytest + `fastapi.testclient.TestClient`.

**Depends on (must be merged first):**
- Phase 1 — `backend/api/embodied/lerobot_reader.py` (`EpisodeMeta`, `list_episodes`, `get_episode_meta`).
- Phase 2 — `backend/api/embodied/episode_materializer.py` (`BundlePaths`, `materialize`) and the synthetic fixture builder `backend/tests/embodied/fixtures.py::build_synthetic_lerobot_dataset`.

**Pre-flight (run once, not a task):** confirm the two dependencies import and `pyarrow` + `ffmpeg` are available. `pyarrow` is NOT yet in `backend/pyproject.toml`; Task A Step 0 adds it.

```bash
backend/.venv/bin/python -c "from api.embodied.lerobot_reader import list_episodes, get_episode_meta, EpisodeMeta; from api.embodied.episode_materializer import materialize, BundlePaths; print('deps ok')"
which ffmpeg ffprobe
```
Expected: `deps ok` and two `/opt/homebrew/bin/...` paths. If the first line raises `ModuleNotFoundError: pyarrow`, finish Task A Step 0 before continuing.

> **How tests run in this phase:** all commands below run **from the `backend/` directory** using the project venv: `cd backend && .venv/bin/python -m pytest …`. Embodied tests need no Postgres — `backend/tests/embodied/conftest.py` overrides the session-scoped `reset_schema` autouse fixture with a no-op. The existing 19 embodied tests in `backend/tests/embodied/test_embodied.py` MUST stay green at every commit.

---

### Task A: `datasets.py` registry (`DatasetInfo`, `list_datasets`, `dataset_root_for`)

**Files:**
- Modify: `backend/pyproject.toml` (add `pyarrow` runtime dep)
- Create: `backend/api/embodied/datasets.py`
- Test: `backend/tests/embodied/test_datasets.py`

- [ ] **Step 0: Add the `pyarrow` runtime dependency and install it**

The reader/materializer this phase calls both import `pyarrow`; it is not yet declared or installed.

Edit `backend/pyproject.toml`, in the `[project] dependencies` list, add the `pyarrow` line:

```toml
dependencies = [
    "fastapi>=0.115",
    "uvicorn[standard]>=0.32",
    "psycopg[binary,pool]>=3.2",
    "pydantic>=2.11",
    "pyarrow>=16",
]
```

Run (from `backend/`):

```bash
.venv/bin/python -m pip install "pyarrow>=16"
.venv/bin/python -c "import pyarrow; print('pyarrow', pyarrow.__version__)"
```

Expected: prints `pyarrow 16.x` (or newer). Then commit:

```bash
git add backend/pyproject.toml
git commit -m "build(embodied): add pyarrow runtime dep for dataset reader"
```

- [ ] **Step 1: Write the failing test**

Create `backend/tests/embodied/test_datasets.py`:

```python
"""Tests for the embodied dataset registry (datasets.py)."""
from __future__ import annotations

import pytest
from fastapi import HTTPException

from api.embodied.datasets import (
    DatasetInfo,
    list_datasets,
    dataset_root_for,
)
from tests.embodied.fixtures import build_synthetic_lerobot_dataset


def test_demo_always_present(monkeypatch):
    monkeypatch.delenv("XINGJU_EMBODIED_DATASET_ROOT", raising=False)
    infos = list_datasets()
    ids = [d.id for d in infos]
    assert "demo" in ids
    demo = next(d for d in infos if d.id == "demo")
    assert isinstance(demo, DatasetInfo)
    assert demo.kind == "demo"


def test_recorded_absent_without_env(monkeypatch):
    monkeypatch.delenv("XINGJU_EMBODIED_DATASET_ROOT", raising=False)
    ids = [d.id for d in list_datasets()]
    assert "recorded" not in ids


def test_recorded_present_with_env(tmp_path, monkeypatch):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(root))
    infos = list_datasets()
    rec = next((d for d in infos if d.id == "recorded"), None)
    assert rec is not None
    assert rec.kind == "lerobot"
    assert rec.episode_count == 2


def test_dataset_root_for_demo_is_builtin_assets(monkeypatch):
    monkeypatch.delenv("XINGJU_EMBODIED_DATASET_ROOT", raising=False)
    root = dataset_root_for("demo")
    assert root.name == "embodied"
    assert root.parent.name == "assets"


def test_dataset_root_for_recorded(tmp_path, monkeypatch):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=1, fps=10)
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(root))
    assert dataset_root_for("recorded") == root


def test_dataset_root_for_unknown_raises_404(monkeypatch):
    monkeypatch.delenv("XINGJU_EMBODIED_DATASET_ROOT", raising=False)
    with pytest.raises(HTTPException) as exc:
        dataset_root_for("nope")
    assert exc.value.status_code == 404
```

- [ ] **Step 2: Run test to verify it fails**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_datasets.py -v
```

Expected: collection/import error — `ModuleNotFoundError: No module named 'api.embodied.datasets'`.

- [ ] **Step 3: Write minimal implementation**

Create `backend/api/embodied/datasets.py`:

```python
"""Embodied dataset registry.

Resolves a stable ``dataset_id`` (used in URLs and persisted with each
annotation row) to an on-disk dataset root, and lists the datasets the
labeler may open.

- ``"demo"`` is always present and maps to the built-in trimmed DROID clip
  shipped under ``assets/embodied/`` (kind ``"demo"``, single episode).
- ``"recorded"`` appears iff ``XINGJU_EMBODIED_DATASET_ROOT`` points at a
  recorded LeRobotDataset root (kind ``"lerobot"``); its episode count comes
  from the per-episode meta parquet via the Phase-1 reader.

Unknown ids raise ``HTTPException(404)`` so route handlers can let it bubble.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException

from .lerobot_reader import list_episodes


# Built-in demo asset dir (assets/embodied), resolved relative to this file:
# backend/api/embodied/datasets.py -> parents[3] == repo root.
_REPO_ROOT = Path(__file__).resolve().parents[3]
DEMO_ROOT = _REPO_ROOT / "assets" / "embodied"


@dataclass(frozen=True)
class DatasetInfo:
    id: str
    label: str
    kind: str  # "demo" | "lerobot"
    episode_count: int


def _recorded_root() -> Path | None:
    raw = os.environ.get("XINGJU_EMBODIED_DATASET_ROOT")
    if not raw:
        return None
    return Path(raw)


def list_datasets() -> list[DatasetInfo]:
    infos = [
        DatasetInfo(id="demo", label="Demo (DROID clip)", kind="demo", episode_count=1),
    ]
    root = _recorded_root()
    if root is not None:
        infos.append(
            DatasetInfo(
                id="recorded",
                label="Recorded dataset",
                kind="lerobot",
                episode_count=len(list_episodes(root)),
            )
        )
    return infos


def dataset_root_for(dataset_id: str) -> Path:
    if dataset_id == "demo":
        return DEMO_ROOT
    if dataset_id == "recorded":
        root = _recorded_root()
        if root is not None:
            return root
    raise HTTPException(status_code=404, detail=f"unknown dataset_id: {dataset_id}")
```

- [ ] **Step 4: Run test to verify it passes**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_datasets.py -v
```

Expected: 6 passed.

- [ ] **Step 5: Verify the existing suite stays green**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_datasets.py tests/embodied/test_embodied.py -q
```

Expected: `25 passed` (the 6 new `test_datasets.py` + the original 19 `test_embodied.py`; do not assert a full-suite total since Phase 1/2 add their own tests under `tests/embodied/`).

- [ ] **Step 6: Commit**

```bash
git add backend/api/embodied/datasets.py backend/tests/embodied/test_datasets.py
git commit -m "feat(embodied): dataset registry (demo always, recorded iff env set)"
```

---

### Task B: dataset/episode routes + static serving

Three read-only GET routes plus the StaticFiles mounts. The bundle route materializes on demand (idempotent via Phase 2) and returns URLs that resolve against the cache mount.

**Files:**
- Modify: `backend/api/embodied/routes.py`
- Modify: `backend/api/main.py` (StaticFiles mounts)
- Test: `backend/tests/embodied/test_dataset_routes.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/embodied/test_dataset_routes.py`:

```python
"""Tests for GET /datasets, /datasets/{id}/episodes, /datasets/{id}/episodes/{ix}."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient

from api.embodied.routes import router
from tests.embodied.fixtures import build_synthetic_lerobot_dataset


@pytest.fixture
def recorded_client(tmp_path, monkeypatch):
    """App with the embodied router + cache static mount, env pointed at a
    synthetic recorded dataset. Mirrors the wiring main.py performs."""
    ds_root = build_synthetic_lerobot_dataset(tmp_path / "ds", n_episodes=2, fps=10)
    cache_root = tmp_path / "cache"
    cache_root.mkdir()
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(ds_root))
    monkeypatch.setenv("XINGJU_EMBODIED_CACHE_ROOT", str(cache_root))
    monkeypatch.setenv("XINGJU_EMBODIED_DATA_ROOT", str(tmp_path / "ann"))

    app = FastAPI()
    app.include_router(router)
    app.mount(
        "/embodied-cache",
        StaticFiles(directory=str(cache_root), check_dir=False),
        name="embodied-cache",
    )
    return TestClient(app), ds_root, cache_root


def test_list_datasets_includes_demo_and_recorded(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets")
    assert r.status_code == 200, r.text
    ids = [d["id"] for d in r.json()]
    assert "demo" in ids
    assert "recorded" in ids


def test_list_episodes_for_recorded(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets/recorded/episodes")
    assert r.status_code == 200, r.text
    eps = r.json()
    assert len(eps) == 2
    ep0 = eps[0]
    assert ep0["episode_index"] == 0
    assert "task" in ep0 and "length" in ep0 and "fps" in ep0
    assert ep0["has_annotations"] is False


def test_list_episodes_unknown_dataset_404(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets/bogus/episodes")
    assert r.status_code == 404


def test_get_episode_bundle_materializes(recorded_client):
    client, _, cache_root = recorded_client
    r = client.get("/api/embodied/datasets/recorded/episodes/0")
    assert r.status_code == 200, r.text
    body = r.json()
    # Bundle URLs point at the cache static mount.
    for key in ("video_url", "sprite_url", "proprio_url"):
        assert body[key].startswith("/embodied-cache/"), body[key]
    assert body["meta"]["episode_index"] == 0
    assert body["meta"]["fps"] == 10
    # gold is null when no _gold file exists.
    assert body["gold"] is None
    # The static file the URL names actually exists on disk now.
    rel = body["video_url"][len("/embodied-cache/"):]
    assert (cache_root / rel).exists()


def test_get_episode_bundle_is_idempotent(recorded_client):
    client, _, _ = recorded_client
    r1 = client.get("/api/embodied/datasets/recorded/episodes/0")
    r2 = client.get("/api/embodied/datasets/recorded/episodes/0")
    assert r1.status_code == 200 and r2.status_code == 200
    assert r1.json()["video_url"] == r2.json()["video_url"]


def test_get_episode_bundle_serves_via_static_mount(recorded_client):
    client, _, _ = recorded_client
    body = client.get("/api/embodied/datasets/recorded/episodes/0").json()
    # The clip is fetchable through the mounted static route.
    vr = client.get(body["video_url"])
    assert vr.status_code == 200
    assert int(vr.headers["content-length"]) > 0


def test_get_episode_bundle_gold_loaded_when_present(recorded_client):
    client, ds_root, _ = recorded_client
    gold_dir = ds_root / "meta" / "annotations" / "_gold"
    gold_dir.mkdir(parents=True, exist_ok=True)
    gold_line = (
        '{"annotator_id":"00000000-0000-0000-0000-000000000000",'
        '"episode_index":0,"start_frame":0,"end_frame":3,"skill_id":"reach"}\n'
    )
    (gold_dir / "subtask_segments.v1.jsonl").write_text(gold_line)
    body = client.get("/api/embodied/datasets/recorded/episodes/0").json()
    assert body["gold"] is not None
    assert len(body["gold"]) == 1
    assert body["gold"][0]["skill_id"] == "reach"


def test_get_episode_bundle_unknown_dataset_404(recorded_client):
    client, _, _ = recorded_client
    r = client.get("/api/embodied/datasets/bogus/episodes/0")
    assert r.status_code == 404


@pytest.fixture
def demo_client(tmp_path, monkeypatch):
    """App with the embodied router + the /embodied-assets mount pointing at the
    real built-in demo dir. No recorded dataset env — exercises the zero-config
    demo default, which is served off assets/embodied, NOT the reader."""
    from pathlib import Path

    monkeypatch.delenv("XINGJU_EMBODIED_DATASET_ROOT", raising=False)
    monkeypatch.setenv("XINGJU_EMBODIED_CACHE_ROOT", str(tmp_path / "cache"))
    monkeypatch.setenv("XINGJU_EMBODIED_DATA_ROOT", str(tmp_path / "ann"))
    # assets/embodied resolves from this test file: tests/embodied/ -> parents[2].
    demo_dir = Path(__file__).resolve().parents[2] / "assets" / "embodied"

    app = FastAPI()
    app.include_router(router)
    app.mount(
        "/embodied-assets",
        StaticFiles(directory=str(demo_dir), check_dir=False),
        name="embodied-assets",
    )
    return TestClient(app)


def test_demo_episode_list_is_single_episode(demo_client):
    r = demo_client.get("/api/embodied/datasets/demo/episodes")
    assert r.status_code == 200, r.text
    eps = r.json()
    assert len(eps) == 1
    assert eps[0]["episode_index"] == 0
    assert eps[0]["fps"] == 15  # from assets/embodied/episode_meta.json
    assert eps[0]["length"] == 167


def test_demo_episode_bundle_served_from_assets(demo_client):
    r = demo_client.get("/api/embodied/datasets/demo/episodes/0")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["video_url"] == "/embodied-assets/demo_episode.mp4"
    assert body["sprite_url"] == "/embodied-assets/sprite.png"
    assert body["proprio_url"] == "/embodied-assets/demo_episode.gripper.json"
    assert body["meta"]["episode_index"] == 0
    assert body["meta"]["total_frames"] == 167
    # demo gold is the legacy JSON array shape (no annotator_id).
    assert isinstance(body["gold"], list) and len(body["gold"]) == 3
    assert body["gold"][0]["skill_id"] == "reach"
    # The video is actually fetchable through the mounted static route.
    vr = demo_client.get(body["video_url"])
    assert vr.status_code == 200
    assert int(vr.headers["content-length"]) > 0


def test_demo_episode_out_of_range_404(demo_client):
    r = demo_client.get("/api/embodied/datasets/demo/episodes/1")
    assert r.status_code == 404
```

- [ ] **Step 2: Run test to verify it fails**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_dataset_routes.py -v
```

Expected: every test fails with `404` / `assert 404 == 200` because the new routes do not exist yet (the router currently only defines `/segments`).

- [ ] **Step 3: Add the three routes to `routes.py`**

In `backend/api/embodied/routes.py`, add imports at the top of the import block (after the existing `from fastapi import …` line, keep that line and add the second one):

```python
from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import JSONResponse
```

Add these imports below the existing `from .schema import SubtaskSegment` line:

```python
from .datasets import DatasetInfo, list_datasets, dataset_root_for
from .lerobot_reader import list_episodes
from .episode_materializer import materialize
```

Add a cache-root helper next to `_data_root` (immediately after the `_data_root` function defined at the top of the module):

```python
def _cache_root() -> Path:
    return Path(os.environ.get(
        "XINGJU_EMBODIED_CACHE_ROOT",
        Path(__file__).resolve().parents[2] / "data" / "embodied_cache",
    ))


def _cache_url(bundle_file: Path, cache_root: Path) -> str:
    # Build the /embodied-cache URL for one materialized file WITHOUT assuming
    # the materializer's internal cache-slug scheme. The bundle's clip/sprite/
    # proprio all live under cache_root/<...>/ep<ix>/; we just make the file
    # path relative to cache_root and prefix the static mount. This stays
    # correct even if Phase 2 changes how it names <dataset_id>.
    rel = bundle_file.resolve().relative_to(cache_root.resolve())
    return "/embodied-cache/" + rel.as_posix()


def _load_gold(dataset_root: Path, episode_index: int) -> list[dict] | None:
    """Return gold segments for one episode, or None when no _gold file exists.

    Gold lives at <root>/meta/annotations/_gold/subtask_segments.v1.jsonl
    (fork-native, all episodes in one file). Filter to this episode_index.
    Tolerate malformed lines the same way GET /segments does — skip, don't 500.
    """
    path = dataset_root / "meta" / "annotations" / "_gold" / "subtask_segments.v1.jsonl"
    if not path.exists():
        return None
    out: list[dict] = []
    with path.open() as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                seg = SubtaskSegment.model_validate_json(line)
            except ValidationError as exc:
                logger.warning("dropping malformed gold line in %s: %s", path, exc)
                continue
            if seg.episode_index == episode_index:
                out.append(seg.model_dump(mode="json"))
    return out


def _has_annotations(dataset_root: Path, episode_index: int) -> bool:
    """True iff any annotator (excluding _gold) has a segment for this episode."""
    ann_dir = dataset_root / "meta" / "annotations"
    if not ann_dir.is_dir():
        return False
    for sub in ann_dir.iterdir():
        if not sub.is_dir() or sub.name == "_gold":
            continue
        f = sub / "subtask_segments.v1.jsonl"
        if not f.exists():
            continue
        with f.open() as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    seg = SubtaskSegment.model_validate_json(line)
                except ValidationError:
                    continue
                if seg.episode_index == episode_index:
                    return True
    return False


# --- Demo dataset ---------------------------------------------------------
# The built-in "demo" dataset is NOT a recorded LeRobotDataset: assets/embodied
# is prep_embodied_demo.py's OUTPUT (demo_episode.mp4, sprite.png,
# demo_episode.gripper.json, episode_meta.json, gold_segments.json) and has no
# meta/info.json or meta/episodes/*.parquet for the reader/materializer to read.
# So the demo path is served directly off those files via the /embodied-assets
# static mount, bypassing list_episodes/materialize entirely.

def _demo_meta() -> dict:
    return json.loads((DEMO_ROOT / "episode_meta.json").read_text())


def _demo_gold() -> list[dict]:
    # assets/embodied/gold_segments.json is a JSON ARRAY of
    # {start_frame,end_frame,skill_id,instruction_text} — the legacy demo shape,
    # not annotator JSONL. Returned as-is for the labeler's gold overlay.
    return json.loads((DEMO_ROOT / "gold_segments.json").read_text())


def _demo_episode_summary() -> dict:
    meta = _demo_meta()
    return {
        "episode_index": meta.get("episode_index", 0),
        "task": meta.get("task", ""),
        "length": meta.get("total_frames", 0),
        "fps": meta.get("fps", 0),
        "has_annotations": False,
    }


def _demo_bundle() -> dict:
    meta = _demo_meta()
    return {
        "video_url": "/embodied-assets/demo_episode.mp4",
        "sprite_url": "/embodied-assets/sprite.png",
        "proprio_url": "/embodied-assets/demo_episode.gripper.json",
        "meta": meta,
        "gold": _demo_gold(),
    }
```

Update the `from .datasets import …` line (added in Step 3 above) to also import
`DEMO_ROOT`, so the demo helpers can reach the built-in asset dir:

```python
from .datasets import DEMO_ROOT, DatasetInfo, list_datasets, dataset_root_for
```

Add the three routes at the end of the file (after `get_segments`):

```python
@router.get("/datasets", response_model=list[DatasetInfo])
def get_datasets() -> list[DatasetInfo]:
    return list_datasets()


@router.get("/datasets/{dataset_id}/episodes")
def get_dataset_episodes(dataset_id: str) -> list[dict]:
    if dataset_id == "demo":
        # Zero-config default: served directly from assets/embodied, not the reader.
        return [_demo_episode_summary()]
    root = dataset_root_for(dataset_id)  # raises HTTPException(404) on unknown id
    out: list[dict] = []
    for ep in list_episodes(root):
        out.append({
            "episode_index": ep.episode_index,
            "task": ep.task,
            "length": ep.length,
            "fps": ep.fps,
            "has_annotations": _has_annotations(root, ep.episode_index),
        })
    return out


@router.get("/datasets/{dataset_id}/episodes/{episode_index}")
def get_dataset_episode(dataset_id: str, episode_index: int) -> JSONResponse:
    if dataset_id == "demo":
        # The demo has exactly one episode (index 0); reject anything else 404.
        if episode_index != 0:
            raise HTTPException(status_code=404, detail="demo has only episode 0")
        return JSONResponse(_demo_bundle())
    root = dataset_root_for(dataset_id)  # raises HTTPException(404) on unknown id
    cache_root = _cache_root()
    bundle = materialize(root, episode_index, cache_root=cache_root)
    meta = json.loads(bundle.meta.read_text())
    return JSONResponse({
        "video_url": _cache_url(bundle.clip, cache_root),
        "sprite_url": _cache_url(bundle.sprite, cache_root),
        "proprio_url": _cache_url(bundle.proprio, cache_root),
        "meta": meta,
        "gold": _load_gold(root, episode_index),
    })
```

Add the `json` import to the import block at the top (it is not currently imported):

```python
import json
import logging
import os
```

- [ ] **Step 4: Mount the static dirs in `main.py`**

In `backend/api/main.py`, add imports below the existing `from fastapi.middleware.cors import CORSMiddleware` line:

```python
import os
from pathlib import Path

from fastapi.staticfiles import StaticFiles
```

Immediately after `app.include_router(embodied_router)`, add the two mounts:

```python
# Static serving for the embodied labeler:
#  - /embodied-cache : materialized episode bundles (clip.mp4, sprite.png,
#    proprio.json, episode_meta.json) under XINGJU_EMBODIED_CACHE_ROOT.
#  - /embodied-assets : the built-in demo clip shipped in assets/embodied.
# check_dir=False so the cache dir can be created lazily by the first
# materialize() call without crashing app startup.
_cache_dir = os.environ.get(
    "XINGJU_EMBODIED_CACHE_ROOT",
    str(Path(__file__).resolve().parents[1] / "data" / "embodied_cache"),
)
_demo_dir = Path(__file__).resolve().parents[2] / "assets" / "embodied"
app.mount(
    "/embodied-cache",
    StaticFiles(directory=_cache_dir, check_dir=False),
    name="embodied-cache",
)
app.mount(
    "/embodied-assets",
    StaticFiles(directory=str(_demo_dir), check_dir=False),
    name="embodied-assets",
)
```

- [ ] **Step 5: Run the new tests to verify they pass**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_dataset_routes.py -v
```

Expected: 11 passed (7 recorded + 3 demo + 1 unknown-404).

- [ ] **Step 6: Verify main.py still imports and the whole embodied suite is green**

Run (from `backend/`):

```bash
.venv/bin/python -c "from api.main import app; print('app ok', len(app.routes))"
.venv/bin/python -m pytest tests/embodied/ -q
```

Expected: `app ok <N>` (no import error), then the suite is green — the original 19 `test_embodied.py` tests, the 6 from `test_datasets.py`, and these 11 all pass. Do NOT assert a hard total: Phase 1 and Phase 2 also add tests under `tests/embodied/`, so the grand total depends on what is merged. Confirm instead that `test_dataset_routes.py` shows 11 passed and nothing in `test_embodied.py` regressed:

```bash
.venv/bin/python -m pytest tests/embodied/test_embodied.py -q
```

Expected: `19 passed`.

- [ ] **Step 7: Commit**

```bash
git add backend/api/embodied/routes.py backend/api/main.py backend/tests/embodied/test_dataset_routes.py
git commit -m "feat(embodied): dataset/episode routes + static cache/asset mounts"
```

---

### Task C: ops — CORS from env, `dev.sh`, README

**Files:**
- Modify: `backend/api/main.py` (CORS allow-list from `XINGJU_CORS_ORIGINS`)
- Test: `backend/tests/embodied/test_cors_config.py`
- Create: `scripts/dev.sh`
- Create: `README.md` (repo root — none exists yet)

- [ ] **Step 1: Write the failing CORS test**

Create `backend/tests/embodied/test_cors_config.py`:

```python
"""CORS allow-list is read from XINGJU_CORS_ORIGINS (comma-split)."""
from __future__ import annotations

import importlib


def _build_app(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("XINGJU_CORS_ORIGINS", raising=False)
    else:
        monkeypatch.setenv("XINGJU_CORS_ORIGINS", value)
    import api.main as main
    importlib.reload(main)  # re-evaluate module-level CORS wiring under new env
    return main


def test_default_origins_when_env_unset(monkeypatch):
    main = _build_app(monkeypatch, None)
    assert main.CORS_ORIGINS == [
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5500",
        "http://localhost:5500",
    ]


def test_origins_from_env_comma_split(monkeypatch):
    main = _build_app(monkeypatch, "https://a.example, https://b.example ,https://c.example")
    assert main.CORS_ORIGINS == [
        "https://a.example",
        "https://b.example",
        "https://c.example",
    ]


def test_empty_env_falls_back_to_default(monkeypatch):
    main = _build_app(monkeypatch, "   ")
    assert main.CORS_ORIGINS[0].startswith("http://127.0.0.1:8000")
```

- [ ] **Step 2: Run test to verify it fails**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_cors_config.py -v
```

Expected: fails with `AttributeError: module 'api.main' has no attribute 'CORS_ORIGINS'`.

- [ ] **Step 3: Read CORS from env in `main.py`**

In `backend/api/main.py`, replace the hardcoded `allow_origins=[...]` list in the `add_middleware` call with a module-level `CORS_ORIGINS` derived from the env var. First, above the `app = FastAPI(...)` block, add:

```python
_DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
]


def _cors_origins() -> list[str]:
    raw = os.environ.get("XINGJU_CORS_ORIGINS", "")
    parsed = [o.strip() for o in raw.split(",") if o.strip()]
    return parsed or _DEFAULT_CORS_ORIGINS


CORS_ORIGINS = _cors_origins()
```

Then change the middleware call from:

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5500",
        "http://localhost:5500",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
```

to:

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
```

(`import os` was already added in Task B Step 4. If Task C is executed standalone, ensure `import os` is present at the top of `main.py`.)

- [ ] **Step 4: Run test to verify it passes**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_cors_config.py -v
```

Expected: 3 passed.

- [ ] **Step 5: Create `scripts/dev.sh`**

Create `scripts/dev.sh`:

```bash
#!/usr/bin/env bash
# Dev runner: static page on :8000, backend uvicorn on :8001.
#
# Usage:  ./scripts/dev.sh
# Env (optional):
#   XINGJU_EMBODIED_DATASET_ROOT  recorded LeRobotDataset root (enables "recorded")
#   XINGJU_EMBODIED_CACHE_ROOT    materializer cache (default backend/data/embodied_cache)
#   XINGJU_CORS_ORIGINS           comma-split CORS allow-list (default localhost)
#
# Ctrl-C stops both servers.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_PY="$ROOT/backend/.venv/bin/python"

if [ ! -x "$VENV_PY" ]; then
  echo "ERROR: $VENV_PY not found. Create it with:" >&2
  echo "  python3 -m venv backend/.venv && backend/.venv/bin/pip install -e 'backend[dev]'" >&2
  exit 1
fi

cleanup() {
  trap - INT TERM EXIT
  [ -n "${STATIC_PID:-}" ] && kill "$STATIC_PID" 2>/dev/null || true
  [ -n "${API_PID:-}" ] && kill "$API_PID" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "[dev] static page  -> http://127.0.0.1:8000/embodied.html"
( cd "$ROOT" && "$VENV_PY" -m http.server 8000 ) &
STATIC_PID=$!

echo "[dev] backend API  -> http://127.0.0.1:8001 (uvicorn, reload)"
( cd "$ROOT/backend" && "$VENV_PY" -m uvicorn api.main:app --port 8001 --reload ) &
API_PID=$!

wait
```

Make it executable and smoke-check the shebang/syntax:

```bash
chmod +x scripts/dev.sh
bash -n scripts/dev.sh && echo "dev.sh syntax ok"
```

Expected: `dev.sh syntax ok`.

- [ ] **Step 6: Create the `README.md` "Running locally" block**

No root `README.md` exists. Create `README.md` at the repo root:

````markdown
# Xingju — embodied-AI sub-task labeler

A browser labeler for marking sub-task time-segments on recorded
[LeRobot](https://github.com/huggingface/lerobot) episodes, plus a FastAPI
backend that reads a recorded dataset, materializes per-episode bundles
(clip + sprite + proprio), and persists per-annotator segment JSONL.

## Running locally

Prerequisites: Python 3.11+, `ffmpeg`/`ffprobe` on `PATH` (`brew install ffmpeg`).

One-time setup:

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -e 'backend[dev]'
```

Start both servers (static page on :8000, API on :8001):

```bash
./scripts/dev.sh
```

Open the labeler at <http://127.0.0.1:8000/embodied.html>. With no extra config
it loads the built-in demo episode (`?dataset=demo&episode=0`).

To label a recorded dataset, point the backend at its root and (optionally) widen
CORS, then restart `dev.sh`:

```bash
export XINGJU_EMBODIED_DATASET_ROOT=/path/to/recorded/lerobot/dataset
export XINGJU_EMBODIED_CACHE_ROOT=backend/data/embodied_cache   # optional, this is the default
export XINGJU_CORS_ORIGINS=http://127.0.0.1:8000,http://localhost:8000  # optional
```

The recorded dataset then appears in the episode picker as **recorded**; open it
via `?dataset=recorded&episode=<n>`.

### Tests

```bash
cd backend && .venv/bin/python -m pytest tests/embodied/ -q
```
````

> Note: the README fenced block above intentionally closes with a 4-backtick fence so the nested triple-backtick shell blocks render. When you create the file, write standard triple-backtick fences inside it — the 4-backtick fence is only an artifact of embedding the file in this plan.

- [ ] **Step 7: Verify the full embodied suite is green**

Run (from `backend/`):

```bash
.venv/bin/python -m pytest tests/embodied/test_cors_config.py tests/embodied/test_dataset_routes.py tests/embodied/test_datasets.py tests/embodied/test_embodied.py -q
.venv/bin/python -c "from api.main import app; print('app ok')"
```

Expected: `39 passed` (3 CORS + 11 routes + 6 datasets + 19 original) and `app ok`. The broader `pytest tests/embodied/ -q` will report a higher total once Phase 1/2 tests are merged alongside — that is expected; what matters is none of these four files regress.

- [ ] **Step 8: Commit**

```bash
git add backend/api/main.py backend/tests/embodied/test_cors_config.py scripts/dev.sh README.md
git commit -m "feat(embodied): CORS-from-env, dev.sh runner, README running-locally"
```

---

### Phase 3 exit criteria (checkable)

- [ ] `cd backend && .venv/bin/python -m pytest tests/embodied/test_cors_config.py tests/embodied/test_dataset_routes.py tests/embodied/test_datasets.py tests/embodied/test_embodied.py -q` → `39 passed`; the original 19 `test_embodied.py` still green. (Full `tests/embodied/ -q` total is higher once Phase 1/2 tests are merged — not asserted here.)
- [ ] `GET /api/embodied/datasets` returns `demo` always; `recorded` iff `XINGJU_EMBODIED_DATASET_ROOT` set.
- [ ] `GET /api/embodied/datasets/demo/episodes/0` works with NO env set (zero-config default) and returns URLs under `/embodied-assets/...` from `assets/embodied`, NOT via the reader/materializer.
- [ ] `GET /api/embodied/datasets/recorded/episodes/0` materializes the bundle (idempotent), returns `video_url`/`sprite_url`/`proprio_url` under `/embodied-cache/...`, `meta` with authoritative `fps`/`episode_index`, and `gold` (segments list or `null`).
- [ ] Unknown `dataset_id` → 404 on both episode routes.
- [ ] `main.py` CORS allow-list comes from `XINGJU_CORS_ORIGINS` (comma-split), defaulting to the four localhost origins; static mounts `/embodied-cache` and `/embodied-assets` are live.
- [ ] `./scripts/dev.sh` boots static :8000 + uvicorn :8001 from `backend/.venv`; `README.md` "Running locally" documents the env vars.

## Phase 4 — Annotation round-trip + schema unification

**Goal:** make labeler persistence fork-native and lossless. A labeler POST writes JSONL the fork's own `lerobot.annotations.io.read_segments` reads back identically, including `success` and `episode_index`. Multiple episodes from one annotator coexist in one file; re-POSTing an episode replaces only that episode's rows; out-of-range frames are rejected.

**Assumes from earlier phases (do NOT rebuild here):**
- `backend/api/embodied/lerobot_reader.py::get_episode_meta(dataset_root, episode_index) -> EpisodeMeta` (has `.length`).
- `backend/api/embodied/datasets.py::dataset_root_for(dataset_id) -> Path` (demo → `assets/embodied`; recorded → `XINGJU_EMBODIED_DATASET_ROOT`; unknown → HTTPException 404).
- `backend/tests/embodied/fixtures.py::build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)` → a real LeRobot root where `get_episode_meta` resolves.

**Locked decisions (evidence-backed):**
- Demo is a *bundle* (`assets/embodied/episode_meta.json`, no `meta/info.json` / `meta/episodes/*.parquet`), so `get_episode_meta` cannot serve it. Therefore **bound-checking is skipped for demo** (kind `demo`); only datasets where `get_episode_meta` resolves are bounded. This keeps `test_full_replace_overwrites` (which POSTs `end_frame=200`) green with only a key rename — no frame migration, no contract deviation.
- Annotations for demo persist to a **write-root** `XINGJU_EMBODIED_DATA_ROOT/demo` (NOT `dataset_root_for("demo")`=`assets/embodied`, which is read-only source-controlled assets). Only demo diverges; recorded uses `dataset_root_for(id)` directly.
- The 19 existing tests only exercise the demo fallback. Tasks B/C/D therefore run on the **synthetic** root so the fork-native layout is actually tested; a small demo test proves the fallback special-case.
- `SegmentsRequest` replaces `episode_id` with `dataset_id` (path/write-root key) **and** `episode_index:int` (RMW routing key) — the RMW spec is "drop rows where `episode_index == req.episode_index`", which is attribute access, hence a field.
- `end_frame` is exclusive: reject strictly `end_frame > length`; `end_frame == length` is valid.
- Fork import: backend venv has no installed `lerobot`, but the `annotations` submodule has no heavy deps and imports via `sys.path.insert(0, '/Users/peter/Downloads/project/lerobot-trajectory-qc/src')`. Task D uses this deterministically (never `importorskip` — the parity test is the deliverable; a silent skip is a Rule 12 violation).

**Open decision (flag, do NOT enforce):** whether to reject a posted segment whose own `seg.episode_index` differs from `req.episode_index`. Contract assumes they match; left unenforced in this phase.

---

### Task A — add `success` to the FORK schema (TDD)

**A1. Write a failing fork test** that `read_segments` preserves `success`.
File: `/Users/peter/Downloads/project/lerobot-trajectory-qc/tests/test_annotations_io.py` — append:

```python
def test_write_then_read_preserves_success(tmp_path: Path):
    annotator_id = uuid4()
    segs = [
        SubtaskSegment(annotator_id=annotator_id, episode_index=0,
                       start_frame=0, end_frame=50, skill_id="reach", success=True),
        SubtaskSegment(annotator_id=annotator_id, episode_index=0,
                       start_frame=50, end_frame=100, skill_id="grasp", success=False),
        SubtaskSegment(annotator_id=annotator_id, episode_index=0,
                       start_frame=100, end_frame=120, skill_id="idle"),  # success defaults None
    ]
    path = tmp_path / "subtask_segments.v1.jsonl"
    write_segments(path, segs)
    loaded = read_segments(path)
    assert loaded == segs
    assert [s.success for s in loaded] == [True, False, None]
```

**A2. Run — expect fail** (fork schema has no `success`, so the constructor rejects the kwarg):
```
cd /Users/peter/Downloads/project/lerobot-trajectory-qc && .venv/bin/python -m pytest tests/test_annotations_io.py -q
```
Expected: `TypeError`/`ValidationError` on the `success=` kwarg → test errors/fails.

**A3. Implement** — add the field to the fork schema.
File: `/Users/peter/Downloads/project/lerobot-trajectory-qc/src/lerobot/annotations/schema.py`. After the `schema_version: int = 1` line, add:
```python
    success: bool | None = None
```
(No validator change — `_check_frame_order` is unaffected.)

**A4. Run — expect pass:**
```
cd /Users/peter/Downloads/project/lerobot-trajectory-qc && .venv/bin/python -m pytest tests/test_annotations_io.py tests/test_annotations_schema.py -q
```
Expected: all green (4 prior io tests + 1 new + 4 schema tests).

**A5. Commit** (in fork repo):
```
cd /Users/peter/Downloads/project/lerobot-trajectory-qc && git add src/lerobot/annotations/schema.py tests/test_annotations_io.py && git commit -m "feat(annotations): add nullable success field to SubtaskSegment

Unifies the fork schema with the embodied labeler so read_segments
round-trips the annotator's success flag.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task B — `dataset_id` + `episode_index` request, fork-native RMW persistence (TDD)

**B1. Write failing tests** for multi-episode preservation + per-episode replace.
File: `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_embodied.py`.

First add the synthetic-root fixture (top of file's fixture block, after the `client` fixture):
```python
@pytest.fixture
def synth_root(tmp_path, monkeypatch):
    """A real LeRobot dataset root registered as id='recorded' so the
    fork-native annotation path (NOT the demo fallback) is exercised."""
    from tests.embodied.fixtures import build_synthetic_lerobot_dataset
    root = build_synthetic_lerobot_dataset(tmp_path / "rec", n_episodes=2, fps=10)
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(root))
    return root
```

Then a new test class:
```python
class TestForkNativePersistence:
    def _post(self, client, ann, episode_index, segs):
        return client.post("/api/embodied/segments", json={
            "dataset_id": "recorded",
            "episode_index": episode_index,
            "annotator_id": ann,
            "segments": segs,
        }, headers=_auth(ann))

    def test_two_episodes_share_one_file_with_correct_index(self, client, synth_root):
        ann = str(uuid4())
        r0 = self._post(client, ann, 0, [
            {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
             "end_frame": 5, "skill_id": "reach"}])
        assert r0.status_code == 200, r0.text
        r1 = self._post(client, ann, 1, [
            {"annotator_id": ann, "episode_index": 1, "start_frame": 0,
             "end_frame": 5, "skill_id": "place"}])
        assert r1.status_code == 200, r1.text

        # One fork-native file at <root>/meta/annotations/<ann>/...
        out = synth_root / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"
        assert out.exists()
        rows = [json.loads(l) for l in out.read_text().strip().split("\n")]
        assert len(rows) == 2
        by_idx = {r["episode_index"]: r["skill_id"] for r in rows}
        assert by_idx == {0: "reach", 1: "place"}

    def test_repost_replaces_only_that_episode(self, client, synth_root):
        ann = str(uuid4())
        self._post(client, ann, 0, [
            {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
             "end_frame": 5, "skill_id": "reach"}])
        self._post(client, ann, 1, [
            {"annotator_id": ann, "episode_index": 1, "start_frame": 0,
             "end_frame": 5, "skill_id": "place"}])
        # Re-POST ep0 with different content; ep1 must be untouched.
        self._post(client, ann, 0, [
            {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
             "end_frame": 8, "skill_id": "grasp"}])
        out = synth_root / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"
        rows = [json.loads(l) for l in out.read_text().strip().split("\n")]
        by_idx = {r["episode_index"]: (r["skill_id"], r["end_frame"]) for r in rows}
        assert by_idx == {0: ("grasp", 8), 1: ("place", 5)}

    def test_get_filters_to_requested_episode(self, client, synth_root):
        ann = str(uuid4())
        self._post(client, ann, 0, [
            {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
             "end_frame": 5, "skill_id": "reach"}])
        self._post(client, ann, 1, [
            {"annotator_id": ann, "episode_index": 1, "start_frame": 0,
             "end_frame": 5, "skill_id": "place"}])
        r = client.get(
            f"/api/embodied/segments?dataset_id=recorded&episode_index=1&annotator_id={ann}",
            headers=_auth(ann))
        assert r.status_code == 200, r.text
        got = r.json()
        assert len(got) == 1 and got[0]["skill_id"] == "place"
```

**B2. Migrate the existing 19 tests to the new key (mechanical rename, not a rewrite).**
In `test_embodied.py`, in every existing `TestPostSegments`/`TestGetSegments` body and assertion:
- request body: replace `"episode_id": "demo_episode"` → `"dataset_id": "demo", "episode_index": 0`.
- GET query: replace `episode_id=demo_episode` → `dataset_id=demo&episode_index=0`.
- on-disk path assertions: replace `tmp_path / "demo_episode" / "meta" / ...` → `tmp_path / "demo" / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"` (demo fallback now writes under `XINGJU_EMBODIED_DATA_ROOT/demo`, single file).
- the two path-traversal tests: rename the offending field `"episode_id": "../../etc/pwn"` → `"dataset_id": "../../etc/pwn"` (POST) and `dataset_id=../../etc/pwn` (GET); they must still assert `422` (the regex pattern guard moves onto `dataset_id`).
- `test_get_skips_legacy_degenerate_segments`: write the hand-crafted JSONL to the new demo fallback file `tmp_path / "demo" / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"`, keep the three lines but give them `episode_index: 0`, GET with `dataset_id=demo&episode_index=0`; assert the malformed line is skipped AND the episode filter is applied (both behaviors compose).

**B3. Run — expect fail** (route still uses `episode_id`/per-episode path):
```
cd /Users/peter/Downloads/project/projects/backend && PYTHONPATH=. .venv/bin/python -m pytest tests/embodied/test_embodied.py -q
```
Expected: new `TestForkNativePersistence` + migrated tests fail (422 on unknown `episode_id` field / wrong paths).

**B4. Implement** the route changes.
File: `/Users/peter/Downloads/project/projects/backend/api/embodied/routes.py`. Replace the `_data_root`/`_segments_path`/`SegmentsRequest`/`post_segments`/`get_segments` block with:

```python
from .datasets import dataset_root_for, list_datasets


def _is_demo(dataset_id: str) -> bool:
    return dataset_id == "demo"


def _demo_write_root() -> Path:
    # Demo annotations persist to a writable fallback, NOT into the
    # source-controlled assets/embodied tree that dataset_root_for("demo")
    # returns for *reading* the bundle.
    return Path(os.environ.get(
        "XINGJU_EMBODIED_DATA_ROOT",
        Path(__file__).resolve().parents[2] / "data" / "embodied",
    )) / "demo"


def _write_root(dataset_id: str) -> Path:
    return _demo_write_root() if _is_demo(dataset_id) else dataset_root_for(dataset_id)


def _segments_path(dataset_id: str, annotator_id: UUID) -> Path:
    # Fork-native: <root>/meta/annotations/<annotator>/subtask_segments.v1.jsonl
    return _write_root(dataset_id) / "meta" / "annotations" / str(annotator_id) / "subtask_segments.v1.jsonl"


def _read_all(path: Path) -> list[SubtaskSegment]:
    if not path.exists():
        return []
    out: list[SubtaskSegment] = []
    with path.open() as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                out.append(SubtaskSegment.model_validate_json(line))
            except ValidationError as exc:
                logger.warning("dropping malformed segment line in %s: %s", path, exc)
    return out


class SegmentsRequest(BaseModel):
    dataset_id: str = Field(min_length=1, pattern=r"^[A-Za-z0-9_-]+$")
    episode_index: int = Field(ge=0)
    annotator_id: UUID
    segments: list[SubtaskSegment]


class SegmentsResponse(BaseModel):
    written: int


@router.post("/segments", response_model=SegmentsResponse)
def post_segments(
    req: SegmentsRequest,
    x_annotator_id: UUID = Header(..., alias="X-Annotator-Id"),
) -> SegmentsResponse:
    if x_annotator_id != req.annotator_id:
        raise HTTPException(status_code=403, detail="annotator_id mismatch")

    # Frame upper-bound for datasets whose meta is readable (Task C).
    if not _is_demo(req.dataset_id):
        from .lerobot_reader import get_episode_meta
        meta = get_episode_meta(dataset_root_for(req.dataset_id), req.episode_index)
        for seg in req.segments:
            if seg.end_frame > meta.length:
                raise HTTPException(
                    status_code=422,
                    detail=f"end_frame {seg.end_frame} exceeds episode length {meta.length}",
                )

    out = _segments_path(req.dataset_id, req.annotator_id)
    out.parent.mkdir(parents=True, exist_ok=True)

    # Read-modify-write keyed on episode_index: preserve every other episode's
    # rows for this annotator, drop this episode's rows, append the posted ones.
    existing = [s for s in _read_all(out) if s.episode_index != req.episode_index]
    merged = existing + list(req.segments)

    tmp = out.with_suffix(out.suffix + ".tmp")
    try:
        with tmp.open("w") as f:
            for seg in merged:
                f.write(seg.model_dump_json() + "\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, out)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return SegmentsResponse(written=len(req.segments))


@router.get("/segments", response_model=list[SubtaskSegment])
def get_segments(
    dataset_id: str = Query(..., min_length=1, pattern=r"^[A-Za-z0-9_-]+$"),
    episode_index: int = Query(..., ge=0),
    annotator_id: UUID = Query(...),
    x_annotator_id: UUID = Header(..., alias="X-Annotator-Id"),
) -> list[SubtaskSegment]:
    if x_annotator_id != annotator_id:
        raise HTTPException(status_code=403, detail="annotator_id mismatch")
    path = _segments_path(dataset_id, annotator_id)
    return [s for s in _read_all(path) if s.episode_index == episode_index]
```
Update the module docstring's path example to the fork-native `<root>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl` and note the demo write-root fallback. (`get_episode_meta` is imported lazily inside `post_segments` to keep the demo-only test path free of pyarrow, which the backend venv lacks.)

**B5. Run — expect pass:**
```
cd /Users/peter/Downloads/project/projects/backend && PYTHONPATH=. .venv/bin/python -m pytest tests/embodied/test_embodied.py -q
```
Expected: migrated 19 + new `TestForkNativePersistence` (3) green.

**B6. Commit:**
```
cd /Users/peter/Downloads/project/projects && git add backend/api/embodied/routes.py backend/tests/embodied/test_embodied.py && git commit -m "feat(embodied): fork-native per-episode RMW segment persistence

POST/GET now key on dataset_id+episode_index and persist to
<dataset_root>/meta/annotations/<annotator>/subtask_segments.v1.jsonl.
Read-modify-write preserves other episodes; demo falls back to
XINGJU_EMBODIED_DATA_ROOT/demo.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task C — frame upper-bound rejection (TDD)

The enforcement code already lands in B4 (the `get_episode_meta` block). Task C adds the dedicated tests that pin the boundary semantics.

**C1. Write failing tests.** Append to `TestForkNativePersistence` in `test_embodied.py`:
```python
    def test_rejects_end_frame_beyond_episode_length(self, client, synth_root):
        from api.embodied.lerobot_reader import get_episode_meta
        from api.embodied.datasets import dataset_root_for
        length = get_episode_meta(dataset_root_for("recorded"), 0).length
        ann = str(uuid4())
        r = self._post(client, ann, 0, [
            {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
             "end_frame": length + 1, "skill_id": "reach"}])
        assert r.status_code == 422, r.text
        assert "exceeds episode length" in r.text
        # nothing written
        out = synth_root / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"
        assert not out.exists()

    def test_accepts_end_frame_equal_to_length(self, client, synth_root):
        # end_frame is exclusive, so end_frame == length is the full-episode
        # segment and must be accepted.
        from api.embodied.lerobot_reader import get_episode_meta
        from api.embodied.datasets import dataset_root_for
        length = get_episode_meta(dataset_root_for("recorded"), 0).length
        ann = str(uuid4())
        r = self._post(client, ann, 0, [
            {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
             "end_frame": length, "skill_id": "reach"}])
        assert r.status_code == 200, r.text

    def test_demo_is_not_bound_checked(self, client, tmp_path, monkeypatch):
        # Demo has no readable meta tree; bound-check is skipped so the
        # zero-config sample keeps working. end_frame far past 167 is allowed.
        monkeypatch.setenv("XINGJU_EMBODIED_DATA_ROOT", str(tmp_path))
        ann = str(uuid4())
        r = client.post("/api/embodied/segments", json={
            "dataset_id": "demo", "episode_index": 0, "annotator_id": ann,
            "segments": [{"annotator_id": ann, "episode_index": 0,
                          "start_frame": 0, "end_frame": 9999, "skill_id": "reach"}],
        }, headers=_auth(ann))
        assert r.status_code == 200, r.text
```

**C2. Run — expect pass** (enforcement already in B4):
```
cd /Users/peter/Downloads/project/projects/backend && PYTHONPATH=. .venv/bin/python -m pytest tests/embodied/test_embodied.py -k "length or demo_is_not" -q
```
Expected: 3 green. If `test_accepts_end_frame_equal_to_length` fails, the route used `>=` — fix to strict `>`.

**C3. Commit:**
```
cd /Users/peter/Downloads/project/projects && git add backend/tests/embodied/test_embodied.py && git commit -m "test(embodied): pin frame upper-bound semantics (exclusive end, demo unbounded)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task D — round-trip parity via the fork's own reader (TDD)

Proves schema unification end-to-end: labeler POST → fork `lerobot.annotations.io.read_segments` → identical segment set including `success` and `episode_index`. This is the headline deliverable; it runs for real (no skip).

**D1. Write the parity test.** New file `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_roundtrip_parity.py`:
```python
"""Phase 4 headline: labeler POST is read back losslessly by the FORK's own
lerobot.annotations.io.read_segments — proving the two SubtaskSegment schemas
are unified (incl. the success field added to the fork in Task A).

The fork's `lerobot` package is not installed in the backend venv, but its
`annotations` submodule has no heavy deps, so we put the fork's src/ on the
path deterministically. (Editable-install equivalent: `pip install -e
../lerobot-trajectory-qc` would make this import unconditional.)
"""
from __future__ import annotations

import sys
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

_FORK_SRC = Path("/Users/peter/Downloads/project/lerobot-trajectory-qc/src")
if str(_FORK_SRC) not in sys.path:
    sys.path.insert(0, str(_FORK_SRC))

try:
    from lerobot.annotations.io import read_segments as fork_read_segments
    from lerobot.annotations.schema import SubtaskSegment as ForkSegment
except Exception as exc:  # pragma: no cover - environment guard
    # Never importorskip: the parity test IS the deliverable. Fail loud.
    pytest.fail(f"fork lerobot.annotations not importable from {_FORK_SRC}: {exc}")


@pytest.fixture
def app_with_synth(tmp_path, monkeypatch):
    from tests.embodied.fixtures import build_synthetic_lerobot_dataset
    root = build_synthetic_lerobot_dataset(tmp_path / "rec", n_episodes=2, fps=10)
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(root))
    from fastapi import FastAPI
    from api.embodied.routes import router
    app = FastAPI()
    app.include_router(router)
    return app, root


def test_labeler_post_is_read_by_fork_reader(app_with_synth):
    app, root = app_with_synth
    client = TestClient(app)
    ann = str(uuid4())
    posted = [
        {"annotator_id": ann, "episode_index": 0, "start_frame": 0,
         "end_frame": 5, "skill_id": "reach", "success": True},
        {"annotator_id": ann, "episode_index": 0, "start_frame": 5,
         "end_frame": 8, "skill_id": "grasp", "success": False},
        {"annotator_id": ann, "episode_index": 0, "start_frame": 8,
         "end_frame": 10, "skill_id": "idle"},  # success omitted -> None
    ]
    r = client.post("/api/embodied/segments", json={
        "dataset_id": "recorded", "episode_index": 0,
        "annotator_id": ann, "segments": posted,
    }, headers={"X-Annotator-Id": ann})
    assert r.status_code == 200, r.text

    out = root / "meta" / "annotations" / ann / "subtask_segments.v1.jsonl"
    loaded = fork_read_segments(out)

    expected = [
        ForkSegment(annotator_id=ann, episode_index=0, start_frame=0,
                    end_frame=5, skill_id="reach", success=True),
        ForkSegment(annotator_id=ann, episode_index=0, start_frame=5,
                    end_frame=8, skill_id="grasp", success=False),
        ForkSegment(annotator_id=ann, episode_index=0, start_frame=8,
                    end_frame=10, skill_id="idle"),
    ]
    # Full Pydantic equality (covers every field, incl. ts_client=None).
    assert loaded == expected
    # Explicit: the unified fields the round-trip exists to prove.
    assert [s.success for s in loaded] == [True, False, None]
    assert [s.episode_index for s in loaded] == [0, 0, 0]
```

**D2. Run — expect pass** (Task A added `success` to the fork; B wrote the file; the synthetic episode 0 length ≥ 10):
```
cd /Users/peter/Downloads/project/projects/backend && PYTHONPATH=. .venv/bin/python -m pytest tests/embodied/test_roundtrip_parity.py -q
```
Expected: 1 passed. (If `success` assertion fails, Task A was not applied — A→D ordering is load-bearing.)

**D3. Commit:**
```
cd /Users/peter/Downloads/project/projects && git add backend/tests/embodied/test_roundtrip_parity.py && git commit -m "test(embodied): round-trip parity — labeler POST read by fork read_segments

Proves the labeler and fork SubtaskSegment schemas are unified: the
JSONL the labeler writes is read back losslessly by the fork's own
io.read_segments, including success and episode_index.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Phase 4 exit check

```
cd /Users/peter/Downloads/project/projects/backend && PYTHONPATH=. .venv/bin/python -m pytest tests/embodied/ -q
cd /Users/peter/Downloads/project/lerobot-trajectory-qc && .venv/bin/python -m pytest tests/test_annotations_io.py tests/test_annotations_schema.py -q
```
Expected: backend embodied suite all green (original 19 migrated + new persistence/bound/parity tests); fork annotations tests all green. No test skipped (Rule 12).

**Files touched this phase:**
- `/Users/peter/Downloads/project/lerobot-trajectory-qc/src/lerobot/annotations/schema.py` (A — add `success`)
- `/Users/peter/Downloads/project/lerobot-trajectory-qc/tests/test_annotations_io.py` (A — success round-trip test)
- `/Users/peter/Downloads/project/projects/backend/api/embodied/routes.py` (B/C — `dataset_id`+`episode_index`, RMW, write-root fallback, bound check)
- `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_embodied.py` (B/C — migrate 19, add persistence + bound tests)
- `/Users/peter/Downloads/project/projects/backend/tests/embodied/test_roundtrip_parity.py` (D — new)

**Cross-phase dependencies that must land before Phase 4 runs:** `lerobot_reader.get_episode_meta`, `datasets.dataset_root_for` (+ `list_datasets` registering `recorded` from `XINGJU_EMBODIED_DATASET_ROOT`), and `tests/embodied/fixtures.build_synthetic_lerobot_dataset`. The frontend `dataset_id`/`episode_index` POST/GET wiring (contract FRONTEND section) is a separate phase but must match the new request shape.

## Phase 5 — Frontend: episode addressing, picker, bundle load, stable identity

**Depends on (Phases 1–4 deliver — target THESE shapes, not the current `episode_id`-keyed routes.py):**
- `GET /api/embodied/datasets` → `list[DatasetInfo]` = `[{id, label, kind, episode_count}]` (always includes `id:"demo"`; adds `id:"recorded"` iff `XINGJU_EMBODIED_DATASET_ROOT` set).
- `GET /api/embodied/datasets/{dataset_id}/episodes` → `[{episode_index, task, length, fps, has_annotations}]`.
- `GET /api/embodied/datasets/{dataset_id}/episodes/{episode_index}` → `{video_url, sprite_url, proprio_url, meta, gold}` (materialize-if-needed). `meta` carries `fps, total_frames, dataset_from_index, camera, task, episode_index`; `gold` is an array of `{skill_id,start_frame,end_frame,instruction_text}` or `null`.
- `SegmentsRequest` (POST `/api/embodied/segments`) = `{dataset_id:str, annotator_id:UUID, segments:[…]}` where each segment carries real `episode_index`. The persistence key is **`dataset_id`+`episode_index`** (NOT `episode_id`).
- `GET /api/embodied/segments?dataset_id=<id>&episode_index=<ix>&annotator_id=<uuid>` → filters rows to `episode_index==ix`.

**Surgical constraint:** `assets/embodied/embodied.js` is being live-edited — **re-read the exact lines named below immediately before each Edit**; line numbers in this plan are anchors from the snapshot at planning time and may drift.

**Test surface:** `tests/embodied-design-audit.mjs` is a **static source grep** (reads files as text; asserts string presence/absence only). Runtime behavior is verified manually. After every implementation step run:
```
node tests/embodied-design-audit.mjs
```
Expected output (unchanged tail): `Embodied design audit passed`. The existing ~120 assertions MUST stay green — in particular do NOT remove HTML line 77's `data-video-src="assets/embodied/demo_episode.mp4"` (JS overrides at runtime for recorded), and do NOT disturb the `loadExisting` pending-sync regex shape (audit lines 105–107) when re-keying localStorage.

---

### Task A — URL addressing + stable identity

**A1 — Write failing addressing assertions (RED).**
Append to `tests/embodied-design-audit.mjs` immediately before the final `console.log('Embodied design audit passed');` (line 155):
```js
// --- Phase 5: episode addressing + stable identity (static-source checks) ---
assert(js.includes('new URLSearchParams'), 'embodied JS should parse URL params for dataset/episode/annotator addressing');
assert(js.includes('currentDatasetId'), 'embodied JS should track the current dataset id');
assert(js.includes('currentEpisodeIndex'), 'embodied JS should track the current episode index');
assert(!/const EPISODE_ID = 'demo_episode'/.test(js), 'embodied JS should drop the hardcoded EPISODE_ID const');
assert(!/episode_index:\s*0\b/.test(js), 'commitSegment should use currentEpisodeIndex, not a literal episode_index: 0');
assert(/getAnnotatorId[\s\S]{0,400}URLSearchParams|annotatorFromUrl|params\.get\('annotator'\)/.test(js), 'getAnnotatorId should seed from the ?annotator= URL param, never silently regenerate when one is provided');
assert(html.includes('id="annotator-label"'), 'header should show the active annotator id in the UI');
```
Run `node tests/embodied-design-audit.mjs`. **Expected: FAILS** at the first new assertion (`new URLSearchParams` not present yet).

**A2 — Add the URL-address module block (GREEN, part 1).**
Re-read `assets/embodied/embodied.js` lines 1–11. Insert this block immediately AFTER the `let VIDEO_FPS = 15;` line (currently line 10), before `const video = …`:
```js
// ----------------------------------------------------------------------------
// Episode addressing — parsed once from the URL. Reload-based nav (v1): the
// picker sets ?dataset=&episode= and reloads; loadEpisode() is the single
// parameterized bootstrap, not an in-page swap machine.
// Defaults dataset='demo' episode=0 → the existing zero-config demo.
// ----------------------------------------------------------------------------
const _urlParams = new URLSearchParams(location.search);
const currentDatasetId = _urlParams.get('dataset') || 'demo';
const currentEpisodeIndex = Math.max(0, parseInt(_urlParams.get('episode') ?? '0', 10) || 0);
// Back-compat string id used only for localStorage namespacing + the legacy
// episode_id field; the authoritative persistence key is dataset+episode_index.
const currentEpisodeId = `${currentDatasetId}:${currentEpisodeIndex}`;
const _annotatorFromUrl = _urlParams.get('annotator');
```

**A3 — Seed `getAnnotatorId` from the URL (GREEN, part 2).**
Re-read lines 1271–1278. Replace the body of `getAnnotatorId` so a URL-supplied id is honored and persisted, and a stored id is reused — never silently regenerated when one is provided:
```js
function getAnnotatorId() {
    // Priority: explicit ?annotator= (persisted so reloads keep it) →
    // previously stored id → freshly generated. Never overwrite a provided id.
    if (_annotatorFromUrl) {
        try { localStorage.setItem('embodied.annotator_id', _annotatorFromUrl); } catch (e) {}
        return _annotatorFromUrl;
    }
    let id = localStorage.getItem('embodied.annotator_id');
    if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem('embodied.annotator_id', id);
    }
    return id;
}
```

**A4 — Replace hardcoded `episode_index: 0` in `commitSegment` (GREEN, part 3).**
Re-read lines 1285–1293. In the `seg` object literal, replace:
```js
        episode_index: 0,
```
with:
```js
        episode_index: currentEpisodeIndex,
```

**A5 — Add the annotator-id UI element (GREEN, part 4).**
Re-read `embodied.html` lines 66–67. Replace the `#dataset-label` line:
```html
                <span id="dataset-label" class="embodied-dataset-chip">lerobot/droid_100 · ep 0 · ext_left</span>
```
with:
```html
                <span id="dataset-label" class="embodied-dataset-chip">lerobot/droid_100 · ep 0 · ext_left</span>
                <span id="annotator-label" class="embodied-dataset-chip" title="当前标注员 ID Active annotator">标注员 …</span>
```
Then re-read lines 1255–1257 of `embodied.js` (just after `setActiveSkill(state.activeSkillId);`) and append one line that fills the chip with a short, readable id once `getAnnotatorId` is defined — place it AFTER the `getAnnotatorId` function (after line 1278):
```js
// Surface the active annotator id (short form) so labelers see whose work this is.
(() => {
    const el = document.getElementById('annotator-label');
    if (el) {
        const id = getAnnotatorId();
        el.textContent = `标注员 ${id.slice(0, 8)}`;
        el.title = `当前标注员 ID Active annotator: ${id}`;
    }
})();
```

**A6 — Run + commit.**
`node tests/embodied-design-audit.mjs` → **Expected: `Embodied design audit passed`** (all new + existing assertions green). Then:
```
git add assets/embodied/embodied.js embodied.html tests/embodied-design-audit.mjs
git commit -m "feat(embodied): URL episode addressing + stable annotator identity

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task B — `loadEpisode(datasetId, episodeIndex)` bundle load (demo branch + recorded branch)

**B1 — Write failing assertion (RED).**
Append before the final `console.log` in `tests/embodied-design-audit.mjs`:
```js
assert(js.includes('async function loadEpisode'), 'embodied JS should have a loadEpisode(datasetId, episodeIndex) bundle loader');
assert(/loadEpisode\(\s*currentDatasetId\s*,\s*currentEpisodeIndex\s*\)/.test(js), 'bootstrap should call loadEpisode with the URL-parsed dataset/episode');
assert(/dataset_id:\s*currentDatasetId/.test(js), 'persistence payloads should send the current dataset id');
```
Run → **Expected: FAILS** at `async function loadEpisode`.

**B2 — Make gold render after metadata, sourced from a stored variable (GREEN, part 1).**
The bundle returns `gold` inline, but the gold lane render needs `totalFrames()` which is only known after `loadedmetadata`. Re-read lines 886–902 (`loadGold`) and lines 1115–1119 (the `loadedmetadata` handler that calls `loadGold()`).

Add a module-level holder near `let GOLD_SEGMENTS = [];` (line 886) — replace that line with:
```js
let GOLD_SEGMENTS = [];
// Gold rows for the current episode (set by loadEpisode); rendered in the
// loadedmetadata handler once totalFrames() is known. null = demo fetch path.
let _pendingGoldRows = null;
```
Re-read lines 887–902 and replace `loadGold` so it can render from either the inline bundle gold OR the demo static file:
```js
async function loadGold() {
    const goldSvg = document.getElementById('gold-lane');
    if (!goldSvg) return;
    try {
        // Bundle path: gold already delivered by loadEpisode → render directly.
        if (_pendingGoldRows !== null) {
            GOLD_SEGMENTS = _pendingGoldRows;
            renderGoldLane(GOLD_SEGMENTS);
            if (typeof renderSegmentList === 'function') renderSegmentList();
            return;
        }
        // Demo path: fetch the bundled static gold file.
        const r = await fetch('assets/embodied/gold_segments.json');
        if (!r.ok) return;
        const golds = await r.json();
        GOLD_SEGMENTS = golds;
        renderGoldLane(golds);
        if (typeof renderSegmentList === 'function') renderSegmentList();
    } catch (e) {
        // Silently fail — gold reference is a demo aid, not a requirement
    }
}
```
(The `loadedmetadata` handler at line 1118 still calls `loadGold()` — keep it; it now branches on `_pendingGoldRows`.)

**B3 — Remove the unconditional top-level `loadEpisodeMeta()` call (GREEN, part 2).**
Re-read line 881. The demo-default bootstrap is now driven by `loadEpisode`. Replace the bare top-level call:
```js
loadEpisodeMeta();
```
with:
```js
// loadEpisodeMeta() is now invoked by loadEpisode() (demo branch) so the
// header/fps/schema apply consistently for both demo and recorded datasets.
```
Keep the `async function loadEpisodeMeta()` definition itself (it is reused by the demo branch below).

**B4 — Make `loadEpisodeMeta` accept an optional meta object (GREEN, part 3).**
Re-read lines 845–880. Change the signature and the fetch so a caller-supplied meta object (from the bundle) is applied without a second fetch; demo still fetches the static file. Replace the signature line and the first few lines:
```js
async function loadEpisodeMeta() {
    try {
        const r = await fetch('assets/embodied/episode_meta.json');
        if (!r.ok) return;
        const meta = await r.json();
```
with:
```js
async function loadEpisodeMeta(metaObj = null) {
    try {
        let meta = metaObj;
        if (!meta) {
            const r = await fetch('assets/embodied/episode_meta.json');
            if (!r.ok) return;
            meta = await r.json();
        }
```
(The rest of the function body — applying `fps`, `task`, `dataset` chip, `label_schema_id` — is unchanged and works for both sources.)

**B5 — Add `loadEpisode` + repoint the bootstrap (GREEN, part 4).**
Re-read lines 1145–1150 (the top-level `loadGripper();` call region) to confirm the bootstrap location. Replace the bare top-level `loadGripper();` call:
```js
loadGripper();
```
with the `loadEpisode` definition + the single parameterized bootstrap call:
```js
// ----------------------------------------------------------------------------
// loadEpisode — single parameterized bootstrap (reload-based nav, v1).
//   demo:     zero-backend-dependency; built-in static assets ARE the bundle.
//   recorded: fetch the materialize-if-needed bundle endpoint, repoint sources.
// Gold is stored into _pendingGoldRows and rendered in the loadedmetadata
// handler (needs totalFrames()); video/sprite/proprio are repointed here.
// ----------------------------------------------------------------------------
async function loadEpisode(datasetId, episodeIndex) {
    if (datasetId === 'demo') {
        // Built-in demo: keep the static asset paths already wired in HTML.
        await loadEpisodeMeta();      // fetches assets/embodied/episode_meta.json
        loadGripper();                // fetches assets/embodied/demo_episode.gripper.json
        // gold: _pendingGoldRows stays null → loadGold() fetches the static file
        return;
    }
    try {
        const r = await fetch(`${API_BASE}/api/embodied/datasets/${encodeURIComponent(datasetId)}/episodes/${episodeIndex}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const bundle = await r.json();
        // Repoint video source (both the <source> child and data-video-src so
        // retryVideoLoad() recovers to the right url) + reload.
        const source = video.querySelector('source');
        if (source) source.src = bundle.video_url;
        video.dataset.videoSrc = bundle.video_url;
        video.load();
        // Repoint sprite backgrounds (scrub preview + thumb strip).
        const thumbStrip = document.getElementById('thumb-strip');
        const scrubPreview = document.getElementById('scrub-preview');
        if (thumbStrip) thumbStrip.style.backgroundImage = `url('${bundle.sprite_url}')`;
        if (scrubPreview) scrubPreview.style.backgroundImage = `url('${bundle.sprite_url}')`;
        // Header/fps/schema from the bundle meta (no second fetch).
        await loadEpisodeMeta(bundle.meta);
        // Gold for this episode — render after metadata (needs totalFrames()).
        _pendingGoldRows = Array.isArray(bundle.gold) ? bundle.gold : [];
        // Proprio (flat number array, same shape as demo gripper file).
        try {
            const pr = await fetch(bundle.proprio_url);
            if (pr.ok) renderGripper(await pr.json());
            else gripperError.classList.remove('hidden');
        } catch (e) {
            gripperError.classList.remove('hidden');
        }
    } catch (e) {
        showToast(`无法加载数据集 ${datasetId} 第 ${episodeIndex} 集 (load failed)`, 'error');
        setVideoPlayerState('error', `无法加载 ${datasetId} / ep ${episodeIndex}。`);
    }
}
loadEpisode(currentDatasetId, currentEpisodeIndex);
```
> Note: `renderGripper`, `gripperError`, `setVideoPlayerState`, `showToast`, `API_BASE`, `renderGoldLane` are all already defined earlier in module scope. `API_BASE` is at line 1726 (declared after this call site) — it is a `const` initialized at module eval before this async function ever runs, so the reference resolves; if hoisting order is a concern at review, move the `const API_BASE` declaration up next to the `currentDatasetId` block in A2. **Decision: move `API_BASE` up in A2** to avoid any TDZ ambiguity — see B6.

**B6 — Hoist `API_BASE` (GREEN, part 5).**
Re-read lines 1724–1726. Remove `const API_BASE = 'http://127.0.0.1:8001';` from there and add it into the A2 addressing block (after the `_annotatorFromUrl` line):
```js
const API_BASE = 'http://127.0.0.1:8001';
```
This guarantees `API_BASE` is defined before `loadEpisode` runs, regardless of where in the file `loadEpisode` is called.

**B7 — Run + manual verify + commit.**
`node tests/embodied-design-audit.mjs` → **Expected: `Embodied design audit passed`**.
Manual (demo, zero-config — backend may be down):
1. Serve static on :8000, open `embodied.html` (no query string).
2. **Expected:** demo video loads, gold lane renders, gripper plot renders, task header = "Put the marker in the pot" — i.e. identical to before this phase.
Commit:
```
git add assets/embodied/embodied.js tests/embodied-design-audit.mjs
git commit -m "feat(embodied): loadEpisode bundle loader (demo + recorded branches)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task C — Episode picker (render datasets → episodes; reload-based nav)

**C1 — Write failing assertion (RED).**
Append before the final `console.log` in `tests/embodied-design-audit.mjs`:
```js
assert(html.includes('id="episode-picker"'), 'page should expose an episode picker container');
assert(js.includes('renderEpisodePicker'), 'embodied JS should render the dataset/episode picker');
assert(/location\.search\s*=/.test(js) || js.includes('setEpisodeUrl'), 'picker should navigate by setting location.search and reloading');
```
Run → **Expected: FAILS** at `id="episode-picker"`.

**C2 — Add picker markup (GREEN, part 1).**
Re-read `embodied.html` lines 66–75 (the `embodied-header-actions` block). Insert a picker button + dropdown container as the FIRST child of `embodied-header-actions`, before `#dataset-label`:
```html
            <div class="embodied-header-actions">
                <div id="episode-picker" class="embodied-episode-picker">
                    <button id="episode-picker-toggle" class="embodied-icon-button" type="button"
                            title="选择数据集 / 集 Switch episode" aria-haspopup="true" aria-expanded="false">
                        <i class="fa fa-list-ul"></i>
                    </button>
                    <div id="episode-picker-menu" class="embodied-episode-menu hidden" role="menu"></div>
                </div>
```
(Leave the existing `#dataset-label`, `#annotator-label`, `#help-btn` lines that follow.)

**C3 — Add picker CSS (GREEN, part 2).**
Re-read the end of `assets/embodied/embodied.css` and append:
```css
.embodied-episode-picker { position: relative; }
.embodied-episode-menu {
    position: absolute; top: calc(100% + 8px); right: 0; z-index: 60;
    min-width: 280px; max-height: 60vh; overflow-y: auto;
    background: var(--ds-surface, #16201f); border: 1px solid rgba(255,255,255,0.08);
    border-radius: 10px; padding: 8px; box-shadow: 0 12px 32px rgba(0,0,0,0.4);
}
.embodied-episode-menu .picker-dataset { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7a78; padding: 6px 8px 2px; }
.embodied-episode-menu .picker-episode {
    display: flex; justify-content: space-between; gap: 12px; width: 100%;
    padding: 6px 8px; border-radius: 6px; background: transparent; color: inherit;
    font-size: 13px; text-align: left; cursor: pointer; border: none;
}
.embodied-episode-menu .picker-episode:hover { background: rgba(255,255,255,0.06); }
.embodied-episode-menu .picker-episode[aria-current="true"] { background: rgba(255,90,54,0.16); color: #fff; }
.embodied-episode-menu .picker-episode .picker-meta { color: #6b7a78; font-family: 'IBM Plex Mono', monospace; font-size: 11px; }
```
(If `--ds-surface` is not defined in this file, the fallback `#16201f` matches the existing `dark` token.)

**C4 — Add picker render + nav logic (GREEN, part 3).**
Re-read the help-overlay wiring region (lines 1972–1990). Append AFTER the `reset-demo` handler block (after line 1990):
```js
// ----------------------------------------------------------------------------
// Episode picker — GET /datasets → GET /datasets/{id}/episodes. Reload-based
// nav (v1): clicking an episode sets ?dataset=&episode= and reloads, so the
// single loadEpisode() bootstrap re-runs with the new address.
// ----------------------------------------------------------------------------
function setEpisodeUrl(datasetId, episodeIndex) {
    const p = new URLSearchParams(location.search);
    p.set('dataset', datasetId);
    p.set('episode', String(episodeIndex));
    location.search = p.toString();   // triggers reload
}

async function renderEpisodePicker() {
    const menu = document.getElementById('episode-picker-menu');
    if (!menu) return;
    menu.innerHTML = '<div class="picker-dataset">加载中… Loading</div>';
    try {
        const dr = await fetch(`${API_BASE}/api/embodied/datasets`);
        if (!dr.ok) throw new Error(`HTTP ${dr.status}`);
        const datasets = await dr.json();
        menu.innerHTML = '';
        for (const ds of datasets) {
            const header = document.createElement('div');
            header.className = 'picker-dataset';
            header.textContent = `${ds.label} (${ds.episode_count})`;
            menu.appendChild(header);
            const er = await fetch(`${API_BASE}/api/embodied/datasets/${encodeURIComponent(ds.id)}/episodes`);
            const episodes = er.ok ? await er.json() : [];
            for (const ep of episodes) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'picker-episode';
                btn.setAttribute('role', 'menuitem');
                if (ds.id === currentDatasetId && ep.episode_index === currentEpisodeIndex) {
                    btn.setAttribute('aria-current', 'true');
                }
                const annotated = ep.has_annotations ? ' ✓' : '';
                btn.innerHTML = `<span>ep ${ep.episode_index} · ${ep.task || ''}</span>` +
                    `<span class="picker-meta">${ep.length}f${annotated}</span>`;
                btn.addEventListener('click', () => setEpisodeUrl(ds.id, ep.episode_index));
                menu.appendChild(btn);
            }
        }
        if (!menu.children.length) menu.innerHTML = '<div class="picker-dataset">无可用集 No episodes</div>';
    } catch (e) {
        menu.innerHTML = '<div class="picker-dataset">后端不可用 Backend unavailable</div>';
    }
}

const _pickerToggle = document.getElementById('episode-picker-toggle');
const _pickerMenu = document.getElementById('episode-picker-menu');
if (_pickerToggle && _pickerMenu) {
    let _pickerLoaded = false;
    _pickerToggle.addEventListener('click', () => {
        const open = _pickerMenu.classList.toggle('hidden') === false;
        _pickerToggle.setAttribute('aria-expanded', String(open));
        if (open && !_pickerLoaded) { _pickerLoaded = true; renderEpisodePicker(); }
    });
    // Click-away closes the menu.
    document.addEventListener('click', (e) => {
        if (!_pickerMenu.classList.contains('hidden') &&
            !e.target.closest('#episode-picker')) {
            _pickerMenu.classList.add('hidden');
            _pickerToggle.setAttribute('aria-expanded', 'false');
        }
    });
}
```

**C5 — Run + commit.**
`node tests/embodied-design-audit.mjs` → **Expected: `Embodied design audit passed`**. Commit:
```
git add assets/embodied/embodied.js assets/embodied/embodied.css embodied.html tests/embodied-design-audit.mjs
git commit -m "feat(embodied): episode picker (datasets → episodes, reload-based nav)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task D — Persistence keyed on `dataset_id` + `episode_index`; re-key localStorage

**D1 — Write failing assertions (RED).**
Append before the final `console.log` in `tests/embodied-design-audit.mjs`:
```js
assert(/body:\s*JSON\.stringify\(\{[^}]*dataset_id:\s*currentDatasetId/.test(js) || /dataset_id:\s*currentDatasetId,\s*annotator_id/.test(js), 'POST /segments body should include dataset_id=currentDatasetId');
assert(/segments\?dataset_id=|dataset_id=\$\{currentDatasetId\}/.test(js), 'GET /segments should query by dataset_id');
assert(/episode_index=\$\{currentEpisodeIndex\}|episode_index=/.test(js), 'GET /segments should query by episode_index');
assert(js.includes('currentEpisodeId') && /localStorage.*currentEpisodeId|embodied\.segments\.\$\{currentEpisodeId\}/.test(js), 'localStorage keys should be scoped per dataset+episode, not the removed EPISODE_ID');
```
Run → **Expected: FAILS** (POST body still sends `episode_id: EPISODE_ID`).

**D2 — Re-key localStorage helpers (GREEN, part 1).**
Re-read lines 1745–1751. Replace both key builders so storage is scoped per dataset+episode (`currentEpisodeId` = `"<dataset>:<index>"` from A2):
```js
function localSegmentsKey(annotatorId) {
    return `embodied.segments.${currentEpisodeId}.${annotatorId}`;
}

function localPendingSyncKey(annotatorId) {
    return `embodied.pending_sync.${currentEpisodeId}.${annotatorId}`;
}
```

**D3 — Fix the pending-sync marker payload (GREEN, part 2).**
Re-read lines 1768–1780 (`markLocalPendingSync`). Replace the `episode_id: EPISODE_ID,` line inside the stored object:
```js
            episode_id: EPISODE_ID,
```
with:
```js
            dataset_id: currentDatasetId,
            episode_index: currentEpisodeIndex,
```

**D4 — Update the POST body (GREEN, part 3).**
Re-read lines 1848–1856. Replace the fetch body line:
```js
            body: JSON.stringify({ episode_id: EPISODE_ID, annotator_id, segments }),
```
with:
```js
            body: JSON.stringify({ dataset_id: currentDatasetId, annotator_id, segments }),
```
(`segments` already carry the real `episode_index` via `commitSegment` + `segmentsForPersistence` — no change needed there.)

**D5 — Update the GET query (GREEN, part 4).**
Re-read lines 1906–1910. Replace the fetch URL:
```js
        const r = await fetch(`${API_BASE}/api/embodied/segments?episode_id=${EPISODE_ID}&annotator_id=${annotator_id}`, {
```
with:
```js
        const r = await fetch(`${API_BASE}/api/embodied/segments?dataset_id=${encodeURIComponent(currentDatasetId)}&episode_index=${currentEpisodeIndex}&annotator_id=${annotator_id}`, {
```

**D6 — Run + verify EPISODE_ID is fully gone (GREEN, part 5).**
Run:
```
grep -n "EPISODE_ID" assets/embodied/embodied.js
```
**Expected: no output** (the const removed in B-region was the last reference; D2/D3/D4/D5 removed all uses). If any line prints, replace that residual `EPISODE_ID` with the appropriate `currentEpisodeId` / `currentDatasetId` / `currentEpisodeIndex`.
Then `node tests/embodied-design-audit.mjs` → **Expected: `Embodied design audit passed`** (including A1's `!/const EPISODE_ID = 'demo_episode'/` and `!/episode_index:\s*0\b/`).

**D7 — Commit.**
```
git add assets/embodied/embodied.js tests/embodied-design-audit.mjs
git commit -m "feat(embodied): persist segments keyed by dataset_id + episode_index

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Manual verification (end-to-end, requires backend + recorded dataset)

Run `scripts/dev.sh` (static :8000 + uvicorn :8001) with `XINGJU_EMBODIED_DATASET_ROOT` pointing at a recorded LeRobotDataset root (so `/datasets` returns `id:"recorded"`).

1. **Demo still zero-config:** open `http://localhost:8000/embodied.html` (no query). **Expected:** demo video "Put the marker in the pot", gold + gripper render — unchanged from before Phase 5. Header shows `标注员 <8 chars>`.
2. **Distinct recorded video:** open `http://localhost:8000/embodied.html?dataset=recorded&episode=1`. **Expected:** a *different* video loads (recorded ep 1, materialized bundle), the dataset chip updates to the recorded dataset/ep/camera, gripper/proprio plot reflects ep 1, gold lane reflects ep 1's `_gold` (or empty if none).
3. **Saves land under episode_index 1:** mark a segment, Save. **Expected:** toast "已保存 N 个片段"; on disk, `<recorded_root>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl` contains a row with `episode_index: 1` (NOT 0). Verify:
   ```
   grep -c '"episode_index": 1' "$XINGJU_EMBODIED_DATASET_ROOT/meta/annotations/"*/subtask_segments.v1.jsonl
   ```
   **Expected:** ≥ 1.
4. **Reload round-trips:** reload `?dataset=recorded&episode=1`. **Expected:** the saved segment reappears (GET filters to `episode_index==1`); switching to `?dataset=recorded&episode=0` shows a *different* (or empty) segment list — confirming per-episode isolation.
5. **Picker:** click the list icon in the header. **Expected:** a menu lists `demo` + `recorded` with their episodes; the current episode is highlighted; clicking another episode reloads to its `?dataset=&episode=` and loads its distinct bundle.
6. **Stable identity:** open `?annotator=11111111-1111-1111-1111-111111111111`. **Expected:** header chip shows `标注员 11111111`; saves write under that annotator dir; reloading WITHOUT the param keeps the same id (persisted), confirming no silent regeneration.

## Phase 6 — Integration: droid_100 (network-gated) + end-to-end + docs

This is the final phase. It adds no production code. It assembles three integration gates over what Phases 1–5 already built, then updates docs. Two of the three tasks (A, B) are pure verification: written test → run → **pass** against the assembled system — there is no fabricated red step, because the code under test already exists.

### Prerequisites (delivered by Phases 1–5 — declare, do not re-implement here)

Phase 6's "expected output" lines are only honest if these are already true. If any is false, fix it in the owning phase, not here:

- **Fork schema carries `success`.** `lerobot-trajectory-qc/src/lerobot/annotations/schema.py::SubtaskSegment` has `success: bool | None = None` (Phase relating to the schema unification). **This is load-bearing for Task B:** Pydantic v2 silently drops unknown fields, so a fork schema lacking `success` makes the losslessness assert fail quietly, not loudly.
- **`backend/.venv` has `pyarrow`, `huggingface_hub`, and `ffmpeg`/`ffprobe` on PATH** (the materializer/reader deps). On the current venv these are **absent** — earlier phases install them. Task A guards with `importorskip("huggingface_hub")`; Task B treats `pyarrow`+`ffmpeg` as hard prerequisites of the fixture builder it already depends on.
- **`backend/tests/embodied/fixtures.py::build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)`** exists and writes a real (tiny) LeRobot v3.0 dataset root.
- **`backend/api/embodied/{lerobot_reader,episode_materializer,datasets}.py`** exist with the contract signatures; **routes** carry `dataset_id`, the materialize-if-needed episode route, and the **read-modify-write POST keyed by `episode_index`** (non-clobber across episodes).
- **`scripts/dev.sh`** exists (static :8000 + uvicorn :8001).

---

### Task A — Network-gated droid_100 reader/materializer smoke test

**A1 — Write the network-gated test.**

File: `backend/tests/embodied/test_droid_100_integration.py` (new)

```python
"""Network-gated integration test against the real lerobot/droid_100 dataset.

Skipped by default. To run:
    XINGJU_RUN_HF_TESTS=1 backend/.venv/bin/pytest \
        backend/tests/embodied/test_droid_100_integration.py -v

Downloads lerobot/droid_100 via huggingface_hub.snapshot_download, points
XINGJU_EMBODIED_DATASET_ROOT at it, then exercises the pure reader and the
ffmpeg-backed materializer on TWO episodes. The point is provenance: ep0 and
ep1 must be addressable as *distinct* episodes — distinct dataset row-offsets
and distinct video from_timestamps. (We do NOT assert on trimmed-clip frame
counts: both episodes may exceed the 15s trim, yielding identical clip lengths.
Distinctness is guaranteed only by the per-episode offsets, which we assert
relationally — never against magic numbers we cannot observe offline.)
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path

import pytest

# Gate 1: opt-in env flag. Gate 2: the HF client must be importable.
pytestmark = pytest.mark.skipif(
    not os.environ.get("XINGJU_RUN_HF_TESTS"),
    reason="network-gated; set XINGJU_RUN_HF_TESTS=1 to run",
)

REPO_ID = "lerobot/droid_100"
CAMERA = "observation.images.exterior_image_1_left"  # DROID primary camera


@pytest.fixture(scope="module")
def droid_root() -> Path:
    """Download (cached) droid_100 and return its local snapshot root."""
    pytest.importorskip("huggingface_hub")
    pytest.importorskip("pyarrow")
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        pytest.skip("ffmpeg/ffprobe not on PATH")
    from huggingface_hub import snapshot_download

    root = snapshot_download(
        REPO_ID,
        repo_type="dataset",
        allow_patterns=["meta/**", "data/**", f"videos/{CAMERA}/**"],
    )
    return Path(root)


def test_lists_more_than_one_episode(droid_root):
    from api.embodied.lerobot_reader import list_episodes

    episodes = list_episodes(droid_root)
    assert len(episodes) > 1, "droid_100 should expose many episodes"
    # episode_index is the addressing key — must be unique and contiguous-ish.
    indices = [e.episode_index for e in episodes]
    assert indices[0] == 0
    assert len(set(indices)) == len(indices), "episode_index must be unique"


def test_episodes_have_distinct_offsets(droid_root, monkeypatch):
    """ep0 and ep1 are distinct episodes: distinct video seek + distinct rows."""
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(droid_root))
    from api.embodied.lerobot_reader import get_episode_meta

    m0 = get_episode_meta(droid_root, 0)
    m1 = get_episode_meta(droid_root, 1)

    # Video seek points differ (ep1 starts where ep0 ends in the combined mp4).
    assert m0.from_timestamp != m1.from_timestamp
    # Parquet row slices are disjoint and ordered: ep1 begins at ep0's end.
    assert m0.dataset_from_index < m1.dataset_from_index
    assert m0.dataset_to_index == m1.dataset_from_index
    assert m0.length == m0.dataset_to_index - m0.dataset_from_index


def test_materializes_two_distinct_bundles(droid_root, tmp_path):
    from api.embodied.episode_materializer import materialize
    from api.embodied.lerobot_reader import get_episode_meta

    cache = tmp_path / "cache"
    b0 = materialize(droid_root, 0, cache_root=cache, camera_key=CAMERA)
    b1 = materialize(droid_root, 1, cache_root=cache, camera_key=CAMERA)

    # Each bundle is complete and lands in a per-episode dir (no clobber).
    for b in (b0, b1):
        assert b.clip.exists() and b.proprio.exists()
        assert b.sprite.exists() and b.meta.exists()
    assert b0.clip.parent != b1.clip.parent  # ep0/ and ep1/ are separate dirs

    # The authoritative episode_meta.json carries the distinct dataset offsets,
    # proving the two bundles describe two real, different episodes.
    import json

    j0 = json.loads(b0.meta.read_text())
    j1 = json.loads(b1.meta.read_text())
    assert j0["episode_index"] == 0 and j1["episode_index"] == 1
    assert j0["dataset_from_index"] != j1["dataset_from_index"]
    assert j0["dataset_from_index"] == get_episode_meta(droid_root, 0).dataset_from_index
```

**A2 — Run it (default: skipped).** This is the outcome you can stand behind on any machine, including this venv:

```
backend/.venv/bin/pytest backend/tests/embodied/test_droid_100_integration.py -v
```

Expected output (default, flag unset): `3 skipped` (the `pytestmark` skips all three before collection of HF deps). No network, no error.

**A3 — Run it gated (aspirational; requires network + installed HF/pyarrow/ffmpeg).**

```
XINGJU_RUN_HF_TESTS=1 backend/.venv/bin/pytest backend/tests/embodied/test_droid_100_integration.py -v
```

Expected output (with deps + network): `3 passed`. If `huggingface_hub`/`pyarrow`/`ffmpeg` are missing even with the flag set, the `droid_root` fixture skips cleanly rather than erroring.

**A4 — Commit.**

```
git add backend/tests/embodied/test_droid_100_integration.py
git commit -m "test(embodied): network-gated droid_100 reader+materializer integration

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

Expected: one commit on `embodied/labeler`.

---

### Task B — End-to-end TestClient flow over the synthetic fixture (non-clobber + lossless)

The real gate here is **B3** from the readiness review: POSTing episode 1 must NOT wipe episode 0. The old behavior was full-replace; the contract POST is read-modify-write keyed by `episode_index`. So the sequence is deliberately: POST ep0 → POST ep1 → **GET ep0 and assert it survived** → GET ep1 → assert distinct → read both back through the **fork's** `read_segments` and assert `success` round-trips losslessly.

**B1 — Write the e2e test.**

File: `backend/tests/embodied/test_e2e_flow.py` (new)

```python
"""End-to-end TestClient flow over a synthetic LeRobot dataset.

Proves the Phase-6 spine end to end against the *assembled* system:
  GET /datasets -> sees the recorded dataset
  GET /datasets/{id}/episodes -> >1 episode
  GET /datasets/{id}/episodes/{ix} -> materialized bundle URLs + meta
  POST segments for ep0, then ep1 -> ep1 must NOT clobber ep0 (B3 fix)
  GET back per episode -> distinct sets
  read with the fork's read_segments -> lossless (success preserved)

Requires pyarrow + ffmpeg (deps of the fixture builder it imports). They are
hard prerequisites of build_synthetic_lerobot_dataset, so we skip the whole
module cleanly if absent rather than erroring at collection.
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

pytest.importorskip("pyarrow")
if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
    pytest.skip("ffmpeg/ffprobe not on PATH", allow_module_level=True)

from tests.embodied.fixtures import build_synthetic_lerobot_dataset

# The fork is a separate repo, off the backend import path. Insert its src so
# we can round-trip through the canonical read_segments; skip if absent.
_FORK_SRC = Path("/Users/peter/Downloads/project/lerobot-trajectory-qc/src")
if _FORK_SRC.is_dir() and str(_FORK_SRC) not in sys.path:
    sys.path.insert(0, str(_FORK_SRC))
read_segments = pytest.importorskip("lerobot.annotations.io").read_segments


@pytest.fixture
def dataset_root(tmp_path) -> Path:
    return build_synthetic_lerobot_dataset(tmp_path / "ds", n_episodes=2, fps=10)


@pytest.fixture
def client(dataset_root, tmp_path, monkeypatch):
    """App with the embodied router, pointed at the synthetic recorded dataset."""
    monkeypatch.setenv("XINGJU_EMBODIED_DATASET_ROOT", str(dataset_root))
    monkeypatch.setenv("XINGJU_EMBODIED_CACHE_ROOT", str(tmp_path / "cache"))
    from api.embodied.routes import router

    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def _auth(ann: str) -> dict[str, str]:
    return {"X-Annotator-Id": ann}


def _seg(ann: str, ep: int, start: int, end: int, skill: str, success):
    return {
        "annotator_id": ann, "episode_index": ep, "start_frame": start,
        "end_frame": end, "skill_id": skill, "success": success,
    }


def test_e2e_two_episode_flow_is_distinct_and_lossless(client, dataset_root):
    ann = str(uuid4())

    # 1) Discover the recorded dataset.
    r = client.get("/api/embodied/datasets")
    assert r.status_code == 200, r.text
    ids = [d["id"] for d in r.json()]
    assert "recorded" in ids
    dataset_id = "recorded"

    # 2) List episodes — must be >1.
    r = client.get(f"/api/embodied/datasets/{dataset_id}/episodes")
    assert r.status_code == 200, r.text
    episodes = r.json()
    assert len(episodes) == 2
    assert {e["episode_index"] for e in episodes} == {0, 1}

    # 3) Fetch each episode bundle (materialize-if-needed).
    for ix in (0, 1):
        r = client.get(f"/api/embodied/datasets/{dataset_id}/episodes/{ix}")
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["video_url"] and body["sprite_url"] and body["proprio_url"]
        assert body["meta"]["episode_index"] == ix

    # 4) POST ep0, then ep1. ep1 MUST NOT clobber ep0 (B3 read-modify-write).
    ep0_segs = [_seg(ann, 0, 0, 5, "reach", True),
                _seg(ann, 0, 5, 9, "grasp", False)]
    ep1_segs = [_seg(ann, 1, 1, 4, "place", True)]
    for ep, segs in ((0, ep0_segs), (1, ep1_segs)):
        r = client.post("/api/embodied/segments", json={
            "dataset_id": dataset_id, "episode_id": "recorded",
            "annotator_id": ann, "segments": segs,
        }, headers=_auth(ann))
        assert r.status_code == 200, r.text
        assert r.json()["written"] == len(segs)

    # 5) GET ep0 back — it survived the ep1 write (the actual B3 gate).
    r = client.get(
        f"/api/embodied/segments?dataset_id={dataset_id}"
        f"&episode_id=recorded&episode_index=0&annotator_id={ann}",
        headers=_auth(ann),
    )
    assert r.status_code == 200, r.text
    got0 = r.json()
    assert len(got0) == 2
    assert {g["skill_id"] for g in got0} == {"reach", "grasp"}
    assert all(g["episode_index"] == 0 for g in got0)

    # 6) GET ep1 back — distinct from ep0.
    r = client.get(
        f"/api/embodied/segments?dataset_id={dataset_id}"
        f"&episode_id=recorded&episode_index=1&annotator_id={ann}",
        headers=_auth(ann),
    )
    assert r.status_code == 200, r.text
    got1 = r.json()
    assert len(got1) == 1
    assert got1[0]["skill_id"] == "place"
    assert got1[0]["episode_index"] == 1

    # 7) Lossless: read the on-disk fork-native JSONL via the canonical reader.
    #    Both episodes share one per-annotator file; success must round-trip.
    jsonl = (dataset_root / "meta" / "annotations" / ann
             / "subtask_segments.v1.jsonl")
    on_disk = read_segments(jsonl)
    assert len(on_disk) == 3  # 2 from ep0 + 1 from ep1, no clobber
    by_skill = {s.skill_id: s for s in on_disk}
    assert by_skill["reach"].success is True
    assert by_skill["grasp"].success is False
    assert by_skill["place"].success is True
    assert by_skill["place"].episode_index == 1
```

**B2 — Run it.**

```
backend/.venv/bin/pytest backend/tests/embodied/test_e2e_flow.py -v
```

Expected output (with `pyarrow`+`ffmpeg`+fork present, i.e. on the assembled Phase 1–5 venv): `1 passed`. On a venv missing `pyarrow` or `ffmpeg`, the module skips cleanly (`1 skipped` / collection-skip) rather than erroring — but the assembled-system expectation is **pass**.

**B3 — Confirm the full embodied suite stays green (existing 19 tests + new).**

```
backend/.venv/bin/pytest backend/tests/embodied/ -v
```

Expected output: the existing 19 schema/route tests pass, plus `test_e2e_flow.py` (1) and `test_droid_100_integration.py` (3 skipped by default). No prior test regresses.

**B4 — Commit.**

```
git add backend/tests/embodied/test_e2e_flow.py
git commit -m "test(embodied): e2e two-episode flow — non-clobber + lossless success round-trip

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

Expected: one commit on `embodied/labeler`.

---

### Task C — Docs

Doc-only; verification is "the edited file contains the change," no test.

**C1 — Mark P0/P1 done in the readiness review.**

File: `docs/embodied/robot-connection-readiness-2026-06-05.md` — insert a status block immediately **after** the line `## Verdict: NO-GO as-is — but the gap is bounded, not a rewrite` (keep the original verdict text intact below it for history; add the dated update above the prose).

Edit — `old_string`:

```
## Verdict: NO-GO as-is — but the gap is bounded, not a rewrite
```

`new_string`:

```
## Verdict: NO-GO as-is — but the gap is bounded, not a rewrite

> **STATUS UPDATE — 2026-06-06 (Phases 1–6 landed):** The P0 "episode spine" and
> P1 silent-correctness items are **done**, lifting the scoped NO-GO for the
> dominant case (local LeRobot v3.0 batch, DROID-shaped):
> - **P0-1 / B1 (ingestion door):** `GET /api/embodied/datasets`,
>   `…/datasets/{id}/episodes`, `…/episodes/{ix}` (materialize-if-needed) +
>   a `StaticFiles` mount over `XINGJU_EMBODIED_CACHE_ROOT`. Reader is
>   `backend/api/embodied/lerobot_reader.py` (pure parquet/json, no ffmpeg).
> - **P0-2 / B3 (episode addressing):** frontend reads `?dataset=&episode=`;
>   `commitSegment` stamps the real `currentEpisodeIndex`; POST/GET carry
>   `dataset_id`. Per-`episode_index` read-modify-write — no cross-episode
>   clobber (gated by `backend/tests/embodied/test_e2e_flow.py`).
> - **P0-3 / B2 (import generalization):** `episode_materializer.py` reads a
>   **local** root, writes a per-episode bundle (`clip.mp4`, `proprio.json`,
>   `sprite.png`, `episode_meta.json`) keyed by `episode_index`; camera key /
>   proprio channels are parameters, not `state[-1]` hardcodes.
> - **P1-4 / H1 + P1-5 / H2:** authoritative `total_frames`/`fps`/
>   `dataset_from_index` come from `info.json` + `meta/episodes/*.parquet`;
>   POST rejects `end_frame > total_frames`.
> - **Real-dataset proof:** `test_droid_100_integration.py` (network-gated,
>   `XINGJU_RUN_HF_TESTS=1`) lists >1 droid_100 episode and materializes two
>   with distinct row-offsets / from-timestamps.
>
> **Still open (not connect-blockers, tracked elsewhere):** durable storage +
> backup + 2-tab concurrency guard (H3/M7), real auth (M4), arm-morphology
> config beyond DROID (M3 — see backend README "Arm-morphology config TODO").
> Non-DROID morphology / bimanual / multi-camera remains a known gap.
```

**C2 — Add a backend README "Running locally" + config note.**

File: `backend/README.md` (new). Complete content:

```markdown
# Xingju backend

FastAPI app (`backend/api/main.py`), uvicorn on `:8001`. The static page is
served separately on `:8000`. The embodied-AI labeler reads recorded LeRobot
datasets and persists sub-task segments fork-native under
`<dataset_root>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl`.

## Running locally

```bash
# Both halves (static :8000 + uvicorn :8001 from backend/.venv):
scripts/dev.sh
# Then open: http://localhost:8000/embodied.html?dataset=demo&episode=0
```

`scripts/dev.sh` activates `backend/.venv`. If it does not exist:

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -e "backend[dev]"
backend/.venv/bin/pip install pyarrow huggingface_hub   # embodied reader/import
# ffmpeg/ffprobe must be on PATH (macOS: brew install ffmpeg).
```

## Configuring a recorded dataset

Point the labeler at one recorded `LeRobotDataset` root (the recorder's
`cfg.dataset.root`):

| Env var | Purpose | Default |
|---|---|---|
| `XINGJU_EMBODIED_DATASET_ROOT` | One recorded LeRobot dataset root. Set → `GET /datasets` adds `id="recorded"`. | unset (demo only) |
| `XINGJU_EMBODIED_CACHE_ROOT` | Materializer cache (per-episode bundles). | `backend/data/embodied_cache` |
| `XINGJU_EMBODIED_DATA_ROOT` | Demo annotation fallback root. | (existing) |
| `XINGJU_CORS_ORIGINS` | Comma-split CORS origins. | the localhost dev list |

```bash
XINGJU_EMBODIED_DATASET_ROOT=/data/robot/run_2026_06_06 scripts/dev.sh
```

## Tests

```bash
backend/.venv/bin/pytest backend/tests/embodied/ -v
# Network-gated droid_100 integration (downloads lerobot/droid_100):
XINGJU_RUN_HF_TESTS=1 backend/.venv/bin/pytest \
    backend/tests/embodied/test_droid_100_integration.py -v
```

## Arm-morphology config TODO

The materializer currently defaults to the DROID morphology: primary camera
`observation.images.exterior_image_1_left` and proprio = the last
`observation.state` dimension (gripper). For a different robot you must
configure, per dataset:

- **camera key** — which `observation.images.*` feed to clip (`camera_key=` arg).
- **proprio channels** — which `observation.state` indices to plot
  (`proprio_channels=` arg) — not blindly `state[-1]`.
- **fps** — sourced from `meta/info.json`; fail loud if absent rather than
  assuming 15.

Bimanual / multi-camera datasets need the richer multi-channel UI (gap-analysis
Gap A) before they are first-class. Until then, non-DROID morphologies are
unsupported.
```

**C3 — Commit.**

```
git add docs/embodied/robot-connection-readiness-2026-06-05.md backend/README.md
git commit -m "docs(embodied): mark P0/P1 done; backend README + arm-morphology config TODO

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

Expected: one commit on `embodied/labeler`.

---

### Phase 6 done — verification checklist

- `backend/.venv/bin/pytest backend/tests/embodied/ -v` → 19 prior + 1 e2e pass; 3 droid_100 skipped. No regressions.
- `XINGJU_RUN_HF_TESTS=1 …test_droid_100_integration.py` → 3 passed (network + deps present).
- `docs/embodied/robot-connection-readiness-2026-06-05.md` carries the 2026-06-06 P0/P1-done status block; `backend/README.md` exists with run + config + morphology-TODO.
