# T-125: Per-worker e2e server isolation and Playwright project filtering

**Milestone:** — (test infrastructure, off-roadmap)
**Depends on:** none
**Spec refs:** none (test infrastructure; AGENTS.md § Test stack, § Parallel work; partial promotion of B-106)

## Goal
Eliminate cross-worker shared-server state contention in `apps/web/e2e/` by giving each Playwright worker its own isolated `CheckoutServer` (removing the `withBeaNoteLock` tmpdir lockfile polling workaround in `phone-profile.spec.ts` and removing the global shared server from `global-setup.ts`), and configure project-level `testMatch`/`testIgnore` in `apps/web/e2e/playwright.config.ts` so desktop-only and phone-only specs run only in their matching projects instead of starting workers just to call `test.skip`.

## Scope
May change:
- `apps/web/e2e/support/e2e-test.ts` (new)
- `apps/web/e2e/global-setup.ts`
- `apps/web/e2e/playwright.config.ts`
- `apps/web/e2e/*.spec.ts` (update imports to `./support/e2e-test.ts`, remove `withBeaNoteLock` in `phone-profile.spec.ts`, and remove redundant whole-file project `test.skip` calls now handled by `playwright.config.ts` where safe)

Must not change:
- `apps/web/src/**`, `apps/web/e2e/gui/**`, `apps/web/e2e/checkout-server.ts`, `scripts/**`, `packages/**`, `apps/server/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Create `apps/web/e2e/support/e2e-test.ts` exporting `test` and `expect` (re-exporting `expect` and `type Page`, `type TestInfo`, etc. as needed from `@playwright/test`), extending `@playwright/test`'s `test` with a **worker-scoped** auto fixture `e2eServer`:
  - Starts a fresh `startCheckoutServer()` once per Playwright worker (`{ auto: true, scope: 'worker' }`) and stops/cleans it in `finally`.
  - Sets `baseURL` from `e2eServer.url` so every test using `page.goto('/')` hits its own worker's isolated server and data directory!
  - Note: specs that manage their own unseeded/custom server via `test.beforeAll(() => startCheckoutServer(...))` (`first-import.spec.ts`, `import-review.spec.ts`, `import-settings.spec.ts`, `member-list-import.spec.ts`, `photo-bundle.spec.ts`, `capture-isolation.spec.ts`) can either keep importing from `@playwright/test` (since they never use the shared `baseURL`) or opt out via a worker option (`e2eUseWorkerServer: false`) so they don't spin up an unused server.
- Update `apps/web/e2e/global-setup.ts`:
  - Keep `clearScenarioArtifacts()` when `WARDBOARD_GUI_CAPTURE=1`.
  - Do NOT start a shared checkout server or set `WARDBOARD_E2E_BASE_URL` for regular e2e runs (each worker owns its server now).
- Update `apps/web/e2e/phone-profile.spec.ts`:
  - Remove `withBeaNoteLock`, `NOTE_LOCK`, and the tmpdir lockfile polling imports/logic completely, since `phone-chromium` and `phone-webkit` now run on separate workers with separate servers and SQLite databases.
- Update `apps/web/e2e/playwright.config.ts`:
  - Keep all 4 projects (`desktop-chromium`, `phone-chromium`, `phone-webkit`, `tv-chromium`) with the exact viewports/device settings from `docs/gui-verification.md`.
  - When `!capture`, use `testIgnore` on each project to skip specs that exclusively target another viewport (for example: ignore `phone-*.spec.ts` on `desktop-chromium` and `tv-chromium` — except `phone-app.spec.ts` if it still has a wide-screen test, check every spec carefully before ignoring so **zero** active test assertions are dropped! Ignore desktop-only `capture-isolation.spec.ts` on non-desktop projects; ignore `tv`-excluded specs like `summary.spec.ts`, `tags.spec.ts`, `accepted.spec.ts` on `tv-chromium`, etc.).
  - CRITICAL RULE (AGENTS.md Testing rule 5): **Do NOT drop, delete, or skip any test case that previously ran on a given project.** Verify before/after executed test count (passed tests must be identical or strictly higher — never fewer!).
- Keep `apps/web/e2e/gui/**` completely untouched and verify `WARDBOARD_GUI_CAPTURE=1` still matches `gui/**/*.capture.ts` properly.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | `withBeaNoteLock` removed | `grep -rn "withBeaNoteLock\|NOTE_LOCK" apps/web/e2e/` | no matches (exit 1) |
| 2 | Global setup starts no shared e2e server | `grep -n "startCheckoutServer" apps/web/e2e/global-setup.ts` | no matches (exit 1) |
| 3 | E2E suite passes with zero dropped test coverage | `pnpm --filter web run test:e2e:playwright` | exits 0; executed (passed) test count equals baseline (pre-change) passed count, and skipped count is substantially lower |
| 4 | Typecheck & lint pass | `pnpm -r typecheck && pnpm -r lint` | exits 0 |
| 5 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
Add a focused spec check or Vitest/Playwright verification (e.g., in `apps/web/e2e/support/e2e-test.ts` verified by a dedicated isolation test in `apps/web/e2e/worker-isolation.spec.ts` or in existing specs):
| Test name | Behavior it proves | A bug that would make it fail |
|---|---|---|
| `worker-isolation: two projects mutate ward-wide member note without colliding` (or `phone-profile.spec.ts` running concurrently on `phone-chromium` + `phone-webkit` without `withBeaNoteLock`) | `phone-chromium` and `phone-webkit` each get distinct `baseURL` ports/dataDirs and save Bea's note concurrently without any file lock | sharing one server across workers |
| `playwright.config.ts project filtering executes exact same passed test count with fewer skips` | Recorded before/after `pnpm --filter web run test:e2e:playwright` counts in report | accidentally ignoring a spec on a project where it previously ran |

## Edge cases (each needs a test)
- `WARDBOARD_GUI_CAPTURE=1` still runs `gui/**/*.capture.ts` without starting worker servers from `e2e-test.ts` (verify with `pnpm --filter web exec playwright test -c e2e/playwright.config.ts --list` under both `WARDBOARD_GUI_CAPTURE=0` and `WARDBOARD_GUI_CAPTURE=1`).
- Specs managing their own servers (`first-import.spec.ts`, `import-review.spec.ts`, `import-settings.spec.ts`, `member-list-import.spec.ts`, `photo-bundle.spec.ts`, `capture-isolation.spec.ts`) still run and clean up cleanly.

## Human checks
none

## Out of scope
- Adding gender data to `packages/core/src/fixtures/ward.ts` (stays in B-106).
- Changing `apps/web/src/**` or `apps/web/e2e/gui/**`.
