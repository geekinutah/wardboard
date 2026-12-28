# T-122: Fast Playwright browser check, collector test cleanup, and CI browser cache

**Milestone:** — (test infrastructure, off-roadmap)
**Depends on:** none
**Spec refs:** none (test/CI infrastructure; AGENTS.md § Commands, § Parallel work; partial promotion of B-060 #10 and B-107 #2)

## Goal
Eliminate redundant `playwright install` runs during `pnpm -r test` and `./scripts/verify.sh` without weakening browser availability checks: `tools/collector`'s `test` script runs `vitest run` directly (no inline `playwright install chromium`), `scripts/ensure-playwright.mjs` verifies the exact pinned Chromium, Chromium Headless Shell, WebKit, and FFmpeg installations on disk in milliseconds (falling back to a lock-serialized `playwright install` only if anything is missing, and honoring `PLAYWRIGHT_BROWSERS_PATH`), `scripts/verify.sh` ensures browsers once before `pnpm -r test`, and `.github/workflows/ci.yml` caches Playwright browsers and sets `concurrency` and `timeout-minutes`.

## Scope
May change:
- `tools/collector/package.json`
- `scripts/ensure-playwright.mjs` (new)
- `scripts/ensure-playwright.test.mjs` (new)
- `scripts/verify.sh`
- `.github/workflows/ci.yml`
- `scripts/ci-workflow.test.mjs`

Must not change:
- `scripts/setup.sh`, `scripts/setup-playwright.test.mjs`, `scripts/docker-smoke.sh`, `scripts/docker.test.mjs`, `apps/**`, `packages/**`, `tools/collector/src/**`, `docs/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- `tools/collector/package.json`: change `"test"` from `"playwright install chromium && vitest run"` to `"vitest run"`.
- `scripts/ensure-playwright.mjs` (pure Node ESM, zero new dependencies, lint-clean under `eslint scripts --max-warnings 0`):
  - Exports testable helper functions (e.g., `requiredBrowsers`, `findMissingBrowsers`, `ensurePlaywrightBrowsers`) AND runs as CLI when invoked directly (`node scripts/ensure-playwright.mjs`).
  - Resolves `apps/web/node_modules/@playwright/test` and its `playwright-core/browsers.json` to get the exact pinned revisions for `chromium`, `chromium-headless-shell`, `webkit`, and `ffmpeg`, plus checks `chromium.executablePath()` and `webkit.executablePath()`.
  - Checks that both executables exist on disk AND every required revision directory under the active browsers cache root (derived from `chromium.executablePath()` so `PLAYWRIGHT_BROWSERS_PATH` is automatically respected) contains an `INSTALLATION_COMPLETE` marker.
  - When all required browsers are present: prints a concise single-line status (e.g., `ensure-playwright: OK (cached)`) and exits 0 immediately without invoking `pnpm` or `playwright install`.
  - When any required browser or marker is missing: acquires an exclusive machine-wide lock (default `/tmp/wardboard-playwright-install.lock`, overridable via `WARDBOARD_PLAYWRIGHT_LOCK_FILE` for tests, using atomic `mkdir`/lockfile with stale/wait handling or `flock` via perl) so concurrent worktrees serialize installs, re-checks after acquiring the lock (in case another worktree just finished installing!), invokes `pnpm --filter web exec playwright install chromium webkit` if still missing, re-checks that all required browsers now exist, and exits non-zero clearly if install fails or browsers remain missing.
- `scripts/verify.sh`:
  - Move the `ensure_playwright_browsers` step **before** `step "test: pnpm -r test"` (after `lint`) so `tools/collector`'s Vitest suite always has Chromium available, and invoke `node scripts/ensure-playwright.mjs`.
  - Do NOT weaken or skip any step, and keep `./scripts/docker-smoke.sh` as the exact unconditional final step (`scripts/docker.test.mjs` asserts this).
- `.github/workflows/ci.yml`:
  - Add top-level `concurrency` (`group: ci-${{ github.ref }}`, `cancel-in-progress: true`).
  - Add `timeout-minutes: 30` on the `verify` job.
  - Add an `actions/cache@v4` step before `./scripts/setup.sh` caching `~/.cache/ms-playwright` keyed on `${{ runner.os }}-playwright-${{ hashFiles('pnpm-lock.yaml') }}`.
  - Keep `./scripts/setup.sh` (with `WARDBOARD_PLAYWRIGHT_WITH_DEPS: '1'`) before `./scripts/verify.sh`, no secrets, and no direct `docker-smoke.sh` call (preserving all existing checks in `scripts/ci-workflow.test.mjs` and `scripts/setup-playwright.test.mjs`).

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | New Playwright helper tests pass | `node --test scripts/ensure-playwright.test.mjs` | `# fail 0` |
| 2 | CI & setup & docker script tests pass | `node --test scripts/` | `# fail 0` |
| 3 | Fast cached path works | `node scripts/ensure-playwright.mjs` | exits 0 with cached-OK output without invoking `playwright install` |
| 4 | Collector test script has no inline install | `node -e 'const p=JSON.parse(require("fs").readFileSync("tools/collector/package.json","utf8")); if(p.scripts.test!=="vitest run") process.exit(1);'` | exits 0 |
| 5 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
In `scripts/ensure-playwright.test.mjs`:
| Test name | Behavior it proves | A bug that would make it fail |
|---|---|---|
| `skips installer when all pinned browsers and markers exist` | With fake populated browser dir + executables, `ensurePlaywrightBrowsers` returns cached OK without calling installer | always running `playwright install` |
| `invokes installer when an executable or marker is missing` | Deleting one `INSTALLATION_COMPLETE` marker or executable triggers installer callback once and succeeds after install populates it | checking only `chromium` and ignoring `webkit` or `chromium-headless-shell` |
| `re-checks after acquiring lock so concurrent callers do not double-install` | If another process populates missing files before lock acquisition completes, installer is not invoked | missing double-checked locking |
| `fails non-zero when installer fails or browsers remain missing` | Failed installer or incomplete post-install state throws/exits non-zero | swallowing install errors |
| `respects PLAYWRIGHT_BROWSERS_PATH` | Setting `PLAYWRIGHT_BROWSERS_PATH` to an empty temp dir detects missing browsers rather than reading the default cache | hardcoding `~/.cache/ms-playwright` |
| `collector test script omits playwright install and pins same Playwright version as web` | Verifies `tools/collector/package.json` `scripts.test === "vitest run"` and `dependencies.playwright === apps/web devDependencies['@playwright/test']` | reintroducing inline `playwright install` or drifting versions |
| `verify.sh ensures playwright browsers before pnpm -r test` | Structural check that `scripts/verify.sh` calls `node scripts/ensure-playwright.mjs` before `pnpm -r test` | running collector tests before browser check |

In `scripts/ci-workflow.test.mjs`:
- Add tests asserting `.github/workflows/ci.yml` defines `concurrency` with `cancel-in-progress: true`, sets `timeout-minutes`, and caches `~/.cache/ms-playwright` keyed on `pnpm-lock.yaml`.

## Edge cases (each needs a test)
- Missing `chromium_headless_shell` marker while main `chromium` executable exists.
- Missing `webkit` executable while `chromium` exists.
- Stale/contended lock cleanup and release even when the installer throws.
- `PLAYWRIGHT_BROWSERS_PATH` set to a custom scratch directory (matching the sandbox fallback in `docs/agents/README.md`).

## Human checks
none

## Out of scope
- Changing `scripts/setup.sh` or `scripts/docker-smoke.sh`.
- Changing Playwright test specs or `apps/web/e2e/`.
