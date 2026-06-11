# Xingju — retired embodied-AI labeler shell

This repo is now a redirect shell plus an archive of design docs and synthetic
research. The standalone labeler and platform have merged into the unified
Embodied Platform Console; use the hosted labeler at
<http://127.0.0.1:8099/labeler/?dataset=demo&episode=0>.

The old `index.html`, `ops.html`, and `embodied.html` files are now
compatibility redirects only. Platform routes go to
<http://127.0.0.1:8099/app/>; temporal labeler routes preserve dataset and
episode query parameters, then go to the unified host.

## Running locally

Nothing to set up in this repo. Start the unified platform host:

```bash
./scripts/dev.sh   # hands off to ../embodied-platform-console/scripts/run.sh
```

Open the labeler at
<http://127.0.0.1:8099/labeler/?dataset=demo&episode=0>. With no extra config it
loads the built-in demo episode.

Open the unified platform at <http://127.0.0.1:8099/app/>.

To label a recorded dataset, point the unified backend at its root and
(optionally) widen CORS, then restart the unified platform runner:

```bash
export XINGJU_EMBODIED_DATASET_ROOT=/path/to/recorded/lerobot/dataset
export XINGJU_CORS_ORIGINS=http://127.0.0.1:8099,http://localhost:8099  # optional
```

The recorded dataset then appears in the episode picker as **recorded**; open it
via `?dataset=recorded&episode=<n>`.

### Tests

```bash
node tests/embodied-design-audit.mjs
```

### History / archaeology

The full pre-retirement tree — the Postgres events schema (append-only
triggers + GDPR erase function), the 13.8k-line landing page, and the
standalone labeler — lives at tag `archive/standalone-platform`. The codex
platform variant lives on branch `codex/embodied-platform`.
