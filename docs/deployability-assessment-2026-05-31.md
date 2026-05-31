# Can we massively deploy this? — Deployability assessment (2026-05-31)

**Short answer: not as-is.** The platform is built (correctly, per the North Star) as a **single-node internal
tool**. One architectural layer — storage — is a hard blocker for horizontal scale. The good news: the app tier
is otherwise stateless, so once storage moves to a real DB, scaling out is straightforward.

## The hard blocker — storage (code-grounded)
`backend/api/embodied_platform/repository.py`: every mutation reads the **entire** `state.json`, mutates it in
memory, and **rewrites the whole file** under an **exclusive `fcntl.flock` (LOCK_EX)** via tmp + `os.replace`.
- **Writes are globally serialized** — one writer at a time across the *whole* platform — and **O(total state
  size)** each. Throughput collapses as data grows and under concurrency.
- **`flock` is per-host, per-file.** Multiple backend instances (the whole point of "massive") cannot coordinate:
  over network storage flock is unreliable; over separate storage they diverge. So **you cannot safely run >1
  instance** today.
- No replication, sharding, indexes, partial reads, or transactions — the entire platform's data is one JSON blob.
- Run model is a **single `uvicorn` process**, no `--workers`/gunicorn (`scripts/run-embodied-platform.sh`).
- There is **no database** in this module — ironically the repo already wires Postgres for the `events` module
  (`backend/api/db.py`), so the migration target already exists.

## Identity / multi-tenancy gaps for scale
- Single shared **HMAC secret**; a dev-passcode `/session` login. No per-user accounts, no SSO/OIDC, **no token
  expiry/rotation/nonce** (signatures are permanent — flagged by the red-team), **no multi-tenancy / data
  isolation**, no rate limiting.

## Ops gaps
- No Dockerfile / compose / CI, no metrics/observability/tracing, no migrations, no backups, localhost-only CORS,
  no TLS, dev secret hardcoded in the run script.

## What already scales
- The **frontend** (static no-build PWA + offline fallback) is CDN-able and fine.
- The **API tier is otherwise stateless** — auth lives in signed headers, no server-side session store — so once
  storage is shared, running N replicas behind a load balancer is easy.

## Path to "massively deployable" (priority order)
1. **Replace `JsonRepository` with Postgres** (reuse `db.py`'s async pool): a table per collection (or JSONB),
   row-level writes + indexes + transactions → concurrent writers, multiple instances, no whole-file rewrite.
   **This single change unblocks horizontal scale.** Keep the repository interface so the routes barely change.
   *(Effort: M–L — the interface is already abstracted behind `read/write/mutate`.)*
2. **Real identity + multi-tenancy:** SSO/OIDC → short-lived JWT (expiry+rotation), per-user/role, a `tenant_id`
   scoping all data, rate limiting. Replaces the shared-secret/dev-passcode. *(Effort: L–XL.)*
3. **Run model:** Dockerfile, gunicorn+uvicorn workers, N replicas behind an LB, readiness/liveness, autoscale.
4. **Ops:** Alembic migrations, backups/PITR, OTel metrics+tracing, structured logs, TLS, secrets manager, CI/CD.
5. **Live data** (from the gap analysis): websocket/SSE streaming for a real fleet console at scale.

## Verdict
Excellent **single-instance internal tool** (vertical scale only) — consistent with `NORTH-STAR.md`'s
"single-operator/internal by design." "Massive deploy" is a deliberate **scope expansion** gated on **#1
(Postgres-backed repository)**; until that lands, deploy one instance and scale up, not out.
