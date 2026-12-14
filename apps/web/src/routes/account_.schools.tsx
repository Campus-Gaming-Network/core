import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { ButtonLink } from "../components/button-link";
import {
  DirectoryRow,
  directoryRowClassName,
} from "../components/directory-row";
import { PageHeading } from "../components/page-heading";
import { RouteErrorView, RoutePending } from "../components/route-boundaries";
import { SchoolMark } from "../components/school-mark";
import { Surface } from "../components/surface";
import type { AccountDashboardResult } from "../features/account-slice/contracts";
import { getAccountDashboard } from "../features/account-slice/account.functions";
import { AccountEventSection } from "../features/account-slice/account-lists";
import { yourPageHead } from "../features/account-slice/presentation";
import accountCSS from "../features/account-slice/account.css?url";
import { schoolLocation } from "../features/school-slice/presentation";

export const Route = createFileRoute("/account_/schools")({
  loader: async ({ context }) => {
    const dashboard = await getAccountDashboard();
    if (dashboard.status === "unauthenticated") {
      throw redirect({ to: "/login", search: { next: "/account/schools" } });
    }
    if (dashboard.status !== "found") {
      throw new Error("Your schools are unavailable");
    }
    return {
      homeSchool: dashboard.homeSchool,
      followedSchools: dashboard.followedSchools,
      events: dashboard.dashboardEvents.followed_school_events,
      unavailable: dashboard.unavailable,
      publicOrigin: context.publicOrigin,
    };
  },
  staleTime: 0,
  headers: () => ({ "cache-control": "private, no-store", vary: "Cookie" }),
  head: ({ loaderData }) => ({
    ...yourPageHead(loaderData?.publicOrigin, "schools"),
    links: [{ rel: "stylesheet", href: accountCSS }],
  }),
  pendingComponent: () => <RoutePending message="Loading your schools…" />,
  errorComponent: YourSchoolsError,
  component: YourSchoolsPage,
});

function YourSchoolsPage() {
  const { homeSchool, followedSchools, events, unavailable } =
    Route.useLoaderData();

  return (
    <main className="account-page your-page">
      <PageHeading
        actions={
          <ButtonLink to="/schools" variant="secondary">
            Find schools
          </ButtonLink>
        }
        supporting="Your home school, the schools you follow, and what is coming up at them."
        title="Your schools"
      />
      {homeSchool ? (
        <section className="section" aria-labelledby="home-school-title">
          <div className="section-heading">
            <h2 id="home-school-title">Home school</h2>
          </div>
          <SchoolList schools={[homeSchool]} />
        </section>
      ) : null}
      <section
        className="section"
        id="followed-schools"
        aria-labelledby="followed-schools-title"
      >
        <div className="section-heading">
          <h2 id="followed-schools-title">Schools you follow</h2>
        </div>
        {unavailable.followedSchools ? (
          <p role="alert">
            The schools you follow are unavailable right now. Please try again
            in a moment.
          </p>
        ) : followedSchools.length > 0 ? (
          <SchoolList schools={followedSchools} />
        ) : (
          <Surface as="div" variant="empty">
            <p>
              You are not following any schools yet. Follow one from its page to
              see its events here and on your home page.
            </p>
          </Surface>
        )}
      </section>
      {unavailable.dashboardEvents ? (
        <p role="alert">
          Events at the schools you follow are unavailable right now. Please try
          again in a moment.
        </p>
      ) : (
        <AccountEventSection
          empty={<p>Nothing is coming up at the schools you follow yet.</p>}
          events={events}
          heading="Events at schools you follow"
          headingId="followed-school-events-title"
          sectionId="events"
          variant="followed"
        />
      )}
    </main>
  );
}

function SchoolList({
  schools,
}: {
  schools: Extract<
    AccountDashboardResult,
    { status: "found" }
  >["followedSchools"];
}) {
  return (
    <div className="list list--panel">
      {schools.map((school) => (
        <Link
          className={directoryRowClassName}
          key={school.id}
          to="/schools/$slug"
          params={{ slug: school.slug }}
        >
          <DirectoryRow
            identity={
              <SchoolMark
                logoURL={school.logo_url}
                name={school.name}
                size={44}
                slug={school.slug}
              />
            }
            meta={[schoolLocation(school)]}
            name={school.name}
          />
        </Link>
      ))}
    </div>
  );
}

function YourSchoolsError() {
  return (
    <RouteErrorView
      eyebrow="Your schools unavailable"
      heading="We could not load your schools."
    />
  );
}
