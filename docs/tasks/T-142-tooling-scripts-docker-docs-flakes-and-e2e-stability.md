# T-142: Tooling, scripts, Docker/docs cleanup, server job.test.ts flakes, and e2e stability

**Milestone:** — (backlog: B-003, B-006, B-009, B-013, B-017, B-020, B-052, B-053, B-067, B-074, B-107, B-109, B-114, B-115)
**Depends on:** T-135
**Spec refs:** `SPEC.md` §13, §14, `AGENTS.md`

## Goal
Resolve all remaining tooling, script, Docker, documentation, server-test flake, and e2e-stability backlog items: fix `env-check` `.node-version` vs `engines.node` consistency (`B-003`), add e2e server teardown test (`B-006`), fix `docs/tasks/_TEMPLATE.md` Vitest filtering (`B-009`), pin `docker rm -f -v` anonymous-volume cleanup (`B-013`), pin OpenCode `"not a different model"` wording (`B-017`), strengthen gate structural tests against early `exit 0`/`set +e` & fake PATH `date` (`B-020`), pin `e2e-slot.pl` literal `/tmp/wardboard-e2e-slots` default & recursive `mkpath`/symlink guard (`B-053`, `B-107`), harden `start-proposal.spec.ts` `exact: true` (`B-074`), investigate and harden `board-views.spec.ts`, `board-shell.spec.ts`, and `editing.capture.ts` drags under load (`B-052`, `B-067`), guard `ensure-playwright.test.mjs` against lock-test hangs (`B-109`), fix both flaky polling loops in `apps/server/test/photo-collection/job.test.ts` (`B-114`), move `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` out of `docker/Dockerfile` into `scripts/docker-smoke.sh` (`B-115`), add `VITE_DISABLE_PREVIEWS=1` to `docker/Dockerfile` build stage, and refresh stale docs/scripts (`B-107`).

## Scope
May change:
- `scripts/env-check.mjs`
- `scripts/env-check.test.mjs`
- `scripts/e2e-slot.pl`
- `scripts/e2e-slot.test.mjs`
- `scripts/docker-smoke.sh`
- `scripts/docker.test.mjs`
- `scripts/verify-hook.sh`
- `scripts/verify-hook.test.mjs`
- `scripts/setup.sh`
- `scripts/opencode-model.test.mjs`
- `scripts/ensure-playwright.test.mjs`
- `scripts/e2e-server-teardown.test.mjs`
- `docker/Dockerfile`
- `docs/deploy.md`
- `docs/agents/README.md`
- `docs/tasks/_TEMPLATE.md`
- `README.md`
- `SPEC.md`
- `apps/server/test/photo-collection/job.test.ts`
- `apps/web/e2e/start-proposal.spec.ts`
- `apps/web/e2e/board-shell.spec.ts`
- `apps/web/e2e/board-views.spec.ts`
- `apps/web/e2e/gui/editing.capture.ts`

