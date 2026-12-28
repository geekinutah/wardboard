# B-097: Quadratic/cubic search and dugout bottlenecks; per-frame BoardShell pan/zoom re-renders

**Priority:** P2  
**Area:** core / web perf  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-136, T-137

## Finding

Three algorithmic and React-render hot paths scale poorly to a real 200–400 member ward (SPEC §2: *"hundreds of people"*):

1. **Core `search()` / `dugout()` $O(M_{\text{matched}} \cdot B \cdot D \cdot P)$ bottleneck (`packages/core/src/search/search.ts:296-335, 473-511`, `derive/views.ts:199-219`):** For every matched person and scoped board, `dugoutFor` calls `dugout(board, ward)` from scratch; `dugout()` scans all members, sorts them with `localeCompare`, and calls `callingsOf(board, person.id)` (full position scan + parent walks) even for automatic-only dugout members guaranteed to hold zero callings. A broad keystroke (`"a"`) or filter (`category: 'adult'`) on a 400-member / 150-position ward performs >11M inner iterations per board. `collectGroups` likewise recomputes `vacancies(board)` for every matched group.
2. **`PhoneSearch` $O(N^2)$ dugout per keystroke (`apps/web/src/features/phone-search/PhoneSearch.tsx:266-268`):** Inside `results.people.map(...)`, `dugout(activeBoard, ward).some(...)` recomputes the entire dugout on every rendered person row.
3. **Per-frame full `BoardShell` re-render during pan/zoom (`apps/web/src/shell/BoardShell.tsx:101, 180, 359-400, 464-487`, `features/canvas/Canvas.tsx:208-226, 272-284`):** `camera` (`x`, `y`, `scale`, `level`) lives in `BoardShell`, so every `pointermove` / `wheel` tick re-renders `BoardShell`, `Counts`, `ShellSearch`, `EditingLayer`/`DugoutPanel`, `Canvas`, and `PersonPanel` and recomputes unmemoized `removedState`, `diffBoards`, `vacancies`, `dugout`, `wardOverview`, and `groupDetail`.

## Risk

Searching, filtering, panning, and zooming become noticeably sluggish on a full-sized ward (especially on phones and laptops driving a TV).

## Direction

- Precompute per-board holder/explicit/vacancy maps once per board in `packages/core/src/search/search.ts`, and skip `callingsOf` for automatic-only dugout entries in `derive/views.ts`.
- Precompute the dugout `Set` once outside `.map()` in `PhoneSearch.tsx` (or use `person.dugout`).
- Keep continuous `x`/`y`/`scale` pan/zoom state local to `Canvas` (lifting only `level`/`orgId`/`groupId`) and memoize core derivations in `BoardShell`.

## Evidence

- `packages/core/src/search/search.ts:296-309, 330-335, 473-480, 494, 511`
- `packages/core/src/derive/views.ts:199-219`
- `apps/web/src/features/phone-search/PhoneSearch.tsx:266-268`
- `apps/web/src/shell/BoardShell.tsx:101, 180, 359-400, 464-487`, `apps/web/src/features/canvas/Canvas.tsx:208-226, 272-284`
