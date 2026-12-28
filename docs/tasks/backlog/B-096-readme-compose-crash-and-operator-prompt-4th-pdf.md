# B-096: README Docker quick-start crashes on unset admin login; operator-prompt and SPEC omit required Member List PDF

**Priority:** P1  
**Area:** docs / docker  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-134

## Finding

Two user-facing runbook/guide instructions currently fail when followed verbatim:

1. **`README.md` Docker Compose quick-start enters a crash loop (`README.md:38-41`, `docker/compose.yaml:13-14`, `apps/server/src/config.ts:96-104`):** `README.md` runs `WARDBOARD_BASE_URL=http://localhost docker compose -f docker/compose.yaml up -d --build` without setting `WARDBOARD_INITIAL_ADMIN_LOGIN`. Because `compose.yaml:14` passes `WARDBOARD_INITIAL_ADMIN_LOGIN: ${WARDBOARD_INITIAL_ADMIN_LOGIN}`, Compose interpolates an unset variable to `""`. `parseConfig` treats `""` as set-but-invalid (`WARDBOARD_INITIAL_ADMIN_LOGIN is invalid`) and exits `1` in a `restart: unless-stopped` loop.
2. **`operator-prompt.md` and `SPEC.md` omit the required 4th PDF (`docs/import/operator-prompt.md:12`, `SPEC.md:522`, `scripts/import-guide.test.mjs:41`):** Both still instruct an optional AI operator to *"Limit acquisition to the selected ward's Callings by Organization, Members without Callings and Out-of-Unit Callings PDFs, plus individual directory portraits if I request photos."* After T-111/T-112/T-115, `Member List` (`Reports → Member Directory → Print → Download PDF`) is a required 4th PDF (`docs/import/guide.md:62-66`, `SPEC.md:504, 509`). An AI operator obeying the prompt will refuse to download it, blocking import. `scripts/import-guide.test.mjs:41` currently pins this outdated 3-PDF wording.

## Risk

First-time operators following `README.md` hit an immediate Docker startup crash loop, and anyone using the shipped AI-operator prompt cannot complete an import.

## Direction

- In `docker/compose.yaml` (or `README.md` + `config.ts`), ensure an unset `WARDBOARD_INITIAL_ADMIN_LOGIN` does not crash Compose (e.g., omit empty env or treat empty string as unset, and document `WARDBOARD_INITIAL_ADMIN_LOGIN` in `README.md`'s quick-start).
- Update `docs/import/operator-prompt.md:12`, `SPEC.md:522`, and `scripts/import-guide.test.mjs:41` to include the required `Member List` PDF.

## Evidence

- `README.md:38-41`, `docker/compose.yaml:13-14`, `apps/server/src/config.ts:96-104`
- `docs/import/operator-prompt.md:12`, `SPEC.md:504, 509, 522`, `scripts/import-guide.test.mjs:41`
