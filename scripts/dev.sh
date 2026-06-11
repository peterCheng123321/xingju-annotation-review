#!/usr/bin/env bash
# Legacy handoff: the standalone labeler has moved into the unified platform.
#
# Usage:  ./scripts/dev.sh
# Env (optional):
#   XINGJU_EMBODIED_DATASET_ROOT  recorded LeRobotDataset root (enables "recorded")
#   XINGJU_EMBODIED_CACHE_ROOT    materializer cache (default backend/data/embodied_cache)
#   XINGJU_CORS_ORIGINS           comma-split CORS allow-list
#
# Ctrl-C stops the unified platform server.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIFIED_RUNNER="$ROOT/../embodied-platform-console/scripts/run.sh"

if [ ! -x "$UNIFIED_RUNNER" ]; then
  echo "ERROR: unified platform runner not found at $UNIFIED_RUNNER" >&2
  echo "Open the merged labeler from the unified platform:" >&2
  echo "  http://127.0.0.1:8099/labeler/?dataset=demo&episode=0" >&2
  exit 1
fi

echo "[dev] standalone labeler retired"
echo "[dev] unified platform -> http://127.0.0.1:8099/app/"
echo "[dev] unified labeler -> http://127.0.0.1:8099/labeler/?dataset=demo&episode=0"
exec "$UNIFIED_RUNNER"
