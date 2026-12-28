# B-107: Dockerfile caching/bloat/healthcheck, CI concurrency/timeout/caching/redundant installs, and stale docs/script traps

**Priority:** P2  
**Area:** docker / ci / docs  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-122 (partial: CI), T-123 (partial: docker-smoke), T-142

## Finding

Operational and documentation polish gaps across `docker/`, `.github/workflows/ci.yml`, `scripts/`, and `docs/`:

1. **Dockerfile caching, reproducibility, bloat & healthcheck (`docker/Dockerfile:11, 17-25, 38-39, 65`):** Uses floating `node:26.12-slim` (unpinned patch/digest); `COPY . .` runs before `pnpm install --frozen-lockfile` (invalidating the install layer on every source edit); runtime stage installs global `pnpm` and runs `pnpm install --prod` without pruning `/root/.local/share/pnpm` or using `pnpm deploy`; `HEALTHCHECK` hard-codes port `8080` instead of reading `WARDBOARD_PORT`.
2. **CI workflow gaps (`.github/workflows/ci.yml:1-34`):** No `concurrency` group (rapid pushes run duplicate Playwright+Docker jobs), no `timeout-minutes`, no Playwright browser cache, no `pnpm audit`, mutable major action tags (`@v7`/`@v6`), and redundant execution of `env-check` + `pnpm install` + `playwright install` across `setup.sh`, `verify.sh`, and `tools/collector`'s `test` script.
3. **Script resilience nits (`scripts/e2e-slot.pl:49-68`, `docker-smoke.sh:25-41, 118-127`, `verify-hook.sh:31`, `setup.sh:24`):** `e2e-slot.pl` uses non-recursive `mkdir` and follows symlinks on `/tmp/wardboard-e2e-slots`; `verify-hook.sh` and `docker-smoke.sh` trap only `EXIT` (not `INT`/`TERM`), and `docker-smoke.sh` evaluates `$(date +%s)` three separate times and does not assert `tools/` or `.env`/`.DS_Store` exclusion; `setup.sh:24` still claims Docker is optional (contradicting T-067).
4. **Stale documentation & version drift:** `docs/deploy.md:8, 41, 45, 64, 74, 87, 115` uses floating `alpine:3` / `node:26-slim` and still describes completed T-022/T-028 as future work; `docs/import/guide.md:164-174` Replace JSON example omits `"gender"`; `docs/agents/README.md:247` links to nonexistent `docs/tasks/evidence/T-135.md`; `README.md:19-21` has stale "from T-003/T-006 onward" wording; `SPEC.md` §13 still lists open questions (#1, #3, #6, #7) despite milestones 1–8 being complete; `@types/node` (`26.6.5`) lags `.node-version` (`26.12.0`).

## Risk

Slower Docker builds and CI runs, wasted GitHub Actions minutes, minor leaked temp files on interrupted script runs, and confusing outdated documentation for operators and contributors.

## Direction

- Copy workspace manifests + `pnpm-lock.yaml` before `COPY . .` in `docker/Dockerfile`, prune or use `pnpm deploy` for a smaller runtime image, and read `WARDBOARD_PORT` in `HEALTHCHECK`.
- Add `concurrency`, `timeout-minutes`, Playwright browser caching, and deduplicated install steps in `.github/workflows/ci.yml` / `scripts/`.
- Harden `INT`/`TERM` traps and image-exclusion assertions in `scripts/`, and refresh the stale docs (`docs/deploy.md`, `docs/import/guide.md`, `docs/agents/README.md`, `README.md`).

## Evidence

- `docker/Dockerfile:11, 17-25, 38-39, 65`, `.github/workflows/ci.yml:1-34`
- `scripts/e2e-slot.pl:49-68`, `scripts/docker-smoke.sh:25-41, 118-127`, `scripts/verify-hook.sh:31`, `scripts/setup.sh:24`
- `docs/deploy.md:8-115`, `docs/import/guide.md:164-174`, `docs/agents/README.md:247`, `README.md:19-21`, `SPEC.md:372-382`
