# Human backlog

Work that **cannot** be finished by an agent: accounts, decisions, Church guidance, hardware, and secrets. Agent-executable work stays in [`docs/tasks/BACKLOG.md`](docs/tasks/BACKLOG.md) and [`docs/tasks/PLAN.md`](docs/tasks/PLAN.md). Task ledger: [`docs/tasks/STATUS.md`](docs/tasks/STATUS.md). Only add content here that a human needs to read. You can cross-reference from the Human Backlog to the Agent backlog IDs, but never from Agent backlog to Human Backlog IDs. Human backlog is subject to human whims and the IDs could disappear or be re-numbered. Instead, just reference the Human backlog as a whole thing instead of a specific ID.

---

## Human Needed

| # | What | Why an agent stopped | What to do |
|---|---|---|---|
| 1 | ~~Sign-in method~~ **DONE 2026-10-25** | — | Tailscale identity via `tailscale serve`, behind a replaceable identity-provider module (SPEC §10). |
| 2 | ~~Youth/adult mapping rule~~ **DONE 2026-10-25** | — | Adult 18+, youth 11–17, under 11 not imported (SPEC §15). |
| 3 | ~~Identity source-key policy~~ **DONE 2026-10-25** | — | No Church identifiers; match by name, with confirmation for ambiguous cases (SPEC §8, §15). |
| 4 | ~~Church guidance on data handling~~ **DONE 2026-10-25** | — | Reviewed storage, access, photo use and export against applicable Church guidance (SPEC §9); cleared before real data is used. |
| 5 | ~~Directory photo collection~~ **Confirmed acceptable 2026-10-25** | — | T-061 may be promoted. |
| 6 | ~~Anonymized PDF samples~~ **DONE 2026-10-25** | — | Committed to `fixtures/lcr-reports/` after Mike's review. |
| 7 | ~~Tailscale and Mac Studio~~ **DONE 2026-10-30** | — | Needed for T-063 and first install. Docker engine: OrbStack (decided 2026-10-25; already installed). Counselors asked to install Tailscale (2026-10-25); tailnet access and `tailscale serve` configured. |
| 8 | ~~Gender and gender-limited callings~~ **DECIDED 2026-10-30** | — | Keep member `gender` (`M` / `F`) from Member List and Members without Callings (with an `M` / `F` picker if an unmatched new row has no Member List entry). Seed calling gender rules from General Handbook 30.8.1 ([`docs/handbook-calling-gender.md`](docs/handbook-calling-gender.md)), including Sunday School presidency gender alignment (Handbook 13.2.2.1), plus an `M` / `F` / `Any` option when adding a custom position. Hard-refuse gender-mismatched placements (and filter/disable them in phone Move/Fill sheets). Contracts T-114–T-117. |
| 9 | ~~Youth/adult for members who hold callings~~ **DECIDED 2026-10-29** | — | Option (a): a fourth report, Member List. **Required, not optional** (2026-10-30). LCR path: Reports → Member Directory → Print. Contracts T-111, T-112. |
| 10 | ~~Which leaders show on ward tiles~~ **DECIDED 2026-10-29** | — | Bishopric, Elders Quorum, Primary, Sunday School, Young Women: president/bishop plus two counselors. No circles on Young Men/Aaronic, Out-of-Unit or Ward-wide. Relief Society included per the Presentation artboard; confirm. Contract T-110. |
| 11 | ~~Refreshed report fixtures (four PDFs)~~ **DONE 2026-10-30** | — | Mike added an anonymized Member List; T-113 made it match the other fixtures (`fixtures/lcr-reports/member-list.pdf`). LCR path confirmed: Reports → Member Directory → Print. |
| 12 | Hosted OIDC credentials (Google + optional Apple) | Only needed when deploying `WARDBOARD_AUTH_MODE=oidc` publicly (does not block Milestone 9 implementation/tests, which use a local mock OIDC server) | Create a free Google Cloud Console OAuth 2.0 Web Client (`<baseUrl>/api/auth/callback/google`) and, if enabling Sign in with Apple, a Services ID + `.p8` key in an Apple Developer account (`<baseUrl>/api/auth/callback/apple`). |
