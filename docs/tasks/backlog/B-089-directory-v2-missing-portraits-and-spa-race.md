# B-089: directory-v2 drops members without portraits; collectHousehold races SPA navigation and uses positional --resume

**Priority:** P1  
**Area:** tools/collector  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-130

## Finding

Two structural bugs in the `directory-v2` collector config and household loop will silently miss or corrupt entries against the live Ward Directory & Map SPA (adjacent to B-079/B-080):

1. **`memberEntry` drops every member without a portrait (`tools/collector/config/directory.json:11`, `collect.ts:346-369`):** `memberEntry` is `"div:has(> div > img[src*='/photos/members/']):has(> div > a[href*='/members/'])"`. Requiring `img[src*='/photos/members/']` inside `memberEntry` means any member with an initials/SVG placeholder never matches `memberEntry`. `collectMembers()` never sees them, omitting them from `manifest.missing` (`reason: "none"`), and households whose members have no photos complete silently with 0 entries. (`directory-selectors.test.ts:13-22` only tests a fixture where both members have portraits.)
2. **SPA race in `collectHousehold` & fragile positional `--resume` (`directory.json:9`, `collect.ts:346, 388-406`, `staging.ts:28`):** After clicking `links.nth(index)`, `collectHousehold` waits only for `selectors.householdName` (`h1`). On an SPA, an `<h1>` may already exist on the list page or remain attached from the previous household while the new household loads, causing `waitForPage('h1')` to resolve immediately and read 0 or stale members. Additionally, `collectHousehold` reloads `listUrl` via full `page.goto` for every household and records progress by positional index (`completedHouseholds: number[]`), so any directory addition/removal/reorder between `--resume` runs (up to 7 days) silently skips or double-collects households.

## Risk

Real directory collection runs will miss members without portraits (producing inaccurate `missing` counts), risk reading stale/empty SPA households, and can silently skip or duplicate households across `--resume`.

## Direction

- Decouple `memberEntry` from `memberPortrait` so member rows match by member link/container regardless of whether a portrait `<img>` is present, and add a fixture test covering members without portraits.
- Wait for the clicked household's URL/content transition rather than a bare `h1`, and key resume progress by a stable non-PII household handle/hash (or link order + verification) instead of raw array index.

## Evidence

- `tools/collector/config/directory.json:9, 11`
- `tools/collector/src/collect.ts:346-369, 388-406`
- `tools/collector/src/staging.ts:28`
- `tools/collector/test/directory-selectors.test.ts:13-22`
