import { adminTitle } from "../components/page-title";
import { Timestamp } from "../components/timestamp";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CopyIdButton } from "../components/copy-id-button";
import {
  CatalogAuditPanel,
  CatalogNoticeView,
  CommandForm,
  StateBadge,
} from "../features/catalog/catalog-components";
import { getUserDetail } from "../features/catalog/catalog.functions";
import {
  validateCatalogDetailSearch,
  verificationLabel,
} from "../features/catalog/contracts";
import { hasRecentStepUp } from "../features/catalog/step-up";
import {
  DetailPanel,
  EventsTable,
  TeamsTable,
} from "../features/catalog/content-components";
import {
  DetailFact,
  ReportsPanel,
} from "../features/moderation/moderation-components";

export const Route = createFileRoute("/users/$userId")({
  validateSearch: validateCatalogDetailSearch,
  loaderDeps: ({ search }) => ({
    audit_after: search.audit_after,
    audit_before: search.audit_before,
  }),
  loader: ({ context, params, deps }) => {
    const capabilities =
      context.admin.status === "authenticated"
        ? context.admin.session.capabilities
        : [];
    return getUserDetail({
      data: {
        id: params.userId,
        ...deps,
        include: {
          reports: capabilities.includes("reports.read"),
          events: capabilities.includes("events.read"),
          teams: capabilities.includes("teams.read"),
        },
      },
    });
  },
  staleTime: 0,
  head: ({ loaderData }) => ({
    meta: [{ title: adminTitle(loaderData?.user.name ?? "User", "Users") }],
  }),
  component: UserDetailPage,
});

