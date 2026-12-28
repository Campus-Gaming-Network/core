# 10 — Delivery status

> Open tasks now live in [GitHub Issues](https://github.com/Campus-Gaming-Network/core/issues) and the [CGN core project board](https://github.com/orgs/Campus-Gaming-Network/projects/4). This document remains as reference; its checklists are no longer updated.

Feature and launch-gate checklist for Campus Gaming Network. Locked product decisions live in the other docs (`01`, `05`, `08`), and each fact has one owner listed in the [docs index](./README.md#sources-of-truth) — not repeated here.

Work is grouped **Now** (building toward the first public release), **Next** (planned immediately after), and **Later** (planned, not yet scheduled). Nothing here is written off — Later means "not scheduled yet", not "out of scope".

**Current focus, milestone, and next tasks:** see [00 — Current state](./00-current-state.md).

**Priority order:**

1. Quality pass on current user journeys: signup, event creation, RSVP, team joining, and dashboard.
2. Lightweight moderation and operations: reports/support queue, deactivation tools, audit history, and notifications.
3. Expand trust and safety beyond the first role and content-filtering pass.
4. Production-readiness hardening: monitoring, legal content, performance, and launch checks.
5. Clubs: the core shipped; seeding clubs from the research list (#120) and recruiting posts (#125) remain ([05 — Phase 6a](./05-roadmap.md#phase-6a--clubs)). Tournaments: single elimination is built; round robin and Swiss (#269) and double elimination (#270) remain ([05 — Phase 6b](./05-roadmap.md#phase-6b--tournaments)).

**First release slice:** auth → home school on signup → schools search/follow → events + games → teams → dashboard.

**Engineering backlog:** open [GitHub Issues](https://github.com/Campus-Gaming-Network/core/issues).
The 2026-09-05 review's [action plan](https://github.com/Campus-Gaming-Network/core/blob/next/docs/archive/17-codebase-review-action-plan.md) is complete and archived.

**School seed:** 6,243 operating schools (4,943 main · **1,300 branch**). Import all, `is_active=true`; branch campuses use the same UI/UX; review later in the Admin Console.

**Games:** imported from IGDB when users pick them in the event and team forms; site admins correct, hide, and delete them in the Admin Console. The catalog starts with the seed's starter set; the six hand-made launch games were removed.

---

## Decided before coding

No blocking decisions left for media/slugs/email. Optional later: exact default banner asset design.

| Topic           | Decision                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Event slug hash | **8** Base64URL chars                                                                                                                          |
| Images          | Admin logo uploads accept **PNG or JPG only**, max **5 MB**; bundled institutional assets also include SVG.                                    |
| Event banners   | Default placeholder image/background — **no user uploads yet**                                                                                 |
| School logos    | Admin uploads take precedence over validated bundled logos, then initials; see [coverage and sources](./09-school-data.md#institutional-logos) |
| Email From      | `events@`, `account@`, and `notifications@`; later: `support@campusgamingnetwork.com`                                                          |
| Paid events     | Off-site-payment listings only; no CGN checkout/payments                                                                                       |
| Deploy path     | Railway hosts TanStack Start, Go API, and PostgreSQL; Cloudflare manages DNS/protection                                                        |

---

## Now — first public release

### Foundation

- [x] Docker Compose: TanStack Start, Go API, Postgres (M1-friendly)
- [x] Project skeletons + BFF wiring
- [x] Health checks
- [x] Resend wired for transactional email
- [x] Deploy path selected: Railway for web, API, and Postgres
- [x] Add Railway web/API/seed config, production Docker builds, migration pre-deploy, health checks, and smoke script
- [x] Replace the main Next.js frontend with the locally validated TanStack Start application in `apps/web`; remove the temporary `apps/web-start` service and source tree
- [ ] Provision Railway staging/production + DNS + backups and execute the documented launch/smoke-test flow

### Pre-launch polish

- [x] Historical Next.js dependency sweep: Next.js 16.3 cleared 9 high-severity advisories plus transitive `postcss`/`sharp`; Go and oxlint were refreshed in the same readiness pass
- [x] Run a fresh online production-runtime dependency audit for TanStack Start; the current registry reports zero vulnerabilities after excluding development-optional build tooling that is not copied into the runtime image
- [x] Go toolchain refresh: Go 1.27.1 for the API module, CI, Docker build, and local formatting; API runtime image on Alpine 3.24
- [x] Per-page metadata and social tags, with `noindex` on authenticated, token, private, and unlisted routes
- [x] TanStack Router pending, error, and not-found boundaries with direct HTTP coverage proving missing entities return 404
- [x] Transactional email failures no longer fail the committed write behind them (RSVP, signup, password reset)
- [x] Argon2id password hashing with parameters stored per hash
- [x] Account deletion and anonymization via `DELETE /me`, with team ownership succession
- [x] Bounded rate-limiter memory and an hourly batched sweeper for expired sessions, tokens, event unlocks, Admin Console sessions, and finished email outbox rows
- [x] Panic recovery middleware, HTTP server timeouts, configurable database pool ceiling
- [x] School catalog served from memory with HTTP caching; dead trigram indexes dropped (search 9.4 ms → 1.0 ms)
- [x] Operations foundation: assignable report/support queues with retention clocks, transactional audit history, user-scoped notifications, and PostgreSQL-backed CI tests
- [x] Account deletion transfers future events to an active co-organizer or archives them, archives orphan/past events and their child records, detaches support cases, scrubs terminal contact fields, removes personal notifications and team/event roles, revokes school-admin and site-admin grants while keeping their audited history, and unassigns operations queues
- [x] Notify active yes/maybe attendees when account deletion archives an orphaned future event
- [ ] Replace placeholder Terms/Privacy, obtain legal review, and require versioned Terms agreement/Privacy acknowledgement at signup
- [ ] Confirm retention windows and legal-hold ownership; document the manual retention runbook before enabling purge automation
- [x] Draw Boring Avatars on this site instead of calling a hosted service, so no disclosure or opt-out is needed
- [x] Promote verified `.edu` inboxes to the limited verified-student trust tier, shown as a badge, without downgrading staff/faculty grants
- [x] Preserve authenticated visitor identity through Cloudflare/Railway and the BFF; scope rate limits by visitor, target, and account
- [x] Require explicit POST confirmation before consuming an email-verification token; scanner-style GET requests cannot verify accounts
- [x] Fail web and API startup on unsafe staging/production configuration while preserving deliberate local Compose defaults
- [x] Run a focused real-stack browser suite through built TanStack Start, the Go API, disposable PostgreSQL, the email outbox, and a Resend HTTP stub; repeat every journey twice in CI while retaining the fast fake-API suite
- [x] Replace message-fragment HTTP error classification with typed, stable application errors and one centralized mapper (`CGN-017`)
- [x] Split the event domain and HTTP router tests into capability and route-family files without changing public behavior (`CGN-018`)
- [x] Make event, team, report, and support-ticket creation idempotent, so a double submit or a retry after a timeout returns the original record
- [x] Give redirect notices a typed per-page allowlist with correct alert/status severity (`CGN-020`)

### Auth & profiles

- [x] Signup / login / logout
- [x] Signup requires selecting a home school or checking "I'm not at a school"
- [x] Search the full active school catalog from signup, event create/edit, and team create without a fixed first-page picker
- [x] Verification email + explicit confirmation + resend (rate limited)
- [x] 18+ checkbox (store timestamp)
- [x] Forgot / reset password
- [x] Profile: single **name** field, bio, socials, timezone
- [x] Boring Avatars Beam avatars drawn by the web app, with initials fallback
- [x] Public profile at `/users/:public_id` (permanent public ID)
- [x] Edit profile page at `/settings/profile`, linked from the owner's public profile and the account menu (Settings)
- [x] Your events (`/account/events`: going, maybe, interested, and created), Your schools (`/account/schools`), Your teams (`/account/teams`), and Your clubs (`/account/clubs`, with the viewer's club requests and claims and their status) pages, linked from the account menu
- [x] `show_in_lists` account setting (on by default) that opts a person out of every people list; returned by `GET /me` and changed with `PATCH /me`

### Schools

- [x] One-time import of **all** seed schools as `is_active=true` (main + branch; same UI/UX)
- [x] Public search/browse (Postgres), including logged out
- [x] Filter-preserving previous/next browse navigation with explicit page metadata and no total-count query
- [x] School detail by slug
- [x] Follow / unfollow school
- [x] Empty states for school list + school page
- [x] School member list: people whose home school it is, signed-in only (`GET /schools/:slug/members`)

### Games (IGDB import)

- [x] Site admins edit, hide, and delete stored games; they do not add or import games
- [x] Covers stored in Postgres and served by the API (`GET /games/:slug/cover`)
- [x] Refresh an imported game from IGDB without changing its name or slug
- [x] IGDB attribution on the FAQ page
- [x] Browse/filter events by catalog games
- [x] End users cannot edit games
- [x] Users add a missing game from the event and team forms: IGDB search (cached for 24 hours) or a typed name
- [x] Seed command imports a starter set of games from IGDB

### Events

- [x] Create / edit / soft-cancel (no approval; cancellation email to active yes/maybe RSVPs)
- [x] Slug = `slugify(title) + "-" + base64url(sha256(...))` (**8** chars)
- [x] Visibility: public / unlisted / private
- [x] Private: content fully gated (not inspectable); password form to unlock
- [x] Optional capacity (count **RSVP yes** only)
- [x] Paid event toggle + off-site payment note/link only (no CGN payment processing)
- [x] RSVP yes/no/maybe
- [x] RSVP confirmation email + ICS on yes (Resend)
- [x] Add to calendar link on the event page (`/api/events/:slug/calendar.ics`)
- [x] Share card with a copyable event link on the event page
- [x] Interested (favorite) separate from RSVP
- [x] Browse/filter public events by game, school, and format (no near-you yet)
- [x] Bidirectional cursor pagination that preserves game, school, and format filters
- [x] Lifecycle UI: upcoming / happening now / ended / full
- [x] Missing/deleted event page
- [x] Rate limit event create + private unlock attempts
- [x] Default event banner/background placeholder (no custom uploads yet)
- [x] Timezone-aware recurring events (weekly, biweekly, or monthly; inclusive local end date; DST/month-end rules; max one year; independent occurrences)
- [x] Occurrence-only editing with immutable recurrence fields at the web and API boundaries
- [x] Native local event date/time entry with profile-defaulted timezone selection and explicit DST-edge validation
- [x] Cancellation notifications to active yes/maybe RSVPs (best-effort email)
- [x] Attendee lists: Going (yes) and Maybe, signed-in only, hidden for a private event until the viewer unlocks or organizes it (`GET /events/:slug/attendees`)
- [x] Empty states for events browse
- [x] Event activity log: every change is recorded, served by `GET /events/:slug/activity`, with an Updates section on the event page and a full log at `/events/:slug/activity` (#292, #293)
- [x] Calendar `SEQUENCE` rises on every edit in both the `.ics` export and the RSVP email, and email invites carry `STATUS` (#295)

### Teams

- [x] Create team
- [x] **Public** team page
- [x] Bidirectional cursor pagination that preserves game and school filters
- [x] Choose the school filter by searching school names (shared school search/select, works without JavaScript) and clear it from the page
- [x] Password only required to **join / interact**
- [x] Captains + ownership transfer
- [x] Team member list with roles, signed-in only; the owner roster stays unfiltered (`GET /teams/:slug/members`)
- [x] Dashboard shows team activity
- [x] Joining a team locks the team row, so concurrent joins cannot exceed the team's limits (#296)

### Clubs

Spec and order: [05 — Phase 6a](./05-roadmap.md#phase-6a--clubs).

- [x] Club records, a club page, and a Clubs section on school pages (#115)
- [x] Site admins create and manage unclaimed clubs in the Admin Console (#116)
- [x] Officers claim a club or request one; site admins review (#117)
- [x] Owners and editors edit the club page, invite editors, and transfer ownership (#118)
- [x] Students join clubs on CGN and see the member list (#262)
- [x] Clubs directory with search and filters (#261)
- [x] Club pages show when details were last confirmed; officers confirm them, and lapsed confirmations are flagged (#119)
- [x] A club can host an event (#124)
- [ ] Clean up and seed clubs from the university research list (#120; needs the owner)
- [ ] Club recruiting posts: tryouts and open roles (#125; needs a spec)

### Dashboard & content

- [x] Upcoming RSVPs and followed-school events on the signed-in home page, with full lists on Your events and Your schools
- [x] Homepage (works with little/no UGC), with six-event previews of public events this week (under way or starting in the next seven days) and after it, in the events page order and the six most popular schools (active members plus public events hosted), falling back to the alphabetical list until any school has activity
- [x] "Popular games" on the home page and the school page: up to eight games ranked by upcoming public events (at that school on the school page), each linking to the filtered events list; hidden when no game has an upcoming event
- [x] Cold-start plan (demo seed and/or “create first event” CTA)
- [x] FAQ and About; Terms and Privacy routes exist pending reviewed copy
- [x] Support ticket form — **anyone** can submit (logged out OK)
- [x] Web pages and previews for the event, school, and team people lists, and the opt-out control on the Edit profile page

### Safety (baseline)

- [x] Rate limits: signup, login, resend verification, password recovery, event create, private unlock, team create and join, reports, support tickets
- [x] Basic blocked-language filtering on user-authored text
- [x] Report event + report user (queued for Admin Console review)
- [x] New-account abuse limits (basic)

---

## Next — immediately after the first release

### Admin Console (`admin.campusgamingnetwork.com` — TanStack Start in `apps/admin`)

Tracked ticket by ticket in [20 — Admin Console v1 engineering plan](./20-admin-console-v1-engineering-plan.md).

- [ ] Review and deactivate bad seed schools once catalog management ships

### Product polish

- [x] Sentry/error monitoring for the web app, the Admin Console, and the API
- [x] Analytics (non-GA): the Plausible integration is shipped; creating the staging Plausible site and setting `PLAUSIBLE_DOMAIN` remain owner steps tracked in #112
- [x] Frontend regression coverage for routes, components, server functions, native forms, and the built Nitro runtime
- [x] Open Graph share image, favicon, `robots.txt`, and `sitemap.xml`

### Active product milestone

- [x] Complete frontend regression coverage for signup, event creation, RSVP, team joining, and dashboard flows
- [x] Complete mobile and accessibility pass on the primary journeys: 44px touch targets, sized checkboxes, and 320px reflow are covered by the browser suite; native controls follow the dark color scheme and the profile name autofills. Screen-reader and real-device checks are not part of it
- [x] Define initial support/report/audit retention targets and track legal-hold/purge follow-up
- [x] Add school admin/faculty role indicators
- [x] Add event organizer badges

---

## Later — planned, not yet scheduled

### Near-term candidates

- [ ] Google Maps embed (address text is enough first)
- [x] Event co-organizers: email invites, edit rights, removal and stepping down, and creator transfer
- [ ] Richer profile fields (majors, graduation automation, faculty extras)
- [x] Database-backed audit-history foundation (broader domain adoption and UIs remain)
- [x] Notification inbox: `/notifications` with an unread badge in the header; event cancellations and accepted co-organizer invites write notices
- [ ] User-visible activity history
- [ ] Site-wide announcements
- [ ] Impersonation
- [ ] Bulk or scheduled IGDB sync (single-game refresh is implemented)

### Larger feature areas

- [x] Clubs (see [05 — Phase 6a](./05-roadmap.md#phase-6a--clubs) for what is later)
- [ ] Tournaments
- [ ] On-site payments
- [ ] Waitlists
- [ ] Team invite-link tokens
- [ ] Feature flags
- [ ] **Near you** / geo discovery
- [ ] **Custom event banner uploads** (with strict moderation)
- [ ] Friends graph
- [ ] WebSockets / live updates
- [ ] Custom avatars
- [ ] Elasticsearch
- [ ] International schools

---

## Suggested order

1. Foundation + auth + schools + **game catalog**
2. Events (default banners) + teams + dashboard + legal/support
3. Admin Console (TanStack Start), separate release — school logos
4. Work down the Later list by value
