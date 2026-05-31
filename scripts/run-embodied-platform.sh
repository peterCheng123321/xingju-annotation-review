#!/usr/bin/env bash
#
# run-embodied-platform.sh — boot the 具身平台运营台 ("Ground Control") backend
# with the SPA served same-origin so live writes work end-to-end.
#
#   App:     http://127.0.0.1:8099/app/
#   API:     http://127.0.0.1:8099/api/embodied-platform/...
#
# DEV LOGIN PASSCODE: ground-control-dev
#   In the app's 登录 form enter an actor name, pick a write role, and use the
#   passcode above. This is a DEV-ONLY boundary — front it with real SSO in
#   production. Do not ship this passcode.
#
set -euo pipefail

REPO_ROOT="/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform"
BACKEND_DIR="${REPO_ROOT}/backend"
VENV_PY="/Users/peter/Downloads/project/projects/backend/.venv/bin/python"

# Dev-only auth material. The signature secret backs sign_principal(); the login
# passcode guards POST /api/embodied-platform/session.
export XINGJU_EMBODIED_PLATFORM_AUTH_SECRET="ground-control-dev-secret"
export XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE="ground-control-dev"
export XINGJU_EMBODIED_PLATFORM_DATA_ROOT="${BACKEND_DIR}/data/embodied_platform"

mkdir -p "${XINGJU_EMBODIED_PLATFORM_DATA_ROOT}"

echo "具身平台运营台 — Ground Control"
echo "  app:    http://127.0.0.1:8099/app/"
echo "  login passcode (dev): ${XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE}"
echo "  data root: ${XINGJU_EMBODIED_PLATFORM_DATA_ROOT}"
echo

cd "${BACKEND_DIR}"
exec "${VENV_PY}" -m uvicorn api.main:app --port 8099
