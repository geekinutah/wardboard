# B-106: E2E shared-server contention (withBeaNoteLock), playwright.config runtime skipping, and missing gender data in core fixtures

**Priority:** P2  
**Area:** web e2e / fixtures  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-125 (partial: e2e isolation & project filtering), T-143

## Finding

Two test-infrastructure bottlenecks and one fixture coverage gap weaken test reliability and coverage:

1. **Shared server across all 50 e2e specs (`apps/web/e2e/global-setup.ts:17-29`, `phone-profile.spec.ts:16-52`):** All 50 `.spec.ts` files across all 4 browser projects share a single `startCheckoutServer()` instance. Because ward-wide state (member notes, photos, tags, settings) is shared, parallel specs collide—requiring fragile ad-hoc file-lock polling (`withBeaNoteLock` with a 90s timeout in `phone-profile.spec.ts:16-52`) and contributing to load-dependent flakes (B-052, B-078). By contrast, `e2e/gui/capture-test.ts` already demonstrates clean per-test server isolation.
2. **Runtime `test.skip(...)` instead of Playwright project filters (`apps/web/e2e/playwright.config.ts:25-48`):** All 50 specs are matched against all 4 projects (`desktop`, `tv`, `phone-chromium`, `phone-webkit`) and filtered via 30+ runtime `test.skip(...)` calls, adding worker startup overhead and obscuring real test counts.
3. **Core fixture ward has zero gender metadata (`packages/core/src/fixtures/ward.ts`):** No fixture member carries `gender` and no fixture assignment carries `genderRule`, so fixture-driven unit, e2e, and GUI capture tests never exercise gender placement validation unless custom-built.

## Risk

Continued e2e flakiness under parallel load, slower quality-gate runs, and gender-rule UI regressions going unnoticed in fixture-based browser and GUI verification.

## Direction

- Give each Playwright worker (or isolated test group) its own ephemeral server/data directory—reusing the pattern from `capture-test.ts`—and remove `withBeaNoteLock`.
- Use `testMatch`/`testIgnore` in `playwright.config.ts` to assign desktop, phone, and TV specs to their matching projects.
- Populate realistic fictional `gender` and Handbook `genderRule` values on `packages/core/src/fixtures/ward.ts` (checking existing snapshot/count assertions in a dedicated task).

## Evidence

- `apps/web/e2e/global-setup.ts:17-29`, `apps/web/e2e/playwright.config.ts:25-48`, `apps/web/e2e/phone-profile.spec.ts:16-52`
- `apps/web/e2e/gui/capture-test.ts`
- `packages/core/src/fixtures/ward.ts`