Must not change:
- `apps/web/src/**`, `apps/server/src/**`, `packages/**`, `tools/**`, `docs/design/**`, `docs/import/**`, `scripts/import-guide.test.mjs`, `scripts/ledger-check.mjs`, `scripts/antigravity-model.test.mjs`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-003`, `B-006`, `B-009`, `B-013`, `B-017`, `B-020`, `B-052`, `B-053`, `B-067`, `B-074`, `B-107`, `B-109`, `B-114`, and `B-115` in full before implementing.
- **B-114 (`apps/server/test/photo-collection/job.test.ts`):** Replace BOTH fixed-iteration zero-delay spin loops (`until()` lines 227–246 with 40 loopback GETs, and lines 832–837 with 100 `setImmediate` ticks) with bounded wall-clock deadline async polling (e.g., 5–10ms async yields up to 3000ms) or event-driven completion barriers so `job.test.ts` never flakes under heavy parallel `pnpm -r test` load.
- **B-115 & B-107 (`docker/Dockerfile` & `scripts/docker-smoke.sh`):**
  - Pass `-e WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` on `docker run` in `scripts/docker-smoke.sh` and remove `ENV WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` from `docker/Dockerfile` (it is already explicitly set in `docker/compose.yaml`); add a structural test in `scripts/docker.test.mjs` asserting `Dockerfile` does not enable `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` by default.
  - Set `ENV VITE_DISABLE_PREVIEWS=1` in the `build` stage of `docker/Dockerfile` so production Docker builds omit dev/preview/gallery chunks (pairs with `T-139`, harmless before `T-139` merges).
  - Add `.env`/`.DS_Store` exclusion check in `scripts/docker-smoke.sh` alongside `fixtures/` and `tools/`.
- **B-013 & B-020 (`scripts/docker.test.mjs`):**
  - Pin `docker rm -f -v` anonymous-volume cleanup in `scripts/docker-smoke.sh`.
  - Assert `scripts/verify.sh` has no `exit`/`return` outside `on_exit` (so an early `exit 0` cannot skip later steps), assert `scripts/docker-smoke.sh` keeps `set -euo pipefail` and contains no `set +e`, and symlink `date` into the daemon-unreachable test's fake `PATH` so the "no `build` invocation" assertion is genuinely exercised.
- **B-003 (`scripts/env-check.mjs` & `env-check.test.mjs`):** Ensure `env-check.mjs` (and its tests) verifies that `.node-version` satisfies `package.json`'s `engines.node` and never emits a contradictory install hint when they disagree.
- **B-006 (`scripts/e2e-server-teardown.test.mjs`):** Add a real test importing/invoking `apps/web/e2e/support/server.ts`'s `startCheckoutServer()` + `stop()`, asserting the server responds on `/api/health` while up, and after `stop()` the temporary data directory is removed AND the TCP port refuses connections.
- **B-009 (`docs/tasks/_TEMPLATE.md`):** Update the example acceptance command from `test -- <name>` to `pnpm --filter <pkg> exec vitest run <path>` (noting why Vitest ignores args after `--`).
- **B-017 (`scripts/opencode-model.test.mjs`):** Pin the `"not a different model"` negation in `.opencode/agents/controller.md` so rewording it to require a different model fails the test.
- **B-053 & B-107 (`scripts/e2e-slot.pl`, `e2e-slot.test.mjs`, `verify-hook.sh`, `verify-hook.test.mjs`, `setup.sh`):**
  - In `scripts/e2e-slot.pl`: use `File::Path::make_path` (recursive `mkpath`) and refuse a symlinked slot directory; add a test in `scripts/e2e-slot.test.mjs` pinning the literal `/tmp/wardboard-e2e-slots` default even when `TMPDIR` is overridden (and testing nested dir creation + symlink refusal).
  - In `scripts/verify-hook.sh`: trap `INT` and `TERM` in addition to `EXIT` so temp files are cleaned up on interrupt; add a test in `scripts/verify-hook.test.mjs`.
  - In `scripts/setup.sh:24`: update the stale comment/hint saying Docker is optional (Docker smoke is mandatory in `verify.sh` since T-067).
- **B-109 (`scripts/ensure-playwright.test.mjs`):** Race `firstInstallStarted` against `first` in the concurrent-lock test so a regression skipping `install()` fails immediately instead of hanging until `--test-timeout`.
- **B-107 docs (`docs/deploy.md`, `docs/agents/README.md`, `README.md`, `SPEC.md`):**
  - `docs/deploy.md`: remove stale "future T-022/T-028" phrasing (keep all `scripts/deploy.test.mjs` assertions green — verify `node --test scripts/deploy.test.mjs`!). Note: `scripts/deploy.test.mjs` has an assertion `the runbook notes a pre-T-022 image leaves the admin variable inert` — keep that exact operational note intact while refreshing any genuinely stale future-tense text!
  - `docs/agents/README.md:252`: fix the stale reference to `docs/tasks/evidence/T-135.md` (which was an unrelated Playwright cache note, whereas `T-135` is server security/Docker — reference the real evidence file or remove the broken citation cleanly without breaking `scripts/antigravity-model.test.mjs` or `scripts/opencode-model.test.mjs`).
  - `README.md:19-21`: remove stale `"from T-003/T-006 onward"` phrasing (keep `scripts/import-guide.test.mjs` green!).
  - `SPEC.md` §13: mark resolved open questions (#1, #3, #6, #7) with brief status notes reflecting completed milestones 1–8 (without altering `SPEC.md` §15 operator prompt text checked by `scripts/import-guide.test.mjs`).
- **B-074, B-052, B-067 (e2e hardening):**
  - `apps/web/e2e/start-proposal.spec.ts:46`: match the Current radio with `{ name: 'Current', exact: true }`.
  - `apps/web/e2e/board-shell.spec.ts`, `board-views.spec.ts`, and `apps/web/e2e/gui/editing.capture.ts`: replace any fragile fixed-step drags or race-prone pre-settle clicks with waits on observable settled state (do not add retries or loosen assertions), and run `--repeat-each=5` via `scripts/e2e-slot.pl` on `board-shell.spec.ts` and `board-views.spec.ts` (including `phone-webkit`) to verify stability under the isolated worker harness!

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Script & server tests pass | `node --test scripts/ && pnpm --filter @wardboard/server exec vitest run test/photo-collection/job.test.ts` | all pass |
| 2 | Repeated e2e stability check (`B-052`/`B-067`) | `cd apps/web && ../../scripts/e2e-slot.pl pnpm exec playwright test -c e2e/playwright.config.ts e2e/board-shell.spec.ts e2e/board-views.spec.ts e2e/start-proposal.spec.ts --repeat-each=5` | all pass, 0 flakes |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `scripts/env-check.test.mjs`: `.node-version` outside `engines.node` fails with non-contradictory message.
- `scripts/e2e-server-teardown.test.mjs`: `startCheckoutServer()` + `stop()` deletes temp data dir and closes listening port.
- `scripts/docker.test.mjs`: pins `docker rm -f -v`, rejects early `exit 0` in `verify.sh`, rejects `set +e` in `docker-smoke.sh`, symlinks `date` in daemon-unreachable test, and asserts `Dockerfile` omits `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1`.
- `scripts/opencode-model.test.mjs`: pins `"not a different model"` negation.
- `scripts/e2e-slot.test.mjs`: pins literal `/tmp/wardboard-e2e-slots` default with overridden `TMPDIR`, recursive dir creation, and symlink refusal.
- `scripts/verify-hook.test.mjs`: cleans temp file on `TERM` signal.
- `scripts/ensure-playwright.test.mjs`: fails fast if `first` resolves without invoking `install()`.

## Edge cases (each needs a test)
- `e2e-slot.pl` refuses when the slot directory path is a symlink.
- `start-proposal.spec.ts` selects `'Current'` with `exact: true` even when a proposal name contains `"current"`.

## Human checks
none

## Out of scope
- Touching `apps/web/src/**`, `apps/server/src/**`, `packages/core/**`, or `docs/design/**`.
