# 05 — Roadmap

Phased delivery for a single developer. Each phase should be shippable. Do not pull later-phase work forward without a clear need.

**URLs:** first release = `campusgamingnetwork.com` · Admin Console = `admin.campusgamingnetwork.com` (separate TanStack Start release in `apps/admin`; in progress and release-gated).

**Infra:** Railway (TanStack Start web, Go API, PostgreSQL) · Cloudflare DNS/protection · Resend email (`events@` / `account@`) · game catalog imported from IGDB. `notifications@` sends activity email; `support@` workflows are later. Cloudflare R2 stores Admin Console logo uploads.

**Not yet scheduled:** on-site payments, waitlists, team invite links, feature flags, near-you, custom event banner uploads. Admin Console v1 is in progress and release-gated: it runs on staging and is not deployed to production.

**School seed:** import all 6,243 operating schools (4,943 main · 1,300 branch) as `is_active=true`; branch campuses use the same UI/UX; review later in the Admin Console.

## Phase 0 — Foundation

**Goal:** Empty app boots locally and deploys with health checks.

- Docker Compose: TanStack Start, Go API, Postgres (M1-friendly)
- TypeScript + Go project skeletons; BFF pattern wired
- Base layout (hand-written CSS); accessibility baseline
- `created_at` / `updated_at` / `deleted_at` conventions
- Health (`/health`, `/ready`)
- System logging vs audit logging distinction established
- CI lint/test stubs
- Railway deploy path for `campusgamingnetwork.com` with web, API, Postgres, migrations, backups, and DNS defined

**Exit:** `docker compose up` works; health green; blank accessible shell page.

**Production deploy decision:** [13 — Deployment plan](./13-deployment-plan.md)
locks the first release onto Railway for the TanStack Start web service, Go API
service, and PostgreSQL database, with Cloudflare for DNS/protection.

## Phase 1 — Auth, profiles, schools (read)

**Goal:** Users can register and browse schools.

**Detailed plan:** [12 — Phase 1 plan](../docs/archive/12-phase-1-plan.md)

- Signup / login / logout
- Signup sends verification email; link click verifies inbox
- Signup requires **18+** confirmation checkbox
- Forgot / reset password
- Verification levels: email verified → verified student (`.edu`) → staff/faculty
- Profile: single **name** field, bio, social links, timezone, a drawn Boring Avatars Beam avatar with initials fallback; URL `/users/:public_id`
- Home school selected on signup, or "I'm not at a school"; follow additional schools afterward
- One-time import of **all** `data/schools_seed.csv` rows as `is_active=true` (`unitid` optional on Admin Console creates)
- Public search/browse schools (Postgres `pg_trgm`); school detail by slug (clubs list arrives with Phase 6a)
- Rate limit signups + resend verification (Resend)
- Game catalog: games imported from IGDB, by a weekly job and by user picks (the six seeded launch games were removed)
- Support email + FAQ + About + Terms + Privacy stubs
- Simple homepage

**Exit:** Logged-out user can search schools; new user verifies email (18+) and can follow a school.

## Phase 2 — Events

**Goal:** Create events, RSVP, email+ICS on the main site.

- Create/edit/cancel events; cancellation emails to active yes/maybe RSVPs are
  handled as a best-effort side effect; **no approval**
- Slug = `slugify(title)-` + **8** Base64URL chars of SHA-256(creatorId\|createdDate\|title)
- Visibility: public / unlisted / private
- Private: gated/blurred content + password modal (no inspectable details pre-unlock)
- Optional capacity; counts **RSVP yes only**; when full, block yes (**no waitlist**)
- Online/in-person; description limit; **default banner placeholder** (no custom uploads); paid events allowed with off-site payment instructions only
- Location address with a directions link to Google Maps
- Show the creator as the event organizer
- RSVP yes/no/maybe; separate **interested** favorite
- Registration auto-close; lifecycle UI (upcoming / now / ended / full)
- Browse/filter public events by catalog games (**no near-you**)
- Confirmation email + ICS on RSVP yes via **Resend**
- Missing/deleted event page
- Rate limit event creation + private unlock attempts
- Support ticket submission from main site (**anyone**, including logged out)

**Exit:** User creates event → another user RSVPs yes → email received with calendar file.

## Phase 3 — Teams + dashboard

**Goal:** Teams and a useful home dashboard (clubs and tournaments come in Phase 6).

- Teams: create; **public** pages; password only to join/interact; captains; ownership transfer
- User dashboard: upcoming RSVPs, followed-school activity, team activity
- Report event + report user
- Role indicators for school admin / faculty
- Profanity filter on key text fields (or defer with note)

**Exit:** Student joins a team via password and sees a useful dashboard.

## Phase 3.5 — Product readiness and engagement

**Goal:** Make the existing events-and-teams product polished, trustworthy, and
reliable enough for real users before expanding into clubs and tournaments.

