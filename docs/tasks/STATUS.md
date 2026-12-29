# Task status

Candidate and discovered work that has not yet been promoted into a task contract is tracked in [`BACKLOG.md`](./BACKLOG.md). Planned roadmap tasks and their dependencies are in [`PLAN.md`](./PLAN.md); the shell-integration wave (T-075–T-083) is in [`integration-plan.md`](./integration-plan.md); the phone, photos and import wave (T-092 onward) is in [`phone-integration-plan.md`](./phone-integration-plan.md); a task appears here once the controller writes its contract.

| Task | Title | Milestone | State | Rounds | Human checks pending |
|---|---|---|---|---|---|
| T-064 | OpenCode harness adapter and README section | — (agent infra, off-roadmap) | done | 1 | OpenCode TUI smoke: Tab to controller, `@` list shows implementer/verifier, one real delegation |
| T-001 | Monorepo bootstrap, automated environment setup, and quality gate | 1 — Foundations | done | 1 | none (optional: first GitHub Actions run green) |
| T-002 | Server skeleton | 1 — Foundations | done | 1 | none |
| T-003 | Web skeleton, e2e harness, and GUI capture pipeline | 1 — Foundations | done | 2 | iPhone shell render (after T-063) |
| T-004 | Design tokens and base components | 1 — Foundations | done | 1 | gallery look on desktop and phone |
| T-005 | SQLite schema and migrations | 1 — Foundations | done | 2 | none |
| T-006 | Docker image | 1 — Foundations | done | 1 | compose up/restart on the Mac Studio with OrbStack |
| T-007 | Domain model and fictional fixture ward | 2 — Board domain | done | 1 | none |
| T-021 | Identity provider interface and Tailscale provider | 3 — Server and collaboration | done | 1 | tailscale serve sign-in and direct-localhost refusal (after T-063) |
| T-008 | Derived views | 2 — Board domain | done | 1 | none |
| T-009 | Move and fill (and the operation conventions) | 2 — Board domain | done | 1 | none |
| T-017 | Removed state and acceptance eligibility | 2 — Board domain | done | 1 | none |
| T-020 | Tags and affinities | 2 — Board domain | done | 1 | none |
| T-010 | Swap and release occupant | 2 — Board domain | done | 1 | none |
| T-011 | Release and dugout | 2 — Board domain | done | 1 | none |
| T-012 | Groups and positions | 2 — Board domain | done | 1 | none |
| T-013 | Presidency release rule | 2 — Board domain | done | 1 | none |
| T-014 | Second-calling detection | 2 — Board domain | done | 1 | none |
| T-015 | Needs-approval placements | 2 — Board domain | done | 1 | none |
| T-065 | OpenCode always uses qwen3.8-27b-splash | — (agent infra, off-roadmap) | done | 2 | OpenCode run confirms all roles on lmstudio/qwen3.8-27b-splash |
| T-066 | Keep nested fixtures out of the Docker image | 1 — Foundations | done | 1 | none |
| T-067 | Run the Docker smoke test in the quality gate | 1 — Foundations | done | 1 | verify.sh with OrbStack stopped fails clearly (after T-066) |
| T-016 | Net diff | 2 — Board domain | done | 2 | none |
| T-019 | Search and filters | 2 — Board domain | done | 1 | none |
| T-018 | Oversight and accepted summary | 2 — Board domain | done | 1 | none |
| T-022 | Authorization: users, roles and invitations | 3 — Server and collaboration | done | 1 | tailscale serve: initial admin opens the app; a second tailnet login is forbidden (after T-063) |
| T-023 | Board persistence | 3 — Server and collaboration | done | 2 | none |
| T-024 | Operation channel | 3 — Server and collaboration | done | 1 | none |
| T-068 | Local dev run with the fictional ward | 3 — Server and collaboration | done | 1 | `pnpm dev`: open http://127.0.0.1:5180 in a desktop browser and a phone (same machine), confirm the shell loads; optional `pnpm dev -- --reset` |
| T-063 | Tailscale and Mac Studio runbook | 7 — Deployment | done | 2 | first install + serve + backup/restore drill on the Mac Studio (pending Human Backlog item) |
| T-029 | Web sync layer | 3 — Server and collaboration | done | 1 | two windows: offline on server stop, Live + Reconnected on restart |
| T-031 | Canvas and zoom levels | 4 — Desktop board | done | 1 | zoom/pan feel and thresholds in Chrome; TV readability |
| T-069 | Antigravity model guidance names Gemini 4 Argon, not "pro" | — (agent infra, off-roadmap) | done | 1 | Antigravity controller run names Gemini Flash / Gemini 4 Argon, never a Pro model |
| T-070 | Preview harness for standalone board views | 4 — Desktop board | done | 1 | none |
| T-032 | Level 1: ward overview | 4 — Desktop board | done | 1 | TV readability of tiles from the meeting table |
| T-033 | Level 2: organization | 4 — Desktop board | done | 1 | none |
| T-034 | Level 3: group detail and add position | 4 — Desktop board | done | 1 | none |
| T-025 | Proposal lifecycle | 3 — Server and collaboration | done | 1 | none |
| T-027 | Photo storage | 3 — Server and collaboration | done | 2 | none |
| T-026 | Member profile service | 3 — Server and collaboration | done | 1 | none |
| T-028 | Backup and restore | 3 — Server and collaboration | done | 1 | backup download + restore into a fresh volume on the Mac Studio (part of the T-063 drill) |
| T-071 | Session, baseline and shared-data sync for the shell | 4 — Desktop board | done | 1 | none |
| T-040 | Removed markers and divergence summary | 4 — Desktop board | done | 1 | none |
| T-044 | Aaronic Priesthood view and oversight changes | 4 — Desktop board | done | 2 | none |
| T-045 | Presentation mode (TV layout) | 4 — Desktop board | done | 2 | office TV: /__preview/presentation readable from the meeting table; proposed ring + "Proposed" on Ari Sample visible |
| T-030 | App shell | 4 — Desktop board | done | 2 | desktop: add a position from another window, confirm zoom/pan unchanged |
| T-036 | Dugout panel | 4 — Desktop board | done | 1 | none |
| T-038 | Search and filters UI | 4 — Desktop board | done | 1 | none |
| T-072 | Access management over the operation channel | 4 — Desktop board | done | 1 | after T-046 + T-063: invite a counselor, revoke, confirm their browser disconnects |
| T-042 | Proposal summary page | 4 — Desktop board | done | 1 | none |
| T-052 | PDF extraction harness | 6 — Import and photos | done | 1 | none |
| T-037 | Person inspector and notes | 4 — Desktop board | done | 1 | none |
| T-041 | Read-only Current and Start proposal | 4 — Desktop board | done | 1 | none |
| T-053 | Callings by Organization parser | 6 — Import and photos | done | 1 | none |
| T-054 | Members without Callings parser | 6 — Import and photos | done | 1 | none |
| T-055 | Out-of-Unit Callings parser | 6 — Import and photos | done | 2 | none |
| T-046 | Settings | 4 — Desktop board | done | 1 | none |
| T-047 | Phone shell and board switcher | 5 — Phone | done | 1 | iPhone: bottom tabs clear the home indicator; switcher sheet comfortable one-handed (after integration) |
| T-073 | Out-of-unit rules: dugout, second-calling, search | 2 — Board domain | done | 1 | none |
| T-074 | Out-of-Unit card and view | 4 — Desktop board | done | 1 | office TV: Out-of-Unit tile reads as separate from ward organizations (after integration) |
| T-035 | Drag and drop with dialogs | 4 — Desktop board | done | 1 | after integration: desktop Chrome drag feel and obvious drop target; iPhone long-press does not start a drag or scroll |
| T-075 | Sync client methods: proposals, members, access, settings | 4 — Desktop board | done | 1 | none |
| T-076 | Board views: Aaronic view and removed markers in the app | 4 — Desktop board | done | 2 | none |
| T-077 | Desktop editing: dugout panel, drag and drop, search | 4 — Desktop board | done | 2 | desktop Chrome: drag feel and obvious drop target; iPhone on a Draft: swipes on dugout rows scroll, no drag starts |
| T-078 | Person inspector and notes in the app | 4 — Desktop board | done | 1 | none |
| T-079 | Read-only Current bar and Start proposal in the app | 4 — Desktop board | done | 2 | none |
| T-080 | Settings page in the app | 4 — Desktop board | done | 1 | Mac Studio: download a backup from Settings and restore it (T-063 drill); phone: open Settings and confirm user-row actions are reachable |
| T-081 | Presentation mode in the app | 4 — Desktop board | done | 2 | office TV: present from the laptop; readable; Exit by keyboard |
| T-082 | Proposal summary page in the app | 4 — Desktop board | done | 1 | none |
| T-083 | Out-of-Unit tile, view and drags on the board | 4 — Desktop board | done | 2 | office TV: Out-of-Unit tile reads as separate; desktop: drag feel, hover the tile while dragging opens it |
| T-084 | e2e specs edit their own proposals, not the shared fixture | 4 — Desktop board | done | 2 | none |
| T-085 | Update OpenCode model test pin to arch-llama/qwen3.8-27b | — (agent infra, off-roadmap) | done | 1 | none |
| T-039 | Tags and affinities editor | 4 — Desktop board | done | 1 | none |
| T-043 | Accepted proposal view | 4 — Desktop board | done | 1 | none |
| T-086 | Server: deleteTag, getTagUsage, acceptedAt | 4 — Desktop board | done | 2 | none |
| T-087 | Sync client methods: tags, needs approval, proposal status | 4 — Desktop board | done | 2 | none |
| T-088 | Member and calling tags in the app | 4 — Desktop board | done | 2 | none |
| T-089 | Tag library on the Settings page | 4 — Desktop board | done | 2 | none |
| T-090 | Accepted view and Accept in the app | 4 — Desktop board | done | 1 | none |
| T-048 | Phone board and organization screens | 5 — Phone | done | 1 | iPhone, after the shell is mounted at /: tap Primary and confirm the list and back control are comfortable one-handed |
| T-049 | Phone person and move sheets | 5 — Phone | done | 1 | iPhone, after the shell is mounted at /: tap a member on the Board tab, tap Move…, filter and tap a vacant destination, and confirm both sheets feel natural one-handed |
| T-050 | Phone search and dugout | 5 — Phone | done | 1 | iPhone, after the shell is mounted at /: switch to the Search and Dugout tabs, filter by chip, and confirm scrolling and tap targets feel comfortable one-handed |
| T-051 | Phone changes screen | 5 — Phone | done | 1 | iPhone, after the shell is mounted at /: open the Changes tab on a proposal, expand and collapse the sections, and confirm the Accept bar and bottom nav sit cleanly above the home indicator |
| T-056 | Allow-list and leakage checks | 6 — Import and photos | done | 2 | none |
| T-060 | Photo upload and comparison | 6 — Import and photos | done | 1 | iPhone: open /__preview/photos and confirm the comparison can be used one-handed without sideways scrolling |
| T-091 | Machine-wide Playwright slot pool | — (test infrastructure, off-roadmap) | done | 2 | none |
| T-057 | Identity reconciliation | 6 — Import and photos | done | 1 | none |
| T-058 | Import replace on the server | 6 — Import and photos | done | 2 | none |
| T-059 | Import preview UI | 6 — Import and photos | done | 1 | iPhone: open /__preview/import, match one name and treat the other as new, and confirm one-handed use without sideways scrolling |
| T-062 | Import guide and AI-operator prompt | 6 — Import and photos | done | 1 | none |
| T-061 | Directory photo collector | 6 — Import and photos | done | 3 | Mac Studio: `pnpm --filter @wardboard/collector run collect -- --staging ~/wardboard-staging`, sign in, press Enter; note `Unsupported directory layout` or completion; if complete, check the bundle holds only individual faces and `manifest.json` names only; run again with `--cleanup` and confirm the folder is gone; never commit or share the bundle |
| T-092 | Phone layout at the app root, with the Board tab | 5 — Phone | done | 2 | iPhone Safari: open `/`, confirm the phone layout, tabs clear the home indicator, one-thumb switcher sheet, rotate and back; open `/?layout=desktop` (address shows `/`), then `/?layout=auto` returns the phone layout. The earlier T-047–T-051 iPhone checks can now be done at `/` for the Board tab |
| T-093 | Portrait and photo upload in the desktop person inspector | 6 — Import and photos | done | 1 | desktop Chrome: upload a few-MB fictional image and confirm the inspector portrait is crisp and cropped; two windows: portrait appears in the second without reload |
| T-094 | Phone person, move and fill sheets on the live board | 5 — Phone | done | 1 | iPhone Safari at `/` on a Draft: tap a member, Move…, filter and tap a vacant calling; tap a vacancy and fill it from the dugout; confirm a second-calling dialog; confirm the sheets feel natural one-handed and the TV/desktop on the same proposal updates live |
| T-097 | Import screen in Settings | 6 — Import and photos | done | 1 | desktop Chrome on a disposable data directory: import the three PDFs from `fixtures/lcr-reports/`, resolve the identities, replace Current, confirm the flow reads clearly and the board shows the new import date |
| T-100 | Portraits on cards, dugout and presentation | 6 — Import and photos | done | 1 | office TV, presentation mode: with real-sized fictional placeholder portraits on two leaders, confirm the photos read clearly from across the room and look right beside leaders with initials |
| T-098 | Photo bundle import | 6 — Import and photos | done | 1 | none |
| T-102 | The first import creates Current on the server | 6 — Import and photos | done | 1 | none |
| T-103 | With no Current, the app opens the import workflow | 6 — Import and photos | done | 1 | on a fresh, disposable data directory: as the Admin in desktop Chrome, open `/`, import the three fixture PDFs, create Current, and confirm the setup reads clearly and lands on the board; open `/` on a phone during setup and confirm it reads well |
| T-104 | `pnpm dev -- --empty` starts a dev server with no Current | — (dev tooling, off-roadmap) | done | 1 | `pnpm dev -- --empty --reset` in desktop Chrome: Set up WardBoard appears; import the three fixture PDFs, create Current, land on the board; plain `pnpm dev` still has the fictional ward |
| T-105 | The import screen says which reports to download and how | 6 — Import and photos | done | 1 | at `/settings` and on `pnpm dev -- --empty --reset`: confirm the three hints match what LCR shows today, the steps are clear without the full guide, and the empty instance says "Create Current…" |
| T-106 | The import review is clearer on a first import and points to unresolved rows | 6 — Import and photos | done | 1 | `pnpm dev -- --empty --reset`: resolve all but one row, press Go to next, confirm the row is easy to find; check focus and scroll on a real phone |
| T-107 | Imported callings get their leadership roles and presidency groups | 6 — Import and photos | done | 1 | `pnpm dev -- --empty --reset` and import: the Bishopric and each presidency show leader circles; in a proposal, release the Elders Quorum President and confirm the counselors and secretary are released too |
| T-108 | The "Reconnected" notice hides itself | 3 — Server and collaboration | done | 1 | in `pnpm dev`, go back and forward in the browser or restart the server: "Reconnected" disappears after about 5 seconds; Dismiss still hides it sooner |
| T-109 | The import links the Aaronic bishopric rows to the Bishopric instead of creating seats | 6 — Import and photos | done | 1 | `pnpm dev -- --empty --reset`, then import the fixture PDFs. Aaronic Priesthood shows the bishop as the linked priests-quorum card, with no second bishopric. The Bishopric tile is unchanged |
| T-110 | Ward tiles show only the presidency's three leaders, on the organizations that have one | 4 — Desktop board | done | 1 | In `pnpm dev` and on the TV in presentation mode, confirm the presidency tiles read well: three circles where that presidency has three seats, and none on Aaronic/Young Men, Ward-wide, and Out-of-Unit. On the fictional ward, Sunday School has no second-counselor seat, so that tile shows two |
| T-111 | Parse the LCR Member List report for youth/adult | 6 — Import and photos | done | 1 | none |
| T-112 | The import requires the Member List to set youth/adult | 6 — Import and photos | done | 3 | none |
| T-113 | Make the Member List fixture readable and consistent with the other fixtures | 6 — Import and photos | done | 1 | open `fixtures/lcr-reports/member-list.pdf` in Preview and confirm it looks like LCR's printed Member List; confirm the menu path (Member List vs Member Directory) |
| T-114 | Core calling gender classification and placement rules | 1 — Core domain | done | 1 | none |
| T-115 | Parse and reconcile member gender from LCR reports | 2 — Importer | done | 2 | none |
| T-116 | Persist member and calling gender on server import and operations | 6 — Import and photos | done | 2 | none |
| T-117 | Gender requirement and mismatch controls in web UI | 4 — Desktop board | done | 1 | in `pnpm dev`, try dragging a male member onto a Relief Society seat (blocked), open Level 3 Add position and verify the Gender requirement selector, and on a phone viewport check that Move and Fill sheets list only gender-compatible destinations and candidates |
| T-101 | Phone profile sheet and add position | 5 — Phone | done | 1 | iPhone at `/`: on a Draft, add a position one-handed and upload a fictional JPEG from Profile; desktop shows the note and portrait without reload; on Current, Profile saves a note and Move and Add position are absent |
| T-099 | Import guide and operator prompt for the shipped collector | 6 — Import and photos | done | 1 | none |
| T-095 | Phone search and dugout tabs | 5 — Phone | done | 1 | iPhone at `/`: Search and Dugout replace the placeholder; filter with a chip; scroll and tap a person and Place one-handed; the sheet sits over that tab |
| T-096 | Phone changes tab and Accept | 5 — Phone | done | 1 | iPhone at `/`: on a Draft, open Changes, expand and collapse a section, and confirm the Accept bar sits above the bottom tabs and works with one hand |
| T-118 | Clear data between GUI capture scenarios | — (test infrastructure, off-roadmap) | done | 1 | none |
| T-119 | Admin photo-collection job | 8 — Directory photos from Settings | done | 1 | none |
| T-120 | Settings collect and review | 8 — Directory photos from Settings | done | 3 | on the WardBoard computer, as Admin, Collect from the directory and sign in yourself in the window that opens there; Continue; do not type the Church password into WardBoard or a phone |
| T-121 | Import guide for Settings collection | 8 — Directory photos from Settings | done | 1 | none |
| T-122 | Fast Playwright browser check, collector test cleanup, and CI browser cache | — (test infrastructure, off-roadmap) | done | 1 | none |
| T-123 | Machine-wide Docker smoke slot pool and signal cleanup | — (test infrastructure, off-roadmap) | done | 1 | none |
| T-124 | Automated ledger, evidence, and active-scope overlap check | — (agent infra, off-roadmap) | done | 1 | none |
| T-125 | Per-worker e2e server isolation and Playwright project filtering | — (test infrastructure, off-roadmap) | done | 1 | none |
| T-126 | Remove mouse-wheel zoom and allow vertical canvas scrolling | — (backlog: B-110, B-036) | done | 1 | desktop/phone scroll & zoom feel |
| T-127 | Harden PDF parser against infinite loops, DoS, PII error leaks, and column extraction bugs | — (backlog: B-082, B-083, B-084) | done | 1 | none |
| T-128 | Harden backup/restore atomicity, JPEG sanitizer, and photoRef integrity | — (backlog: B-086, B-087) | done | 1 | none |
| T-129 | Align needsApproval list-slot detection with diffBoards | — (backlog: B-091) | done | 1 | none |
| T-130 | Fix directory-v2 missing portraits, SPA/resume race, layout messages, and collector hardening | — (backlog: B-089, B-080, B-060, B-073) | done | 2 | live directory run tracked under B-079 |
| T-131 | Fix async TOCTOU races, shutdown cleanup, and unbounded/symlink reads in photo-collection/job.ts | — (backlog: B-090) | done | 1 | none |
| T-132 | Fix stale Current after import, PhotoBundleSection failures/cleanup race, DndSurface remote-edit crash, and Phone /settings navigation | — (backlog: B-092, B-093, B-094, B-095) | done | 1 | iPhone Settings navigation one-handed check |
| T-133 | Importer reconciliation, report parser edge cases, and server import hardening | — (backlog: B-085, B-102, B-054, B-055, B-056, B-066, B-113) | done | 1 | none |
| T-134 | Runnable own-computer & hosted-provider photo collection, 4th PDF prompt, and config/dev fixes | — (backlog: B-088, B-096, B-004, B-025) | done | 2 | Docker/hosted Settings guidance check |
| T-135 | Server security headers, Docker hardening, DB constraints, tx/upload/WS bounds, and CSV safety | — (backlog: B-100, B-101, B-007, B-008, B-016, B-023, B-043, B-049, B-112) | done | 2 | none |
| T-136 | Core structural-order consolidation, domain edge cases, validation, timestamps, and O(N) search | — (backlog: B-014, B-098, B-099, B-002, B-011, B-012, B-022, B-097) | done | 1 | none |
| T-137 | Web pan/zoom & PhoneSearch perf, desktop keyboard canvas nav, phone landmarks, modal focus traps, DnD polish, and PersonPanel layout shift | — (backlog: B-097, B-103, B-047, B-032, B-108) | done | 1 | keyboard board nav & PersonPanel dblclick feel |
| T-138 | Web sync client robustness and view correctness follow-ups | — (backlog: B-104, B-024, B-034, B-048, B-076) | done | 2 | none |
| T-139 | Web build code-splitting, preview gating, sync/me selectors, RequestResult typing, and desktop shell polish | — (backlog: B-105, B-035, B-037, B-041, B-044, B-050, B-081) | done | 2 | Settings Back-to-board view state |
| T-140 | Web design tokens, Removed/Summary/Presentation/Dugout/Photos/Import polish, and design doc alignment | — (backlog: B-028, B-029, B-033, B-039, B-051, B-057, B-062, B-064, B-111, B-065, B-105) | done | 1 | Dugout All chip, PhotoUpload button, TV footer |
| T-141 | Phone Settings layout, PhoneShell artboard polish, PhoneFillSheet wording, Current bar scoping, and single-h1 landmarks | — (backlog: B-040, B-059, B-063, B-065, B-077, B-103, B-105) | done | 1 | iPhone 390px Settings & PhoneShell check |
| T-142 | Tooling, scripts, Docker/docs cleanup, server job.test.ts flakes, and e2e stability | — (backlog: B-003, B-006, B-009, B-013, B-017, B-020, B-052, B-053, B-067, B-074, B-107, B-109, B-114, B-115) | done | 2 | none |
| T-143 | Core fixture ward gender metadata, Sunday School secretary cascade, distinct-ID helper, and non-zero seeded proposal diff | — (backlog: B-019, B-021, B-058, B-106) | done | 1 | none |
| T-144 | Final web route code-splitting (`BoardShell`/`PhoneApp`/`SettingsRoute`) and phone capture/test cleanups | — (backlog: B-105, B-116) | done | 1 | none |
| T-145 | OIDC config, migration 005, session store, and invite-link access | 9 — Hosted OIDC sign-in | done | 1 | none |
| T-146 | OIDC protocol routes (Google & optional Apple) and server/WS wiring | 9 — Hosted OIDC sign-in | done | 2 | none |
| T-147 | Web sign-in screen, sign-out, and Settings invite links | 9 — Hosted OIDC sign-in | done | 1 | live hosted HTTPS Google/Apple OAuth redirect & iPhone Safari Sign-in/Invite link/Sign out check |
| T-148 | Hosted OIDC deployment docs and Docker env config | 9 — Hosted OIDC sign-in | done | 1 | follow `docs/deploy.md` Hosted OIDC setup on first public HTTPS deployment |
| T-149 | Fix Linux CI failures in server photo-collection and WS backpressure tests | — (backlog: B-117) | done | 1 | none |
| T-150 | Bound `waitForCanvasSettled` to prevent Linux WebKit E2E timeouts | — (backlog: B-118) | in progress | 0 | none |
