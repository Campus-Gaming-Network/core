import { Link, createFileRoute, notFound } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { BreadcrumbLink, Breadcrumbs } from "../components/breadcrumbs";
import { ButtonLink } from "../components/button-link";
import { DetailHero } from "../components/detail-hero";
import { StatusLabel } from "../components/status-label";
import { TabLink, Tabs } from "../components/tabs";
import { PageNoticeView } from "../components/page-notice-view";
import { newIdempotencyKey } from "../components/idempotency-key";
import { reportContentNotices } from "../features/content-report/contracts";
import { ReportSection } from "../features/content-report/report-section";
import {
  RecordNotFound,
  RouteErrorView,
  RoutePending,
} from "../components/route-boundaries";
import { getEventViewerSession } from "../features/event-slice/auth.functions";
import {
  peoplePreviewSize,
  type PeopleListResult,
} from "../features/people-slice/contracts";
import { EventCard } from "../features/event-slice/event-card";
import { getTeamEvents } from "../features/event-slice/event.functions";
import { getTeamMembers } from "../features/people-slice/people.functions";
import {
  PeoplePreview,
  PeopleSignedOut,
} from "../features/people-slice/people-views";
import {
  validateTeamDetailSearch,
  type TeamDTO,
  type TeamMemberDTO,
  type TeamViewerState,
} from "../features/team-slice/contracts";
import { getTeamDetail } from "../features/team-slice/team.functions";
import {
  teamDetailNotices,
  teamHead,
} from "../features/team-slice/presentation";
import { schoolLocation } from "../features/school-slice/presentation";
import teamCSS from "../features/team-slice/teams.css?url";
import { Surface } from "../components/surface";
import {
  TeamActions,
  TeamManagementPanel,
} from "../features/team-slice/team-membership";

type TeamRouteData = {
  team: TeamDTO;
  events: Awaited<ReturnType<typeof getTeamEvents>>;
  viewer: TeamViewerState;
  ownerRoster?: TeamMemberDTO[];
  /** The first members; a visitor's read is a signed-out result. */
  members: PeopleListResult;
  hasSessionCookie: boolean;
  publicOrigin: string;
  idempotencyKey: string;
};

export const Route = createFileRoute("/teams/$slug")({
  validateSearch: validateTeamDetailSearch,
  loader: async ({ context, params }): Promise<TeamRouteData> => {
    const [detail, session, members, events] = await Promise.all([
      getTeamDetail({ data: { slug: params.slug } }),
      getEventViewerSession(),
      // A request with no session never reaches the API.
      getTeamMembers({
        data: { slug: params.slug, limit: peoplePreviewSize },
      }),
      getTeamEvents({ data: { slug: params.slug } }),
    ]);
    if (detail.status === "not_found") {
      throw notFound();
    }
    if (detail.status !== "found") {
      throw new Error("Team detail is unavailable");
    }
    if (session.status === "unavailable") {
      throw new Error("Team viewer session is unavailable");
    }

    return {
      team: detail.team,
      events,
      viewer:
        session.status === "authenticated"
          ? (detail.viewerRole ?? "non_member")
          : "anonymous",
      ...(detail.ownerRoster ? { ownerRoster: detail.ownerRoster } : {}),
      members,
      hasSessionCookie: detail.hasSessionCookie,
      publicOrigin: context.publicOrigin,
      idempotencyKey: newIdempotencyKey(),
    };
  },
  staleTime: 0,
  headers: ({ loaderData }) => ({
    "cache-control": loaderData?.hasSessionCookie
      ? "private, no-store"
      : "public, max-age=0, must-revalidate",
    vary: "Cookie",
  }),
  head: ({ loaderData }) => {
    // Without loader data the page is a not-found or error view, which sets
    // its own title and robots.
    if (!loaderData) return { links: [{ rel: "stylesheet", href: teamCSS }] };
    const head = teamHead(loaderData.team, loaderData.publicOrigin);
    return {
      ...head,
      links: [...head.links, { rel: "stylesheet", href: teamCSS }],
    };
  },
  pendingComponent: TeamPending,
  errorComponent: TeamError,
  notFoundComponent: () => <RecordNotFound kind="team" />,
  component: TeamPage,
});

