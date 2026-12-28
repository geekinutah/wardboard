# B-115: Move `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` out of `docker/Dockerfile` into `scripts/docker-smoke.sh`

**Priority:** P3  
**Area:** docker  
**State:** resolved  
**Found:** 2026-12-28, T-135 implementer and verifier notes  
**Promoted to:** T-142

## Finding

`T-135` added explicit `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK: "1"` to `docker/compose.yaml`, but left `ENV WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` in `docker/Dockerfile` because `scripts/docker-smoke.sh` (out of scope for `T-135`) launches `docker run ... "$IMAGE"` without passing `-e WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1`.

## Risk

Low (defense in depth). A standalone `docker run` without `compose.yaml` still trusts forwarded Tailscale identity headers on `0.0.0.0` by default.

## Direction

Pass `-e WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` in `scripts/docker-smoke.sh`, remove `ENV WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` from `docker/Dockerfile`, and assert the Dockerfile does not enable it by default in `scripts/docker.test.mjs`.

## Evidence

- `docker/Dockerfile:63`
- `scripts/docker-smoke.sh:65-71`
- `docs/tasks/evidence/T-135.md`