- Frontend regression coverage for signup, event creation, RSVP, team joining, and dashboard flows
- Mobile and accessibility pass on primary journeys
- Reviewed Terms and Privacy content
- **Implemented:** Sentry error monitoring for the web app, the Admin Console, and the API
- **Implemented:** Plausible product analytics on the public site (staging site setup is tracked in #112)
- **Implemented:** recurring events with weekly, biweekly, and monthly schedules up to one year;
  independent occurrence records with per-occurrence RSVP and cancellation
- **Implemented:** cancellation notifications as best-effort email to active yes/maybe RSVPs
- **Implemented:** stronger event discovery filters by game, school, and format
- **Implemented:** `.edu` verified-student badge UX
- **Implemented:** school-admin/staff-faculty role indicators and event organizer badges
- **Implemented:** basic blocked-language filtering on user-authored text
- Lightweight moderation and operations tools for reports and support tickets

**Exit:** A real user can discover an event, participate in it, join a team, and
receive trustworthy product feedback and notifications without the main flows
feeling unfinished.

## Phase 4 — Admin Console (TanStack Start, separate release)

**Status:** In progress — the moderation, catalog, access, and logo workflows are complete; production hardening and rollout remain. Ticket status lives in [20 — Admin Console v1 engineering plan](./20-admin-console-v1-engineering-plan.md).

**Goal:** After the first release, operators manage the catalog without SQL. Deploy `apps/admin` to `admin.campusgamingnetwork.com`.

- **TanStack Start** Admin Console in `apps/admin` (not shipped in the first release)
- Schools: create/edit/soft-delete, logos (**Admin Console-only** R2 PNG/JPG ≤5 MB), activation, school admins
- Games: edit, hide, delete, and refresh from IGDB; users add games, admins do not
- Users / ACL grants (school admin, staff/faculty)
- **Reports** queue
- **Support tickets** queue
- Site admin bootstrap (CLI / env seed)

**Exit:** Admin can edit a school, grant a school admin, and triage a report and a support ticket in the Admin Console.

## Phase 5 — Games enrichment

**Goal:** Grow the game catalog without one-at-a-time imports.

- **Implemented:** a weekly import of popular games from IGDB. Scheduled updates of stored games are later; a single game is refreshed in the Admin Console
- **Implemented:** popular games on the home page and by school
- Events/teams keep game associations

**Exit:** Catalog can grow without user-editable games.

## Phase 6a — Clubs

**Goal:** Every school's gaming clubs and esports programs have a page that
students join on CGN. See [01 — Product](./01-product.md#clubs).

In order (each issue names its own "Done when"):

1. **Done:** #114 — Clubs spec (this model)
2. **Done:** #115 — Schema, public API, club pages, and a Clubs section on school pages
3. **Done:** #116 — Site admins create and manage unclaimed clubs in the Admin Console
4. **Done:** #117 — Officers claim or request a club; site admins review
5. **Done:** #118 — Owners and editors: edit, invite editors, transfer ownership
6. **Done:** #262 — Students join clubs and see the member list
7. **Done:** #119 — Show when a club's details were last confirmed
8. **Done:** #124 — Let a club host an event
9. **Done:** #261 — Clubs directory

Later: assigning teams to clubs (Varsity, JV), join approval, co-hosted events.

**Exit:** A club on a school page that students can join, run by its officers.

## Phase 6b — Tournaments

**Goal:** Competitive layer. The spec is [01 — Product](./01-product.md#tournaments):
a tournament is part of one tournament-type event and shows on its page.

1. **Done:** settings and status (#263), solo and team registration (#265),
   an external bracket link (#264), and organizer approval (#324)
2. **Done:** single-elimination brackets (#266), organizer-entered results
   (#267), the tournament tabs and bracket view (#268), the seeding page
   (#333), and match times with the Schedule tab (#334)
3. Round robin and Swiss (#269)
4. Double elimination (#270)

**Exit:** a tournament event takes registrations and runs a single-elimination
bracket to a result.

## Phase 7 — Hardening & production ops

**Goal:** Safe to run with real users at scale.

- Expanded backup retention / point-in-time recovery beyond the launch baseline
- Extend the database-backed audit foundation across more domains; add user-visible activity history (**implemented:** the notification API and inbox)
- Broader rate limiting
- Impersonation for site admins (audited)
- On-site payments decision (paid events currently remain off-site-payment listings)
- Event/tournament **waitlists**
- Team **invite links**
- **Near you** / geo discovery
- Feature flags
- Announcements (if still deferred)
- Screen-reader and real-device accessibility checks
- Performance pass (SSR, code splitting)

**Exit:** Production checklist signed off.

## Later (not yet scheduled)

- On-site payments
- Waitlists
- Team invite-link tokens
- Near you / geo discovery
- Custom event banner uploads (with strict moderation)
- Feature flags
- Impersonation / site announcements (unless pulled into the Admin Console earlier)
- WebSockets / live updates
- Custom avatars
- Friends graph
- Elasticsearch (stay on Postgres search)
- International schools

## Suggested build order inside a phase

1. Schema + Go domain API
2. BFF + SSR page (main site) or Admin Console screens
3. Email/side effects
4. Audit/activity writes when that later slice is in scope
5. Rate limits
6. Deploy the app that owns the phase (main site vs Admin Console)
