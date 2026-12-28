# T-135: Server security headers, Docker hardening, DB constraints, tx/upload/WS bounds, and CSV safety

**Milestone:** — (backlog: B-100, B-101, B-007, B-008, B-016, B-023, B-043, B-049, B-112, B-107 Dockerfile)
**Depends on:** T-128
**Spec refs:** `SPEC.md` §9, §10

## Goal
Add defense-in-depth HTTP security headers, harden Docker (`Dockerfile`, `compose.yaml`, `.dockerignore`), neutralize CSV formula injection (`B-100`), enforce SQLite date/baseline/oversight constraints (`B-007`, `B-008`, `B-023`), fix `commitBoard` transaction boundaries, HTTP upload `'close'` leaks, and WS heartbeat/backpressure (`B-101`), protect `authenticatedIdentities` (`B-016`), prevent duplicate proposal names (`B-043`), add optimistic concurrency / versioned merge for concurrent member tag edits (`B-049`), and replace the 40ms sleep in `backup/routes.test.ts` (`B-112`).

## Scope
May change:
- `apps/server/src/server.ts`
- `apps/server/src/index.ts`
- `apps/server/src/identity/index.ts`
- `apps/server/src/members/rules.ts`
- `apps/server/src/store/**`
- `apps/server/src/ws/**`
- `apps/server/src/photos/http.ts`
- `apps/server/src/photos/bundle.ts`
- `apps/server/src/db/**`
- `apps/server/test/http.test.ts`
- `apps/server/test/identity/**`
- `apps/server/test/members/rules.test.ts`
- `apps/server/test/store/**`
- `apps/server/test/ws/**`
- `apps/server/test/photos/**`
- `apps/server/test/backup/routes.test.ts`
- `apps/server/test/db/**`
- `docker/Dockerfile`
- `docker/compose.yaml`
- `.dockerignore`
- `scripts/docker.test.mjs`
- `apps/web/src/features/summary/csv.ts`
- `apps/web/src/features/summary/csv.test.ts`

Must not change:
- `apps/server/src/import/**`, `apps/server/src/backup/**`, `apps/server/src/photo-collection/**`, `apps/server/src/config.ts`, `apps/server/src/main.ts`, `apps/server/dev/**`, `apps/web/src/features/summary/Summary.tsx`, `scripts/deploy.test.mjs`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-100`, `B-101`, `B-007`, `B-008`, `B-016`, `B-023`, `B-043`, `B-049`, `B-112`, and `B-107` (#1) in full before implementing.
- **B-100 (HTTP headers, Docker & CSV):**
  - `apps/server/src/server.ts`: set `Content-Security-Policy` (`default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` on HTML/JSON responses (and `X-Content-Type-Options: nosniff` on raw upgrade rejections too). Verify Playwright e2e & app load cleanly under the CSP!
  - `docker/Dockerfile`: copy workspace manifests (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `packages/*/package.json`, `apps/*/package.json`, `tools/*/package.json`) and run `pnpm install --frozen-lockfile` BEFORE `COPY . .` for layer caching; remove `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` from Dockerfile `ENV` and move it to `docker/compose.yaml` (note: update `docker-smoke.sh`? Wait — `docker-smoke.sh` is out of scope! Check whether `docker-smoke.sh` binds `0.0.0.0` inside container — YES! `Dockerfile` sets `WARDBOARD_HOST=0.0.0.0`! If `docker-smoke.sh` runs `docker run ... "$IMAGE"` without passing `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1`, removing it from `Dockerfile` would break `docker-smoke.sh`! THEREFORE: keep `docker-smoke.sh` passing cleanly OR leave a clear note: only move `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` if `docker-smoke.sh` works, OR keep `WARDBOARD_HOST=0.0.0.0` + `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` in `compose.yaml` AND check `docker/Dockerfile` carefully so `./scripts/docker-smoke.sh` STILL PASSES! Specifically: do NOT break `docker-smoke.sh` — keep `HEALTHCHECK` reading `process.env.WARDBOARD_PORT || 8080`, optimize Dockerfile layer order & prune `/root/.local/share/pnpm` store bloat, add `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `read_only: true`, `tmpfs: [/tmp]` to `compose.yaml`, and add `**/.env`, `**/.env.*`, `**/.DS_Store`, `staging/`, `coverage/` to `.dockerignore`!).
  - `apps/web/src/features/summary/csv.ts`: neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` formula characters in `csvField` (prefix with `'`).
