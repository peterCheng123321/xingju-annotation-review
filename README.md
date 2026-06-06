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
