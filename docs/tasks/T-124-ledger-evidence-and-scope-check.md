# T-124: Automated ledger, evidence, and active-scope overlap check

**Milestone:** — (agent infra, off-roadmap)
**Depends on:** none
**Spec refs:** none (agent workflow; AGENTS.md § Work state and backlog, § Parallel work; `docs/agents/protocol.md` § Evidence record; `docs/agents/controller.md`)

## Goal
Mechanically enforce WardBoard's controller ledger, backlog, evidence, and parallel file-scope invariants via a fast zero-dependency script (`scripts/ledger-check.mjs`) tested and run on every `./scripts/verify.sh` (via `scripts/ledger-check.test.mjs`), and document its use on claim in `docs/agents/controller.md`.

## Scope
May change:
- `scripts/ledger-check.mjs` (new)
- `scripts/ledger-check.test.mjs` (new)
- `docs/agents/controller.md`

Must not change:
- `docs/tasks/STATUS.md`, `docs/tasks/BACKLOG.md`, `docs/tasks/T-*.md`, `docs/tasks/backlog/**`, `docs/tasks/evidence/**`, `scripts/verify.sh`, `apps/**`, `packages/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- `scripts/ledger-check.mjs` (pure Node ESM, zero new dependencies, lint-clean under `eslint scripts --max-warnings 0`):
  - Exports `checkRepositoryLedger(repoRoot)` returning `{ ok: boolean, errors: string[] }`, plus focused pure helpers (`parseStatusRows`, `parseBacklogRows`, `parseContractMayChange`, `scopesOverlap`), and runs as CLI when invoked directly (`node scripts/ledger-check.mjs`, printing `ledger-check: OK (...)` and exiting 0, or printing every error to stderr and exiting 1).
  - **Checks performed by `checkRepositoryLedger(repoRoot)`:**
    1. **STATUS.md ↔ task contracts:** Every row in `docs/tasks/STATUS.md` has a valid state (`todo`, `in progress`, `verifying`, `done`, `blocked`), no duplicate `T-###` IDs, and a matching `docs/tasks/T-###-*.md` file. Every `T-###-*.md` contract file in `docs/tasks/` appears in `STATUS.md`.
    2. **Evidence files for `done` tasks:** Every `done` row in `STATUS.md` has a non-empty `docs/tasks/evidence/T-###.md` file.
       - For `T-122` and later (`taskNumber >= 122`): enforces `docs/agents/protocol.md` § Evidence record strictly — the file must contain at least one `# Independent verification, round <N> (<harness>, <model>): <PASS|FAIL|BLOCKED>` heading, its **last** such heading must end with `: PASS`, and `<N>` must equal the `Rounds` column in `STATUS.md`.
       - For historical `T-001`–`T-121`: verifies the evidence file exists and records a passing verification (either matching the canonical heading or containing a passing verifier result, accommodating the 3 historical formatting variants `T-080`, `T-098`, `T-114`).
    3. **BACKLOG.md ↔ backlog files:** Every row in `docs/tasks/BACKLOG.md` has a valid Priority (`P0`–`P3`), valid State (`candidate`, `accepted`, `resolved`, `declined`), no duplicate `B-###` IDs, and maps 1-to-1 to a `docs/tasks/backlog/B-###-*.md` file (no missing files and no orphan files). Each backlog file's `**Priority:**` and `**State:**` match the index row, and each file contains `## Finding`, `## Risk`, `## Direction`, and `## Evidence`. (Do NOT fail on historical `Area` wording differences in `B-042`/`B-045`/`B-053`.)
    4. **Active-claim file-scope overlap:** For all tasks currently in state `in progress` or `verifying` in `STATUS.md`, parses each contract's `## Scope` → `May change:` bullet list (`- \`path\``), normalizes paths (stripping annotations like `(new)`, trailing `/`, and glob suffixes like `/**`), and reports an error if any two active tasks claim overlapping paths (identical path, or one directory/glob prefix contains the other).
- `scripts/ledger-check.test.mjs`:
  - Runs `checkRepositoryLedger(repoRoot)` against the real repository checkout AND tests every failure mode against synthetic temp repo directories!
- `docs/agents/controller.md`:
  - Under `## Status ledger and synchronization` / `## Parallelism`, add concise guidance to run `node scripts/ledger-check.mjs` before pushing a claim (to catch cross-controller scope overlaps) and retry with `git fetch && git rebase origin/main` (re-checking `STATUS.md` and `ledger-check.mjs`) if a claim push is rejected as non-fast-forward. Keep existing wording intact.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Ledger unit & repo tests pass | `node --test scripts/ledger-check.test.mjs` | `# fail 0` |
| 2 | CLI check passes on live repo | `node scripts/ledger-check.mjs` | exits 0 with `ledger-check: OK` |
| 3 | Root lint passes | `pnpm run lint` | exits 0 |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
In `scripts/ledger-check.test.mjs`:
| Test name | Behavior it proves | A bug that would make it fail |
|---|---|---|
| `passes on the live WardBoard repository` | `checkRepositoryLedger(repoRoot)` returns `ok: true` with 0 errors | broken regex or false positive on historical tasks |
| `detects duplicate STATUS IDs and missing contract files` | Fails when a STATUS row has no `T-###-*.md` or duplicates an ID, or when an orphan `T-###-*.md` is missing from STATUS | missing STATUS↔contract check |
| `enforces strict PASS evidence heading and round match for T-122+` | Fails when a `done` `T-122`+ task is missing evidence, ends in `: FAIL` / `: BLOCKED`, or mismatches `STATUS.md` `Rounds` | skipping evidence check or ignoring round/last heading |
| `detects BACKLOG index/file drift, orphans, and missing template sections` | Fails on missing file, orphan file, Priority/State mismatch, or missing `## Evidence` | incomplete backlog sync validation |
| `detects overlapping file scopes across active in-progress/verifying tasks` | Fails when two active tasks both claim `scripts/verify.sh` or when one claims `apps/web/e2e/**` and another claims `apps/web/e2e/smoke.spec.ts`; passes when active scopes are disjoint or when one task is `done` | broken scope parser or prefix-overlap check |
| `ignores non-overlapping prefix lookalikes` | `apps/web/src/a` and `apps/web/src/ab` do NOT overlap | naive `startsWith` without path-segment boundary |

## Edge cases (each needs a test)
- Path-segment boundary check (`apps/web/src/a` vs `apps/web/src/ab`).
- Glob suffix normalization (`apps/web/e2e/**` overlapping `apps/web/e2e/smoke.spec.ts`).
- `May change:` lines with parenthetical suffixes like `` - `scripts/foo.mjs` (new) `` or extra descriptions after `—`.
- Multiple verifier rounds in an evidence file where round 1 is `FAIL` and round 2 is `PASS` (must pass when `Rounds` is 2; must fail if round 2 is `FAIL`).

## Human checks
none

## Out of scope
- Editing historical evidence files or existing backlog/status rows.
- Modifying `scripts/verify.sh` (runs automatically via `node --test scripts/`).