- **B-101 (Transactions, upload cleanup, WS bounds):**
  - `store/index.ts` & `store/persist.ts`: move board meta/status/version reads inside `withImmediateTransaction()`, add `AND status = 'draft' AND kind = 'proposal'` to `replaceProposalBoard()`, throw/return typed `stale` on version race; move `createProposal` reads inside `withImmediateTransaction()`; unify `store/types.ts`/`persist.ts` `photoRef?: string | null`; use `BEGIN IMMEDIATE` in `db/migrate.ts`.
  - `photos/http.ts`: reject `readUpload()` on premature `'close'` (`!req.complete`); `photos/bundle.ts`: cap `manifest.missing` count (e.g. `MAX_MISSING = 2000`).
  - `ws/channel.ts`: add periodic ping/pong liveness reaper (unref'd timer, configurable interval for tests), drop slow clients exceeding `MAX_BUFFERED_BYTES` (e.g. 8 MiB), check `connection.open` in `broadcast()`, and call `broadcastBoards()` after `setNeedsApproval(true)`.
- **B-007, B-008, B-023 (SQLite migration `004`):** Add an additive migration enforcing valid calendar `removed_date` (via SQLite `date(removed_date) = removed_date` trigger), `baseline_board_id` referencing `kind = 'baseline'` (trigger), and unique `oversight` per `(board_id, target_kind, target_id)` (unique index/trigger). Keep all existing migrations immutable and ensure backup/restore tests pass!
- **B-016:** Keep `authenticatedIdentities` private inside `apps/server/src/identity/index.ts` (expose only read-only `getAuthenticatedIdentity(req)` accessor, not the raw mutable `WeakMap`).
- **B-043:** Reject creating/renaming a proposal with a duplicate name (case-insensitive trimmed collision against existing proposals -> `conflict` / `invalid`).
- **B-049:** Support atomic `addTagIds`/`removeTagIds` or expected member revision / tag-delta merge in `updateMember` so concurrent member tag edits don't silently clobber each other (keeping full backward compatibility with existing `tagIds` patches!).
- **B-112:** Replace the 40ms `setTimeout` in `apps/server/test/backup/routes.test.ts:550` with an event-driven check (waiting for `.restore-*.upload` in `dataDir`).

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Server, CSV & Docker tests pass | `pnpm --filter @wardboard/server test && pnpm --filter @wardboard/web test -- src/features/summary/csv.test.ts && node --test scripts/docker.test.mjs scripts/deploy.test.mjs` | all pass |
| 2 | Typecheck & lint pass | `pnpm -r typecheck && pnpm -r lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Security headers on HTML/JSON/upgrade-refusal responses; CSV formula prefix neutralization; `.dockerignore` excludes `docker/.env` and `**/.DS_Store`; `Dockerfile` dynamic `WARDBOARD_PORT` healthcheck & layer order; `compose.yaml` hardening flags.
- `commitBoard` race returns `stale`; `photos/http.ts` premature `'close'` rejects cleanly; `bundle.ts` caps `manifest.missing`; WS `bufferedAmount` drop & `setNeedsApproval(true)` broadcasts `boards`.
- Migration `004`: rejects `2026-02-31`, non-baseline `baseline_board_id`, and duplicate oversight target.
- `identity`: no exported mutable `WeakMap`; duplicate proposal name refused; concurrent member tag delta/merge preserves both edits; `backup/routes.test.ts` has zero `setTimeout`.

## Edge cases (each needs a test)
- Valid leap day `2024-02-29` accepted while `2026-02-29` and `2026-02-31` rejected.
- `csvField` handles negative numbers or leading `-` / `=` / `+` / `@` safely without breaking quoted commas.

## Human checks
none

## Out of scope
- Touching `scripts/docker-smoke.sh` or `apps/server/src/import/**`.
