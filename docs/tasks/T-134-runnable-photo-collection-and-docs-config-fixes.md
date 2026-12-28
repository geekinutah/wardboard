# T-134: Runnable own-computer & hosted-provider photo collection, 4th PDF prompt, and config/dev fixes

**Milestone:** — (backlog: B-088, B-096, B-004, B-025)
**Depends on:** T-130, T-131
**Spec refs:** `SPEC.md` §15, Milestone 8

## Goal
Make directory photo collection work cleanly both on a ward's own computer (opt-in native `main.ts` wiring + non-repo dev staging override) and against a hosted/Docker WardBoard instance (portable standalone CLI `bin` in `@wardboard/collector` + clear remote/Docker guidance in Settings and `docs/import/guide.md`), fix `README.md`'s Docker quick-start and the 4th PDF (`Member List`) omission in `operator-prompt.md`/`SPEC.md` (`B-096`), strip multiple trailing slashes in `parseConfig` (`B-004`), and fix the dev reset-guard temp-dir check (`B-025`).

## Scope
May change:
- `apps/server/src/main.ts`
- `apps/server/src/config.ts`
- `apps/server/dev/dev-server.ts`
- `apps/server/test/config.test.ts`
- `apps/server/test/dev/**`
- `tools/collector/package.json`
- `tools/collector/src/cli.ts`
- `tools/collector/test/cli.test.ts`
- `docs/import/guide.md`
- `docs/import/operator-prompt.md`
- `SPEC.md`
- `README.md`
- `scripts/import-guide.test.mjs`
- `apps/web/src/shell/PhotoBundleSection.tsx`
- `apps/web/src/shell/photo-bundle-section.test.tsx`

Must not change:
- `docker/**`, `apps/server/src/server.ts`, `apps/server/src/photo-collection/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `docs/tasks/backlog/B-088-*.md`, `B-096-*.md`, `B-004-*.md`, and `B-025-*.md` in full before implementing.
- **B-088 (Own-computer & hosted-provider photo collection):**
  - `apps/server/src/config.ts` + `apps/server/src/main.ts`: add optional `WARDBOARD_ENABLE_PHOTO_COLLECTOR=1` (boolean flag, default `false` so Docker/hosted servers stay safe and don't fail if `@wardboard/collector` is stripped). When enabled, `main.ts` dynamically loads `@wardboard/collector` (failing clearly if unavailable) and passes `photoCollector` to `startServer()`.
  - `apps/server/dev/dev-server.ts`: allow `WARDBOARD_DEV_DATA_DIR` override (or pass a non-repo staging dir / external temp `dataDir` option) so `pnpm dev` can test Settings photo collection end-to-end outside the Git checkout.
  - `tools/collector/package.json` + `tools/collector/src/cli.ts`: add a `bin` entry (`"wardboard-collector": "./src/cli.ts"`) with `#!/usr/bin/env node` shebang so a ward running WardBoard on a hosted provider or Docker can run the collector cleanly on their own computer and upload the resulting bundle in Settings.
  - `apps/web/src/shell/PhotoBundleSection.tsx`: when the server reports `collector_unavailable` (`503`, e.g., Docker or hosted provider), show clear, helpful guidance pointing the user to run the directory collector on their own computer and use **Import an existing bundle** right below. (Visually inspect Settings/photo-bundle rendering per `docs/gui-verification.md`!)
  - `docs/import/guide.md`: document both native own-computer Settings collection (`WARDBOARD_ENABLE_PHOTO_COLLECTOR=1`) and Docker/hosted own-computer CLI + **Import an existing bundle**, while preserving all existing required phrases/ordering asserted by `scripts/import-guide.test.mjs` (and updating the fenced Replace JSON example to include `"gender"`).
- **B-096 (README Docker quick-start + 4th PDF in operator prompt & SPEC):**
  - `README.md`: include `WARDBOARD_INITIAL_ADMIN_LOGIN=<your-tailscale-login>` in the Docker Compose quick-start so it starts cleanly instead of crashing on empty `""`.
  - `docs/import/operator-prompt.md`, `SPEC.md:522`, and `scripts/import-guide.test.mjs:41`: update the acquisition sentence to include the required 4th PDF (`Member List`).
- **B-004:** `parseConfig` strips *all* trailing slashes from `WARDBOARD_BASE_URL` (e.g., `http://localhost///` → `http://localhost`).
- **B-025:** Fix the dev reset-guard test (`apps/server/test/dev/`) so it does not fail when the checkout itself lives inside `os.tmpdir()`.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Config, dev, collector CLI, web photo-bundle & guide tests pass | `pnpm --filter @wardboard/server test -- test/config.test.ts test/dev/ && pnpm --filter @wardboard/collector test -- test/cli.test.ts && pnpm --filter @wardboard/web test -- src/shell/photo-bundle-section.test.tsx && node --test scripts/import-guide.test.mjs` | all pass |
| 2 | GUI verification for PhotoBundleSection | Capture/inspect Settings photo-bundle view at desktop & phone Chromium/WebKit per `docs/gui-verification.md` | clean layout, no clipping/overflow |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `config.test.ts`: `WARDBOARD_BASE_URL` with multiple trailing slashes (`///`); `WARDBOARD_ENABLE_PHOTO_COLLECTOR=1` / unset / invalid.
- `test/dev/`: `WARDBOARD_DEV_DATA_DIR` override and reset-guard test independent of checkout path.
- `tools/collector/test/cli.test.ts`: CLI `bin` entry exists and runs cleanly.
- `photo-bundle-section.test.tsx`: `collector_unavailable` (`503`) renders clear own-computer / bundle-import guidance alongside **Import an existing bundle**.
- `scripts/import-guide.test.mjs`: asserts 4th PDF (`Member List`) in `operator-prompt.md` and `SPEC.md`.

## Edge cases (each needs a test)
- `WARDBOARD_BASE_URL=https://ward.example///` strips all trailing slashes.
- `WARDBOARD_ENABLE_PHOTO_COLLECTOR=1` when collector module is missing produces clear error.

## Human checks
- Confirm Settings on a Docker/hosted instance clearly explains using the local collector + **Import an existing bundle**.

## Out of scope
- `docker/Dockerfile` or `docker/compose.yaml` (`T-135`).
