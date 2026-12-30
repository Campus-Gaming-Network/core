import { Link, createFileRoute } from "@tanstack/react-router";
import { CopyIdButton } from "../components/copy-id-button";
import { formatCount } from "../components/format-count";
import { adminTitle } from "../components/page-title";
import { Timestamp } from "../components/timestamp";
import {
  CatalogAuditPanel,
  CatalogNoticeView,
  StateBadge,
} from "../features/catalog/catalog-components";
import { getTeamDetail } from "../features/catalog/catalog.functions";
import {
  DetailPanel,
  PeopleList,
  SchoolLink,
  TeamModerationForm,
  UserText,
} from "../features/catalog/content-components";
import {
  hideCategoryLabels,
  teamState,
} from "../features/catalog/content-contracts";
import { validateCatalogDetailSearch } from "../features/catalog/contracts";
import {
  DetailFact,
  ReportsPanel,
} from "../features/moderation/moderation-components";

export const Route = createFileRoute("/teams/$teamId")({
  validateSearch: validateCatalogDetailSearch,
  loaderDeps: ({ search }) => ({
    audit_after: search.audit_after,
    audit_before: search.audit_before,
  }),
  loader: ({ context, params, deps }) =>
    getTeamDetail({
      data: {
        id: params.teamId,
        ...deps,
        include_reports:
          context.admin.status === "authenticated" &&
          context.admin.session.capabilities.includes("reports.read"),
      },
    }),
  staleTime: 0,
  head: ({ loaderData }) => ({
    meta: [{ title: adminTitle(loaderData?.team.name ?? "Team", "Teams") }],
  }),
  component: TeamDetailPage,
});

function TeamDetailPage() {
  const { team, audit, reports, publicURL } = Route.useLoaderData();
  const search = Route.useSearch();
  const { admin } = Route.useRouteContext();
  const capabilities =
    admin.status === "authenticated" ? admin.session.capabilities : [];
  const state = teamState(team);
  const withRole = (role: string) =>
    team.members.filter((member) => member.role === role);

  return (
    <div className="page-stack detail-page">
      <header className="detail-header">
        <div>
          <Link className="back-link" to="/teams">
            ← Teams
          </Link>
          <h1>{team.name}</h1>
          <CopyIdButton entity="team" id={team.id} />
        </div>
        <StateBadge state={state} />
      </header>

      <CatalogNoticeView notice={search.notice} />

      <DetailPanel id="team-facts" title="Team information">
        <dl className="detail-facts">
          <DetailFact label="Owner">
            <PeopleList people={[team.owner]} />
          </DetailFact>
          <DetailFact label="School">
            {team.school ? <SchoolLink school={team.school} /> : "None"}
          </DetailFact>
          <DetailFact label="Games">
            {team.content.games.map((game) => game.name).join(", ") || "None"}
          </DetailFact>
          <DetailFact label="Members">
            {formatCount(team.member_count)}
          </DetailFact>
          {team.deleted_at ? (
            <DetailFact label="Deleted">
              <Timestamp value={team.deleted_at} />
            </DetailFact>
          ) : null}
          {team.hidden_at ? (
            <DetailFact label="Hidden">
              <Timestamp value={team.hidden_at} />
            </DetailFact>
          ) : null}
          {team.hidden_category ? (
            <DetailFact label="Hidden for">
              {hideCategoryLabels[team.hidden_category]}
            </DetailFact>
          ) : null}
          <DetailFact label="Created">
            <Timestamp value={team.created_at} />
          </DetailFact>
          <DetailFact label="Last changed">
            <Timestamp value={team.updated_at} />
          </DetailFact>
        </dl>
        <UserText title="Description" value={team.content.description} />
        {publicURL && state === "published" ? (
          <div className="related-actions">
            <a
              className="secondary-button"
              href={publicURL}
              rel="noreferrer"
              target="_blank"
            >
              View public page
            </a>
          </div>
        ) : null}
      </DetailPanel>

      <DetailPanel id="team-people" title="People">
        <dl className="detail-facts">
          <DetailFact label="Captains">
            <PeopleList people={withRole("captain")} />
          </DetailFact>
          <DetailFact label="Members">
            <PeopleList people={withRole("member")} />
          </DetailFact>
        </dl>
      </DetailPanel>

      {reports ? (
        <ReportsPanel
          empty="Nobody has reported this team."
          reports={reports}
          title="Reports against this team"
        />
      ) : null}

      {capabilities.includes("teams.manage") && state !== "deleted" ? (
        <DetailPanel id="team-actions" title="Actions">
          <TeamModerationForm team={team} />
        </DetailPanel>
      ) : null}

      {capabilities.includes("audit.read") ? (
        <CatalogAuditPanel
          audit={audit}
          path={`/teams/${encodeURIComponent(team.id)}`}
          search={search}
        />
      ) : null}
    </div>
  );
}
