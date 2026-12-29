# Engineering backlog

Durable intake for bugs, architecture findings, review observations, and improvement ideas that are worth preserving but are **not yet executable task contracts**.

`STATUS.md` remains the execution ledger for work that has been promoted into a `T-###` contract. Detailed backlog items live in `docs/tasks/backlog/`; this index is intentionally compact so agents can discover candidate work without loading every finding into context.

```
observation / review finding
        ↓
      B-###        ← BACKLOG.md + backlog/B-###-*.md
        ↓ triage / design / acceptance
      T-###        ← docs/tasks/T-###-*.md
        ↓
    STATUS.md
        ↓
       done
```

## Rules

- A backlog item means **"preserve and consider this"**, not **"implement this exact solution."**
- Keep the finding and risk durable; keep the proposed direction lightweight.
- Do not duplicate normal roadmap work already represented clearly in `SPEC.md`.
- When an item is accepted for implementation, create one or more normal `T-###` task contracts and record them in the item's **Promoted to** field.
- Once every resulting task is complete, change the backlog item and index state to `resolved`. Use `declined` if the team intentionally decides not to pursue it.
- Valid states: `candidate`, `accepted`, `resolved`, `declined`.
- Keep this index synchronized with the individual backlog-item files.

## Index

| ID | Priority | Area | State | Finding |
|---|---|---|---|---|
| B-001 | P2 | tooling | candidate | TypeScript pinned to 6.0.3 until typescript-eslint supports TS 7 |
| B-002 | P2 | core tests | resolved | assertNever fallback test survives removal of the fallback |
| B-003 | P2 | tooling | resolved | env-check Node hint can contradict `engines.node` |
| B-004 | P2 | server | resolved | `parseConfig` strips only one trailing slash from the base URL |
| B-005 | P2 | agent docs (OpenCode) | candidate | OpenCode v2.1.4: no `agent` subcommand (docs say yes); `debug agents` returns `[]` in a temp-area worktree |
| B-006 | P2 | web e2e harness | resolved | e2e server teardown (data dir removal, port close) is not tested |
| B-007 | P2 | server | resolved | `removed_date` accepts impossible `YYYY-MM-DD` dates |
| B-008 | P2 | server | resolved | `baseline_board_id` does not require the target board's kind to be `baseline` |
| B-009 | P2 | task contracts | resolved | `test -- <name>` acceptance commands don't filter in Vitest |
| B-010 | P1 | core model | resolved | Extra overseers of the priests quorum and duplicate oversight entries accepted |
| B-011 | P2 | core model | resolved | `createProposal` keeps unknown `accepted` keys; baseline/board may share an id |
| B-012 | P1 | core model | resolved | No place for Current's import date or proposal reopen audit |
| B-013 | P2 | docker | resolved | Docker Engine 29 no longer deletes anonymous volumes on a plain `docker rm` |
| B-014 | P2 | core ordering | resolved | Structural calling order tie-break differs between derive and second-calling |
| B-015 | P1 | docker | resolved | Docker image ships `packages/core/src/fixtures/`; docker smoke fails on main |
| B-016 | P2 | server security | resolved | `authenticatedIdentities` WeakMap is exported mutable |
| B-017 | P2 | agent docs (OpenCode) | resolved | OpenCode model test doesn't pin the "fresh session, not a different model" wording |
| B-018 | P1 | agent process / CI | resolved | No controller watches CI; integrated gate skips the Docker smoke (CI red on main since T-006) |
| B-019 | P2 | core fixtures | resolved | Sunday School secretary has no leadership role, so a filled seat would not cascade |
| B-020 | P2 | tooling / quality gate | resolved | Gate structural tests miss an early `exit 0` and `set +e` in the smoke |
| B-021 | P2 | core tests | resolved | Fixture proposals share every position/assignment id with their baseline, so id-vs-lineage bugs go undetected |
| B-022 | P2 | core diff | resolved | Diff list correspondence untested when a list's first position has a new lineage |
| B-023 | P2 | server schema | resolved | SQLite oversight rows are not unique per target |
| B-024 | P2 | web sync | resolved | `send` can hang if the subscription changes before its commit arrives |
| B-025 | P2 | server dev tooling | resolved | dev reset-guard test asserts on the checkout root, so it fails if the checkout lives inside the OS temp dir |
| B-026 | P2 | web e2e harness | candidate | Phone WebKit smoke can crash in browser teardown (`NSInternalInconsistencyException`); rerun passed |
| B-027 | P2 | web sync | resolved | `useBaseline` stays null after a dropped in-flight fetch until the baseline id changes |
| B-028 | P2 | design tokens | resolved | removed summary CSS uses raw artboard hex colors without tokens |
| B-029 | P2 | design tokens | resolved | artboard 9 removed-card date and hint line absent from shipped RemovedCard |
| B-030 | P1 | core rules / import / UI | resolved | Members with out-of-unit callings are unavailable for ward callings, but nothing shows or enforces it |
| B-031 | P1 | web dnd / integration | resolved | Needs-approval drop onto a full list sends approvePlacement with a client-invented position id |
| B-032 | P2 | web dnd | resolved | DnD polish: can't-drop hover state, touch-action on phones, null-label lockout, technical alert text |
| B-033 | P2 | design tokens | resolved | summary page copy grammar: singular forms for collapsed row and divergence heading |
| B-034 | P2 | web sync | resolved | overlapping setShowNeedsApproval calls can all resolve ok on one empty-requestId settings broadcast |
| B-035 | P2 | web shell | resolved | A collaborator's new proposal tab can wrap the header and shift the board mid-drag |
| B-036 | P2 | web canvas / phone layout | resolved | The canvas viewport blocks page scrolling on phones |
| B-037 | P3 | web shell / search | resolved | Desktop editing UX polish from T-077 |
| B-038 | P1 | web e2e | resolved | Concurrent e2e specs mutate the shared fixture proposal `Spring adjustments` |
| B-039 | P3 | web presentation / core model | resolved | Presentation footer lacks ward name and baseline date (Board model has no capture time) |
| B-040 | P2 | web settings / phone layout | resolved | Settings user-row actions overflow on phones with no scroll cue |
| B-041 | P3 | web shell | resolved | Returning from Settings resets board tab, zoom and camera |
| B-042 | P1 | server / web sync / shell | resolved | Tags editor and Accepted view have no server/sync path in the app (no `deleteTag` message, no client methods) |
| B-043 | P3 | server proposals | resolved | The server accepts two proposals with the same name |
| B-044 | P3 | web sync types | resolved | `RequestResult` success type rejects a plain `{ ok: true }`; callers cast |
| B-045 | P2 | web e2e / gate | resolved | e2e tests fail when two worktrees run Playwright at once |
| B-046 | P3 | web e2e gui | resolved | GUI captures share one checkout server, so later shots show proposals created by earlier scenarios |
| B-047 | P2 | web canvas | resolved | Canvas pointerdown focus closes transient pickers inside the canvas |
| B-048 | P3 | web shell tests | resolved | No test covers AcceptedMode's stale getProposal reply guard |
| B-049 | P2 | server members / web sync | resolved | Concurrent member tag edits can lose one editor's change |
| B-050 | P3 | web shell | resolved | Tag library keeps refetching usage for a cancelled dialog's tag |
| B-051 | P3 | web photos | resolved | A failed replacement upload renders its alert under the open comparison dialog |
| B-052 | P2 | web e2e | resolved | Some e2e specs still fail intermittently under load (board-views:11 on phone-webkit twice) |
| B-053 | P3 | tooling / gate | resolved | No test pins the e2e slot pool's default lock directory |
| B-054 | P2 | import | resolved | LCR calling titles do not match the seeded handbook labels, so the first import can add parallel positions |
| B-055 | P3 | import | resolved | A custom marker on a report row is stored as a standard assignment |
| B-056 | P3 | import | resolved | Import preview JSON omits the current board version, so replace learns it from a stale refusal |
| B-057 | P3 | web photos | resolved | Photo upload uses the browser's unstyled file input |
| B-058 | P3 | core fixtures / e2e | resolved | The seeded fixture proposal has no edits, so browser tests never show a non-zero diff |
| B-059 | P3 | web phone shell | resolved | Phone shell lacks the artboard's Live indicator, proposal options and switcher footnote |
| B-060 | P2 | tools/collector | resolved | Collector follow-ups: .js not scanned by source rules, sign-out during fetches, stale-collection retention, CDN portrait host |
| B-061 | P2 | import / server | resolved | The first import can't run when there is no Current board |
| B-062 | P3 | web import | resolved | The import review lists every identity row one at a time |
| B-063 | P3 | web settings | resolved | The Admin badge in People & access is clipped at phone width |
| B-064 | P3 | web dugout | resolved | The dugout filter's "All" chip renders without its label |
| B-065 | P3 | web phone / e2e | resolved | Small wording and capture follow-ups from the T-094/T-097/T-100 wave |
| B-066 | P3 | server import tests | resolved | Harden the first-import server tests |
| B-067 | P2 | e2e / web canvas | resolved | board-shell e2e can miss the group double-click on phone-webkit under load |
| B-068 | P1 | data model / import / rules | resolved | WardBoard doesn't store gender, but some callings are limited by it |
| B-069 | P2 | import | resolved | Members who hold callings arrive without youth/adult |
| B-070 | P1 | import | resolved | The import creates duplicate bishopric seats under the Aaronic Priesthood |
| B-071 | P2 | import | declined | A report-conflict seat stays vacant even after the conflict is resolved |
| B-072 | P2 | web import review | resolved | The import review's discarded-fields list doesn't mention gender |
| B-073 | P2 | collector docs | resolved | Collector README still says bundle import is not available |
| B-074 | P3 | web e2e | resolved | Start-proposal e2e matches the Current radio as a substring |
| B-075 | P3 | web gui capture | resolved | Shared gui:capture leaves tags from earlier scenarios on later phone shots |
| B-076 | P3 | web phone changes | resolved | A late phone Changes detail can leave the open proposal on "net only" |
| B-077 | P3 | web phone shell | resolved | The Current read-only bar stays above every phone tab |
| B-078 | P3 | web e2e | resolved | The accepted-mode e2e waits for someone else to broadcast boards |
| B-079 | P1 | tools/collector | candidate | The live directory does not match the directory-v1 selectors |
| B-080 | P2 | tools/collector | resolved | An unsupported directory layout is reported as one message |
| B-081 | P3 | web phone shell | resolved | The account role label is clipped on the phone Settings screenshots |
| B-082 | P0 | importer | resolved | PDF parser infinite loops, zip-bomb decompression, and cyclic object-tree DoS |
| B-083 | P1 | importer / privacy | resolved | PDF parser error messages leak raw row text and document title |
| B-084 | P1 | importer | resolved | PDF column/cell extraction bugs (`BT...ET` x-jumps, index-based org cells, midpoint cutoffs, wrap/CMap limits) |
| B-085 | P1 | importer / server | resolved | In-import namesakes silently merged; ambiguous return clears `removedDate` without confirmation |
| B-086 | P1 | server / backup | resolved | Backup/restore atomicity, stale-photo retention, post-commit WS race, ~3× RAM spike, and silent deploy integrity check |
| B-087 | P1 | server / photos | resolved | JPEG sanitizer skips everything after first `SOS`; `updateMember` accepts nonexistent `photoRef` and rejects `null` |
| B-088 | P1 | tools/collector / server | resolved | Photo collection has no runnable Settings entry point and needs a portable own-computer / hosted-provider path |
| B-089 | P1 | tools/collector | resolved | `directory-v2` drops members without portraits; `collectHousehold` races SPA navigation and uses positional `--resume` |
| B-090 | P1 | server / photo-collection | resolved | Async TOCTOU races, unhandled shutdown cleanup, and unbounded/symlink reads in `photo-collection/job.ts` |
| B-091 | P1 | core rules | resolved | `needsApproval` falsely blocks acceptance when a flagged member returns to a different slot of the same list |
| B-092 | P1 | web sync | resolved | `useCurrentBoard` serves a permanently stale Current board after an LCR import |
| B-093 | P1 | web photos | resolved | `PhotoBundleSection` ignores `assignPhoto` failures and races server cleanup |
| B-094 | P1 | web dnd | resolved | `DndSurface` throws uncaught error on remote edit during `DropDialog` and ignores `readOnly` mid-drag |
| B-095 | P1 | web phone | resolved | No navigation to `/settings` anywhere in the Phone UI |
| B-096 | P1 | docs / docker | resolved | `README.md` Docker quick-start crashes on unset admin login; `operator-prompt.md` and `SPEC.md` omit required `Member List` PDF |
| B-097 | P2 | core / web perf | resolved | Quadratic/cubic search and dugout bottlenecks; per-frame `BoardShell` pan/zoom re-renders |
| B-098 | P2 | core rules / derive | resolved | Core domain edge cases: cross-ID `wardOverview` counts, custom `presidency_aligned` cascade, `classifyCallingGender`, nested groups, EQ summary grouping |
| B-099 | P2 | core validation | resolved | Core validation, prototype-key safety, determinism, and `readonly`/`deepFreeze` consistency |
| B-100 | P2 | server / docker security | resolved | Missing HTTP defense-in-depth headers, Docker trust flag and `.dockerignore` leaks, container hardening, and CSV formula injection |
| B-101 | P2 | server persistence / ws | resolved | `commitBoard` transaction boundary (`stale` vs `invalid`), HTTP upload `'close'` buffer leaks, and WS heartbeat/backpressure |
| B-102 | P2 | importer | resolved | Report parser edge cases: multi-page `out-of-unit`, `"No Callings"`, `without-callings` Stake/Count page, name punctuation/suffixes, page-size/dedup |
| B-103 | P2 | web a11y | resolved | Desktop canvas lacks keyboard navigation; phone nests `<main>` and duplicate `<h1>`; modal focus-trap/Escape gaps |
| B-104 | P2 | web sync / shell | resolved | Web sync and view correctness follow-ups (disconnect hangs, Safari CSV revoke, `SummaryMode` date, `AaronicView` removed state, `AcceptedMode` retry, search) |
| B-105 | P2 | web build / architecture | resolved | Production bundle ships `/__gallery` and `/__preview/*` with no route code-splitting; `useSync`/`useMe` over-subscription and shell duplication |
| B-106 | P2 | web e2e / fixtures | resolved | E2E shared-server contention (`withBeaNoteLock`), `playwright.config.ts` runtime skipping, and missing gender data in core fixtures |
| B-107 | P2 | docker / ci / docs | resolved | Dockerfile caching/bloat/healthcheck, CI concurrency/timeout/caching/redundant installs, and stale docs/script traps |
| B-108 | P3 | web shell | resolved | Dismissing PersonPanel on org-tile click shifts canvas layout and can drop double-click |
| B-109 | P3 | tooling / test | resolved | ensure-playwright lock test can hang without --test-timeout if a regression skips install() |
| B-110 | P1 | web canvas | resolved | Remove mouse-wheel zooming so scrolling works normally |
| B-111 | P3 | design docs | resolved | Static design reference Zoom.dc.html and docs/design/README.md still mention scroll zoom |
| B-112 | P3 | server tests | resolved | backup routes concurrency test uses a 40ms setTimeout barrier |
| B-113 | P3 | importer / privacy | resolved | organizations COUNT_MISMATCH error interpolates raw groupName text |
| B-114 | P2 | server tests | resolved | `photo-collection/job.test.ts` fixed-count polling loops flake under parallel test load |
| B-115 | P3 | docker | resolved | Move `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` out of `docker/Dockerfile` into `scripts/docker-smoke.sh` |
| B-116 | P2 | web phone / settings tests | resolved | Phone capture `h2` updates (`phone-editing`, `phone-profile`), `PhoneEditing` `dugoutCount`, and `RestoreBackupControl` Escape test |
| B-117 | P1 | server tests / CI | resolved | Two `apps/server` tests (`job.test.ts:993` keep-alive `ECONNRESET`, `broadcast.test.ts:333` Linux loopback buffer size) fail consistently on Ubuntu CI |
| B-118 | P1 | web e2e / CI | accepted | Unbounded `waitForCanvasSettled` (`animation.finished` / `rAF`) hangs for 30s on Linux WebKit (`phone-webkit`) in CI |
