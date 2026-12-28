# T-123: Machine-wide Docker smoke slot pool and signal cleanup

**Milestone:** — (test infrastructure, off-roadmap)
**Depends on:** none
**Spec refs:** none (test/CI infrastructure; AGENTS.md § Parallel work; partial promotion of B-107 #3)

## Goal
Throttle concurrent `./scripts/docker-smoke.sh` runs across parallel git worktrees using a machine-wide `flock` slot pool (`scripts/docker-slot.pl`, matching `scripts/e2e-slot.pl`), and harden `scripts/docker-smoke.sh` to use a single timestamp across image/container/volume names, trap `EXIT INT TERM` cleanly, and assert that `tools/` is excluded from the shipped Docker image.

## Scope
May change:
- `scripts/docker-slot.pl` (new)
- `scripts/docker-slot.test.mjs` (new)
- `scripts/docker-smoke.sh`
- `scripts/docker.test.mjs`

Must not change:
- `scripts/verify.sh`, `scripts/e2e-slot.pl`, `docker/**`, `apps/**`, `packages/**`, `tools/**`, `docs/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- `scripts/docker-slot.pl`:
  - Same OS-managed `flock` + `$^F` FD-inheritance-across-`exec` design as `scripts/e2e-slot.pl` (so locks are released automatically even on `SIGKILL`), without appending `--workers`.
  - Env vars: `WARDBOARD_DOCKER_SLOTS` (positive integer, default `1`), `WARDBOARD_DOCKER_SLOT_DIR` (default `/tmp/wardboard-docker-slots`).
  - Usage: `scripts/docker-slot.pl <command> [args...]` — acquires a free slot (waiting 1s between retries when all slots are busy), sets `WARDBOARD_DOCKER_SLOT_HELD=1`, and `exec`s `<command> [args...]`.
  - Exits 2 on missing command or invalid `WARDBOARD_DOCKER_SLOTS`.
- `scripts/docker-smoke.sh`:
  - Keep the fast `command -v docker` and `docker info` checks FIRST (before touching `perl` or `docker-slot.pl`), preserving the exact failure messages tested by `scripts/docker.test.mjs`'s `dockerlessPath()` sandbox.
  - Immediately after `docker info` succeeds, if `[ "${WARDBOARD_DOCKER_SLOT_HELD:-}" != "1" ]`, re-exec itself via `exec "$(dirname "$0")/docker-slot.pl" "$0" "$@"`.
  - Evaluate `STAMP="$(date +%s)-$$"` once and reuse it for `IMAGE`, `NAME`, and `VOLUME`.
  - Trap `EXIT INT TERM` cleanly (using an idempotent `CLEANED=0` guard so `cleanup` runs once and preserves exit code on `INT`/`TERM`).
  - In the image filesystem check (alongside `fixtures/`), also verify `tools/` is absent from the exported image filesystem.
- Do NOT touch `scripts/verify.sh` (`scripts/docker.test.mjs` pins `./scripts/docker-smoke.sh` as the sole command of the final step).

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Docker slot unit tests pass | `node --test scripts/docker-slot.test.mjs` | `# fail 0` |
| 2 | Docker structural & edge tests pass | `node --test scripts/docker.test.mjs` | `# fail 0` |
| 3 | Docker smoke runs cleanly | `./scripts/docker-smoke.sh` | exits 0, `docker smoke: OK`, reports no `tools/` in image |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
In `scripts/docker-slot.test.mjs`:
| Test name | Behavior it proves | A bug that would make it fail |
|---|---|---|
| `execs command while holding flock and sets WARDBOARD_DOCKER_SLOT_HELD=1` | Wrapper replaces itself with child (`exec`), holds lock on slot file, exports `WARDBOARD_DOCKER_SLOT_HELD=1` | spawning instead of `exec`, or dropping FD on `exec`, or missing env var |
| `serializes concurrent runs when WARDBOARD_DOCKER_SLOTS=1` | Second invocation waits until first finishes, then acquires slot 0 | non-exclusive lock or broken wait loop |
| `allows S concurrent runs when WARDBOARD_DOCKER_SLOTS=S` | Two invocations with `WARDBOARD_DOCKER_SLOTS=2` hold distinct slots simultaneously; a third waits | always forcing 1 slot |
| `releases slot immediately when holder is SIGKILLed` | Killing holder with `SIGKILL` frees its slot for a waiting process | manual lockfile instead of OS `flock` |
| `rejects invalid WARDBOARD_DOCKER_SLOTS and missing command` | Exits 2 on `0`, `-1`, `abc`, or empty argv | missing input validation |
| `docker-smoke.sh invokes docker-slot.pl after docker info` | Structural check on `scripts/docker-smoke.sh` verifying `docker-slot.pl` re-exec, `WARDBOARD_DOCKER_SLOT_HELD`, single `STAMP`, `INT`/`TERM` trap, and `tools/` image check | removing slot call or `INT`/`TERM` trap |

## Edge cases (each needs a test)
- `WARDBOARD_DOCKER_SLOTS=0`, negative, non-numeric.
- `WARDBOARD_DOCKER_SLOT_DIR` already exists vs needs creation (including concurrent creation `EEXIST`).
- `docker-smoke.sh` still fails fast without `perl` on `PATH` when `docker` is missing or daemon is down (`scripts/docker.test.mjs`).

## Human checks
none

## Out of scope
- Modifying `docker/Dockerfile`, `docker/compose.yaml`, or `scripts/verify.sh`.