function TeamPage() {
  const { events, idempotencyKey, members, ownerRoster, team, viewer } =
    Route.useLoaderData();
  const search = Route.useSearch();
  const location = team.school ? schoolLocation(team.school, "") : "";

  return (
    <main className="team-page">
      <DetailHero
        breadcrumbs={
          <Breadcrumbs current={team.name}>
            <BreadcrumbLink to="/teams">Teams</BreadcrumbLink>
          </Breadcrumbs>
        }
        initial={team.name}
      >
        <h1>{team.name}</h1>
        <p className="detail-hero__meta">
          {team.school ? (
            <>
              <Link to="/schools/$slug" params={{ slug: team.school.slug }}>
                {team.school.name}
              </Link>
              {location ? ` · ${location}` : null}
            </>
          ) : (
            "Independent team"
          )}
        </p>
        {team.games.length > 0 ? (
          <div className="tag-list" aria-label="Games">
            {team.games.map((game) => (
              <StatusLabel key={game.id}>{game.name}</StatusLabel>
            ))}
          </div>
        ) : null}
      </DetailHero>

      <Tabs label="Team sections">
        <TabLink current to="/teams/$slug" params={{ slug: team.slug }}>
          Overview
        </TabLink>
        <TabLink
          current={false}
          to="/teams/$slug/people"
          params={{ slug: team.slug }}
        >
          {`Members (${team.member_count})`}
        </TabLink>
      </Tabs>

      <PageNoticeView
        notice={
          search.report
            ? reportContentNotices[search.report]
            : search.team
              ? teamDetailNotices[search.team]
              : undefined
        }
      />

      <div className="layout-detail">
        <div className="layout-detail__main">
          <Surface
            aria-labelledby="team-about-title"
            className="team-about"
            variant="panel"
          >
            <h2 id="team-about-title">About</h2>
            <p>{team.description || "Team details are coming soon."}</p>
          </Surface>

          <Surface aria-labelledby="team-events-title" variant="flush">
            <div className="panel__header">
              <h2 id="team-events-title">Upcoming events</h2>
            </div>
            {events.unavailable ? (
              <p className="panel__body muted">
                Events are unavailable right now. Please check back soon.
              </p>
            ) : events.events.length > 0 ? (
              <div className="list directory-list">
                {events.events.map((event) => (
                  <EventCard event={event} key={event.id} showTeam={false} />
                ))}
              </div>
            ) : (
              <p className="panel__body muted">
                {team.name} has no upcoming public events.
              </p>
            )}
          </Surface>

          {viewer === "anonymous" ? (
            <Surface aria-labelledby="team-people-title" variant="panel">
              <h2 id="team-people-title">Members</h2>
              <PeopleSignedOut
                message="Log in to see the members of this team."
                next={`/teams/${team.slug}`}
              />
            </Surface>
          ) : (
            <Surface variant="card" aria-labelledby="team-people-title">
              <h2 id="team-people-title">Members</h2>
              <PeoplePreview empty="No members yet." result={members} />
              {members.status === "found" && members.list.people.length > 0 ? (
                <div className="detail-card-body">
                  <Link
                    aria-label={`See everyone on ${team.name}`}
                    className="link with-arrow"
                    to="/teams/$slug/people"
                    params={{ slug: team.slug }}
                  >
                    See everyone
                    <ArrowRight
                      aria-hidden="true"
                      size={14}
                      strokeWidth={2.25}
                    />
                  </Link>
                </div>
              ) : null}
            </Surface>
          )}

          {viewer === "owner" ? (
            <Surface
              variant="panel"
              className="team-manage"
              aria-labelledby="team-actions"
            >
              <div className="section-heading">
                <h2 id="team-actions">Manage team</h2>
                <ButtonLink
                  params={{ slug: team.slug }}
                  to="/teams/$slug/edit"
                  variant="secondary"
                >
                  Edit team
                </ButtonLink>
              </div>
              <TeamManagementPanel
                members={ownerRoster ?? []}
                slug={team.slug}
              />
            </Surface>
          ) : null}
        </div>

        <aside className="layout-detail__aside" aria-label="Membership">
          <section className="team-header__actions panel">
            <TeamActions slug={team.slug} viewer={viewer} />
          </section>
        </aside>
      </div>
      {viewer === "owner" ? null : (
        <ReportSection
          idempotencyKey={idempotencyKey}
          signedIn={viewer !== "anonymous"}
          slug={team.slug}
          target="team"
        />
      )}
    </main>
  );
}

function TeamPending() {
  return <RoutePending message="Loading team…" />;
}

function TeamError() {
  return (
    <RouteErrorView
      title="Team unavailable"
      heading="We could not load this team."
    />
  );
}
