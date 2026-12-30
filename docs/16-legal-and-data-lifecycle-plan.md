# 16 — Legal and data-lifecycle plan

> Open tasks now live in [GitHub Issues](https://github.com/Campus-Gaming-Network/core/issues) and the [CGN core project board](https://github.com/orgs/Campus-Gaming-Network/projects/4). This document remains as reference; its checklists are no longer updated.

Status captured on 2026-09-04. This is an engineering and product tracker, not
legal advice or a statement that Campus Gaming Network complies with any law.
“Implemented” below means present in the current worktree; it does not mean the
change has been merged, deployed, or legally reviewed.

## Working policy targets

These are the product targets to build against until reviewed copy and operator
decisions replace them:

| Record             | Target                                                               | Clock                                                                                                          |
| ------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Support ticket     | Purge 12 months after the ticket becomes `resolved` or `closed`      | `retention_started_at`; clear it if the ticket is reopened and start a new clock when it next becomes terminal |
| Safety report      | Purge 24 months after the report becomes `resolved` or `closed`      | `retention_started_at`, with the same reopen/restart behavior                                                  |
| Domain audit entry | Purge after 24 months unless it is needed for an active case or hold | Normally `created_at`; define the associated-case rule before automation                                       |
| Database backup    | Expire within 90 days                                                | Backup creation date; verify the actual provider schedule and deletion behavior before launch                  |
| Launch list        | Delete every address after the release announcement is sent          | Held in Resend, not the database; the operator deletes it by hand ([13](./13-deployment-plan.md#4-launch))     |

### Automated purges in force

The API runs an hourly maintenance sweeper (`apps/api/internal/maintenance`)
that deletes in batches of 1,000 and is safe to rerun. It enforces these
operational (non-legal-hold) windows:

| Table                                                                 | Deleted when                                                                                                                 |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `auth_sessions`, `email_verification_tokens`, `password_reset_tokens` | Expired, revoked, consumed, or soft-deleted more than 24 hours ago                                                           |
| `event_private_unlocks`                                               | Expired or soft-deleted more than 24 hours ago                                                                               |
| `admin_sessions`                                                      | Idle- or absolute-expired, or revoked, more than 24 hours ago, and not referenced by `audit_logs` or `admin_security_events` |
| `email_outbox`                                                        | Delivered or permanently failed more than 30 days ago (pending and retrying rows are never deleted)                          |
| `user_activity_days`                                                  | The UTC day is more than 13 months before the run's UTC date                                                                 |

`audit_logs` and `admin_security_events` are never purged by this job, and
`admin_sessions` rows they reference are kept so the append-only history keeps
its session link. The 12-month support ticket, 24-month report, and 24-month
audit targets above are not automated: they need the legal-hold model below
first, and the sweeper does not touch those tables. Rate-limit state is held
in API process memory with a bounded size, so it has no table to purge. Create
idempotency keys are columns on their records and live and die with them.

`user_activity_days` holds one row per account per UTC day on which it made a
signed-in API request, and nothing else: no page, IP address, or user agent.
It exists to count daily, weekly, and monthly active accounts and retention.
The API writes the row on the account's first authenticated request of the
day and writes nothing for a deleted or suspended account. The rows are in
the data export and are deleted with the account.

An event or team a site admin hides keeps its rows, RSVPs, and members so it
can be restored. The data export still gives its organizers the event, with
the time it was removed, and leaves it out of everyone else's.

No eligible record should be purged until a legal-hold check has run. An active
investigation, appeal, dispute, preservation request, or applicable legal duty
may suspend the ordinary clock for the minimum necessary records. Access and use
remain limited to the reason for retention. The California Attorney General’s
[consumer deletion guidance](https://oag.ca.gov/privacy/ccpa) describes deletion
rights and exceptions that should be considered when the launch scope is known.

## Now — implemented foundation and current behavior

### Versioned policy acceptance at signup

- [x] Migration `000019_policy_acceptance.up.sql` adds immutable
      `policy_documents` and append-only `user_policy_acceptances`, and publishes
      the current placeholder Terms and Privacy text as version
      `draft-2026-10-06`. Migration `000050_privacy_cookies.up.sql` publishes
      Privacy `draft-2026-11-17`, which adds a cookies section (`cgn_session`,
      `cgn_event_unlock_<event>`, `cgn_signup_email`, all strictly necessary,
      so no consent banner) and describes Plausible and Sentry. Adding a
      cookie, tracker, or third-party embed means a new Privacy version and a
      new look at whether consent is needed.
- [x] Signup requires one unchecked control that agrees to the Terms and
      acknowledges the Privacy Policy, with links to the exact versions. The API
      resolves the named versions against the published record, rejects a
      missing, false, stale, or unknown claim, and writes both acceptances in the
      signup transaction. No IP address or user agent is recorded.
- [x] Existing accounts have no acceptance row. Asking them to accept is the
      existing-user flow below.
- Acceptance rows are kept when an account is anonymized on deletion. Whether
  they should be removed then is an open retention decision.
- Still open: what counts as a material change, the notice period, and which
  changes need renewed agreement. These need legal input, not code.

### Operations foundation

- [x] Migration `000010_operations_foundation.up.sql` adds report/support
      assignment, resolution notes, retention-clock timestamps and cleanup indexes;
      append-oriented `audit_logs`; and user-scoped `notifications`.
- [x] Report and support queue repository updates write their before/after audit
      record in the same transaction as the queue change.
- [x] A report or ticket first entering `resolved` or `closed` starts its
      retention clock. A terminal-to-terminal change preserves it; reopening clears
      it; and a later terminal transition starts a fresh clock. Existing terminal
      records are conservatively backfilled from `updated_at`.
- [x] Notification repository reads and mark-read operations are scoped to the
      owning user, and creation locks and verifies an active recipient so deletion
      cannot race with a new notification. Notifications are deleted during
      account deletion.
- [x] CI now provisions PostgreSQL, applies migrations, and supplies
      `API_DATABASE_URL` before `go test ./...`, so database-backed operations and
      account-deletion tests no longer silently skip in CI.

The foundation deliberately has no public or admin HTTP routes yet. Repository
methods alone do not provide site-admin authorization.

### Account deletion

The current deletion transaction:

- [x] Replaces the user’s email and name, removes the bio, resets account trust
      fields, marks the account deleted, revokes live sessions, and removes pending
      verification/reset tokens.
- [x] Deletes personally scoped social links, school follows, team memberships,
      event RSVPs/interests, event-organizer membership, notifications, and
      activity days.
- [x] Passes a club the account was the last owner of to its longest-serving
      active editor, then member, or leaves it unclaimed with its page intact;
      then deletes the account's club roles, ownership offers, editor invites
      sent to its address, and its club claims and requests with their
      evidence. Claim decisions stay in the audit history.
- [x] Transfers an owned team to the longest-tenured captain, then member, or
      soft-deletes a team with no successor.
- [x] Transfers a future created event to the longest-tenured other active
      organizer. It archives future events with no active successor and archives
      past events rather than rewriting their historical creator.
- [x] Detaches support tickets from the deleted account. Terminal tickets also
      have their direct contact email/name scrubbed; open or in-review tickets keep
      contact fields so the support conversation can finish and carry a deletion
      marker so the queue transition scrubs them when they become terminal.
- [x] Unassigns report/support work assigned to the deleted user and retains
      domain audit history. Reports can remain linked to the now-anonymized user row.
- [x] Ignores suspended/deleted team and event successor candidates, scopes role
      updates to the affected records, and revokes active school-admin and
      site-admin grants while keeping their history. Deleting the last active
      site admin is refused with `409 last_site_admin`.
- [x] Queues a cancellation email to active `yes`/`maybe` attendees of each
      archived event that has not ended (see the event lifecycle section below).

Retained records may still contain incidental personal information in support
messages, report reasons, resolution notes, notification payloads, or audit JSON.
Removing the direct user foreign key or contact columns is not sufficient to
anonymize those free-text and JSON fields.

## Blocked — operator facts and reviewed legal copy

Production Terms and Privacy copy should remain blocked until the operator
supplies and confirms:

- [ ] Legal operator name, any public business name, physical/mailing address,
      and support/privacy contact details.
- [ ] State/country of formation, intended governing law and venue, and whether
      the Terms will include arbitration or a class-action waiver.
- [ ] Initial launch geography and whether access will be limited to the United
      States and adults age 18 or older.
- [ ] Final provider list and purposes, including Railway, Cloudflare, Resend,
      Sentry (error monitoring), and Plausible (cookieless page and goal
      analytics on the public site, through the site's own origin; see
      [13 — Deployment](./13-deployment-plan.md)).
- [ ] Whether personal information is sold or shared for cross-context
      behavioral advertising, and whether targeted advertising is planned.
- [ ] Confirmation of the retention targets in this document, the provider’s
      real backup retention/deletion behavior, and who may authorize a legal hold.
- [ ] A contact and operating process for access, correction, deletion, and
      appeal requests.

Only after those facts and the exact document text are settled should the team
assign production policy versions and make acceptance mandatory. The Ninth
Circuit’s [Berman v. Freedom Financial Network opinion](https://cdn.ca9.uscourts.gov/datastore/opinions/2022/04/05/20-16900.pdf)
is the already-reviewed primary source for making terms conspicuous and tying
affirmative action to assent; final signup copy and presentation still need
legal review for the actual launch.

## Later — tracked implementation

Items marked **pre-launch** should not wait until after a public release.

### Versioned Terms agreement and Privacy acknowledgement — pre-launch

- [ ] Add immutable policy-document records with document type, public version,
      effective time, content hash, and the exact rendered artifact or durable
      source reference. Publishing a new version must not mutate the old one.
- [ ] Add append-only user acceptance records with user, policy-document id,
      accepted time, and source (`signup` or `policy_update`). Do not collect an IP
      address or user agent solely for this record without a documented need and
      retention rule.
- [ ] Keep the semantics separate: the user **agrees** to the Terms and
      **acknowledges** the Privacy Policy. Use a required, initially unchecked
      signup control with direct links to both exact versions.
- [ ] Extend signup API input and validation so the server records the currently
      published versions in the same transaction as account creation and rejects
      missing, false, stale, or unknown document/version claims. Do not trust a
      client-supplied version without resolving it to a published server record.
- [ ] Extend the signup UI/action payload and accessible validation/error copy.
- [ ] Add migration tests; repository/service/handler tests; web payload and
      component tests; and an end-to-end signup test that proves the two accepted
      versions were stored.
- [ ] Migration rule: do not fabricate historical acceptance for existing
      users. Leave them without an acceptance record and route them through the
      existing-user flow below.
- [ ] Define “material change,” notice timing, grace period, and which changes
      require renewed Terms agreement versus notice or a legally required privacy
      consent.

### Existing-user reacceptance — pre-launch if accounts already exist

- [ ] Present the current required Terms version after login when no matching
      acceptance exists; preserve access to account deletion, privacy requests, and
      logout even when the user declines.
- [ ] Record each new affirmative acceptance rather than overwriting history.
- [ ] Send or display the required change notice and test the accepted,
      declined, stale-version, and interrupted-session paths.

### Retention, holds, and purge jobs — pre-launch policy; automation may follow

- [ ] Model legal holds with scope, reason, creator, start/end timestamps and an
      auditable release action. The purge query must exclude held records before any
      delete or redaction occurs.
- [ ] Implement idempotent, bounded cleanup jobs for the 12-month support and
      24-month report/audit targets, with dry-run counts, metrics, failure alerts,
      and tests around terminal transitions and exact cutoff boundaries.
- [ ] Decide whether each expiry action hard-deletes the row or preserves a
      minimal non-personal aggregate. Never keep the original free text under the
      label “anonymous” without proving it has been de-identified.
- [ ] Inventory and minimize incidental personal information in support
      messages, report reasons, resolution notes, and audit before/after/metadata
      JSON. Avoid copying full record bodies into audit entries when a narrower
      change record is sufficient.
- [ ] Document a manual runbook until cleanup is automated: owner, cadence,
      query/review steps, hold check, evidence recorded, and recovery procedure.
- [ ] Configure backups to expire within 90 days, document that deleted data may
      persist in isolated backups until expiry, restrict restoration access, and
      ensure restored data is re-subjected to completed deletion/purge requests.

### Event lifecycle on account deletion — pre-launch

- [x] Transfer future events with another active organizer; archive future
      events without one and archive past events without rewriting ownership.
- [x] Queue one cancellation email per active `yes`/`maybe` recipient of each
      cancelled event that has not ended, in the deletion transaction's email
      outbox. The outbox worker delivers and retries after commit, so email
      failure cannot roll back deletion.
- [x] Add database tests for active successor selection, orphan cancellation,
      child-record archival, past-event archival, and account-related support data.
- [x] Test attendee selection (active `yes`/`maybe` recipients, no email for
      ended events) against PostgreSQL; outbox tests cover retry, poison
      messages, and delivery after commit.

### Avatars — resolved

The web app draws each avatar itself from the public user id, using the
Boring Avatars library (MIT) and its Beam style. No browser contacts an
avatar service, so Boring Avatars is not a provider, and no opt-out or separate
disclosure is needed. The avatar is a pure function of the id and stores
nothing new.

- [ ] Privacy copy may say, in one sentence, that avatars are generated by this
      site from the public user id.

### People lists

Signed-in people can list who is going to an event, who has a school as their
home school, and who is on a team (`GET /events/:slug/attendees`,
`GET /schools/:slug/members`, `GET /teams/:slug/members`). The lists make each
listed person’s name, avatar id, verification level, and trust indicators visible
to every signed-in account, so they are part of the privacy inventory.

- [x] Only signed-in viewers can read a list. Anonymous requests get `401`, and
      list responses are marked `private, no-store`.
- [x] A row carries the person’s id (the input to the avatar), name,
      verification level, role indicators, and team role. It carries no email
      address, bio, school, or RSVP answer.
- [x] A user can opt out with the `show_in_lists` account setting, on by default.
      Opting out removes them from every list immediately, except for the event's
      organizers and the school's admins, and leaves their RSVPs, memberships, and
      counts unchanged.
- [x] Deleted, suspended, and email-unverified accounts are never listed. Account
      deletion also removes the person’s memberships and RSVPs outright.
- [x] A private event’s list is gated like the event page, so its attendees are
      not disclosed to a viewer who has not unlocked it.
- [ ] Privacy copy should say that signed-in members can see the name and avatar
      of people who RSVP to an event, belong to a school, or join a team, and
      that the account setting turns this off. Decide with counsel whether the
      default should be opt-out (current) or opt-in before launch.

### Privacy request operations

- [x] Authenticated data export: Settings → Your data downloads a JSON file
      covering the account and profile, school follows and admin roles, site
      roles, game lists, teams, organized events, RSVPs and interests, support
      and report submissions, notifications, policy-acceptance history, and
      sign-in sessions, and the days the account was active
      ([04](./04-api.md#data-export)). It needs the current
      password, is rate limited, is built on request and never stored (so there
      is no file to expire), and each download writes a `user.data_exported`
      audit row.
- [x] Correction paths: the Your data page points to profile settings (name,
      bio, links, home school, game lists, list visibility) and email and
      password settings, and to a support form prefilled as a "Privacy
      request" for records that cannot be self-edited, such as a submitted
      report.
- [ ] Document identity verification, request status, response deadlines,
      denial/appeal handling, and authorized agents once launch geography is
      known (depends on the operator facts above).
- [ ] Keep deletion and privacy-request access available to users who decline a
      new Terms version. Nothing gates them yet; the reacceptance flow (#44)
      must leave `/settings/data`, `/settings/delete-account`, `/support`, and
      logout reachable.

### Operations surfaces

Site-admin bootstrap, the report/support queue and audit endpoints, and the
queue UI are tracked as `AC-003`, `AC-008`, and `AC-012` in
[20 — Admin Console v1 engineering plan](./20-admin-console-v1-engineering-plan.md).

- [x] Authenticated notification list, unread-count, mark-read, and
      mark-all-read endpoints and an in-app inbox at `/notifications`, through
      their own repository rather than the operations one
      ([04](./04-api.md#notifications--announcements)).
- [x] Audit deletion-triggered queue unassignment: each report or support ticket
      unassigned because its assignee deleted their account gets a
      `report.assignee_deleted` or `support_ticket.assignee_deleted` entry, with
      the deleted account as actor, in the deletion transaction.
- [ ] Adopt audit writes for the other account-lifecycle domain mutations
      (team and event transfers, revoked grants); the audit guarantee covers
      queue changes, not every direct transactional maintenance change.

### Known trust and infrastructure mismatches — pre-launch

- [x] **`.edu` verification:** verified inboxes whose normalized domain ends
      exactly in `.edu` promote `basic` accounts to `verified`; valid subdomains
      and mixed case qualify, lookalike suffixes do not, and staff/faculty grants
      are preserved. The product copy treats this as a limited domain trust signal,
      not proof of enrollment, current affiliation, or identity.
- [x] **Forwarded-IP rate limits:** the BFF forwards an authenticated,
      normalized visitor address from Railway or Cloudflare, and the API keys
      limits by visitor, target, and account (`CGN-001` in
      [17](https://github.com/Campus-Gaming-Network/core/blob/next/docs/archive/17-codebase-review-action-plan.md)). The limiter is still
      process-local, so run one API instance until it is replaced.

## Completion gate

Before public launch, re-check this tracker against the deployed configuration,
not just source code. At minimum: reviewed Terms/Privacy are published;
versioned signup acceptance is proven end to end; deletion-triggered event email
is complete; `.edu` and client-IP mismatches are resolved; retention/hold ownership and the backup window are
confirmed; and privacy requests have a usable operating path. These checks are
release criteria, not a claim of compliance.