function UserDetailPage() {
  const { user, audit, reports, events, teams } = Route.useLoaderData();
  const search = Route.useSearch();
  const { admin } = Route.useRouteContext();
  const session = admin.status === "authenticated" ? admin.session : undefined;
  const capabilities = session?.capabilities ?? [];
  const stepUpReady = hasRecentStepUp(session?.step_up_at, Date.now());
  const path = `/users/${encodeURIComponent(user.id)}`;
  const deleted = user.account_status === "deleted";
  const staffFaculty = user.verification_level === "staff_faculty";
  const canReadReports = capabilities.includes("reports.read");
  const canReadSupport = capabilities.includes("support.read");

  return (
    <div className="page-stack detail-page">
      <header className="detail-header">
        <div>
          <Link className="back-link" to="/users">
            ← Users
          </Link>
          <h1>{user.name}</h1>
          <CopyIdButton entity="user" id={user.id} />
        </div>
        <StateBadge state={user.account_status} />
      </header>

      <CatalogNoticeView notice={search.notice} />

      <section className="detail-panel" aria-labelledby="user-facts">
        <div className="panel-heading">
          <div>
            <h2 id="user-facts">Account summary</h2>
          </div>
        </div>
        <dl className="detail-facts">
          <DetailFact label="Email">{user.email}</DetailFact>
          <DetailFact label="Email verified">
            {user.email_verified_at ? (
              <Timestamp value={user.email_verified_at} />
            ) : (
              "Not verified"
            )}
          </DetailFact>
          <DetailFact label="Verification level">
            {verificationLabel(user.verification_level)}
          </DetailFact>
          <DetailFact label="Home school">
            {user.home_school_id ? (
              <Link
                params={{ schoolId: user.home_school_id }}
                to="/schools/$schoolId"
              >
                {user.home_school_name || "View school"}
              </Link>
            ) : (
              "None"
            )}
          </DetailFact>
          <DetailFact label="Site admin">
            {user.site_admin ? "Yes" : "No"}
          </DetailFact>
          <DetailFact label="School admin grants">
            {user.school_admin_count}
          </DetailFact>
          <DetailFact label="Last changed">
            <Timestamp value={user.updated_at} />
          </DetailFact>
        </dl>
      </section>

      {canReadReports || canReadSupport ? (
        <section className="detail-panel" aria-labelledby="related-queues">
          <div className="panel-heading">
            <div>
              <h2 id="related-queues">Queues for this user</h2>
            </div>
          </div>
          <div className="related-actions">
            {canReadSupport ? (
              <Link
                className="secondary-button"
                search={{ user: user.id, status: "all" }}
                to="/support-tickets"
              >
                View support tickets
              </Link>
            ) : null}
            {canReadReports ? (
              <Link
                className="secondary-button"
                search={{ user: user.id, status: "all" }}
                to="/reports"
              >
                View submitted reports
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}

      {reports ? (
        <ReportsPanel
          empty="Nobody has reported this account."
          reports={reports}
          title="Reports against this user"
        />
      ) : null}

      {events?.events.length ? (
        <DetailPanel id="user-events" title="Public events">
          <EventsTable events={events.events} label="Public events" />
          {events.next_cursor ? (
            <div className="related-actions">
              <Link
                className="secondary-button"
                search={{ owner: user.id, state: "active" }}
                to="/events"
              >
                View all events
              </Link>
            </div>
          ) : null}
        </DetailPanel>
      ) : null}

      {teams?.teams.length ? (
        <DetailPanel id="user-teams" title="Public teams">
          <TeamsTable label="Public teams" teams={teams.teams} />
          {teams.next_cursor ? (
            <div className="related-actions">
              <Link
                className="secondary-button"
                search={{ owner: user.id, state: "active" }}
                to="/teams"
              >
                View all teams
              </Link>
            </div>
          ) : null}
        </DetailPanel>
      ) : null}

      {!deleted &&
      (capabilities.includes("trust_grants.manage") ||
        capabilities.includes("users.manage_status") ||
        capabilities.includes("site_grants.manage")) ? (
        <section className="detail-panel" aria-labelledby="user-actions">
          <div className="panel-heading">
            <div>
              <h2 id="user-actions">Account actions</h2>
            </div>
          </div>

          {capabilities.includes("trust_grants.manage") ? (
            <CommandForm
              command="user.trust"
              expectedUpdatedAt={user.updated_at}
              id={user.id}
              returnPath={path}
              submitLabel="Update trust level"
              title="Staff or faculty"
            >
              <label>
                Staff or faculty
                {/* Keyed by the saved level: a form reset returns a select to
                    the option it first rendered with, so without the key it
                    would offer the old level after a save. */}
                <select
                  key={String(staffFaculty)}
                  defaultValue={staffFaculty ? "true" : "false"}
                  name="staff_faculty"
                >
                  <option value="true">Staff or faculty</option>
                  <option value="false">Not staff or faculty</option>
                </select>
              </label>
            </CommandForm>
          ) : null}

          {capabilities.includes("users.manage_status") ? (
            user.account_status === "active" ? (
              <CommandForm
                command="user.suspend"
                expectedUpdatedAt={user.updated_at}
                id={user.id}
                returnPath={path}
                stepUpReady={stepUpReady}
                submitLabel="Suspend account"
                title="Suspend"
              />
            ) : (
              <CommandForm
                command="user.reactivate"
                expectedUpdatedAt={user.updated_at}
                id={user.id}
                returnPath={path}
                stepUpReady={stepUpReady}
                submitLabel="Reactivate account"
                title="Reactivate"
              />
            )
          ) : null}

          {capabilities.includes("site_grants.manage") ? (
            user.site_admin ? (
              <p className="field-help">
                This account is a site admin. Revoke access from{" "}
                <Link to="/access/site-admins">Site admins</Link>.
              </p>
            ) : (
              <CommandForm
                command="site_grant.grant"
                expectedUpdatedAt={user.updated_at}
                hiddenFields={{ user_id: user.id }}
                id={user.id}
                returnPath={path}
                stepUpReady={stepUpReady}
                submitLabel="Grant site-admin access"
                title="Site-admin access"
              />
            )
          ) : null}
        </section>
      ) : null}

      {capabilities.includes("audit.read") ? (
        <CatalogAuditPanel audit={audit} path={path} search={search} />
      ) : null}
    </div>
  );
}
