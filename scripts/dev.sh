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
# --bind 127.0.0.1: http.server defaults to 0.0.0.0, which would serve the
# whole repo tree to the local network.
( cd "$ROOT" && "$VENV_PY" -m http.server 8000 --bind 127.0.0.1 ) &
STATIC_PID=$!

echo "[dev] backend API  -> http://127.0.0.1:8001 (uvicorn, reload)"
( cd "$ROOT/backend" && "$VENV_PY" -m uvicorn api.main:app --port 8001 --reload ) &
API_PID=$!

wait
