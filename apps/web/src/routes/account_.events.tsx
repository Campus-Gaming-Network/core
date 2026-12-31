import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { ButtonLink } from "../components/button-link";
import { PageHeading } from "../components/page-heading";
import { RouteErrorView, RoutePending } from "../components/route-boundaries";
import {
  getAccountDashboard,
  getEventPage,
} from "../features/account-slice/account.functions";
import { validateYourEventsSearch } from "../features/account-slice/contracts";
import { AccountEventSection } from "../features/account-slice/account-lists";
import { yourPageHead } from "../features/account-slice/presentation";
import accountCSS from "../features/account-slice/account.css?url";
import { ownedSearch } from "../search-params";
import type { EventPageResult } from "../features/account-slice/contracts";

const validateSearch = ownedSearch(validateYourEventsSearch, {
  created: true,
  past: true,
});

export const Route = createFileRoute("/account_/events")({
  validateSearch,
  loaderDeps: ({ search }) => ({ created: search.created, past: search.past }),
  loader: async ({ context, deps }) => {
    const [dashboard, past, created] = await Promise.all([
      getAccountDashboard(),
      getEventPage({ data: { list: "past", after: deps.past } }),
      getEventPage({ data: { list: "created", after: deps.created } }),
    ]);
    if (dashboard.status === "unauthenticated") {
      throw redirect({ to: "/login", search: { next: "/account/events" } });
    }
    if (dashboard.status !== "found") {
      throw new Error("Your events are unavailable");
    }
    return {
      events: dashboard.dashboardEvents,
      unavailable: dashboard.unavailable.dashboardEvents,
      past,
      created,
      publicOrigin: context.publicOrigin,
    };
  },
  staleTime: 0,
  headers: () => ({ "cache-control": "private, no-store", vary: "Cookie" }),
  head: ({ loaderData }) => ({
    ...yourPageHead(loaderData?.publicOrigin, "events"),
    links: [{ rel: "stylesheet", href: accountCSS }],
  }),
  pendingComponent: () => <RoutePending message="Loading your events…" />,
  errorComponent: YourEventsError,
  component: YourEventsPage,
});

// The events the viewer is going to, the tournaments they entered or asked to
// join, and the events they might go to and are interested in, each soonest
// first, up to the API's list limit of each; then the past
// events they went to and every event they created, latest first, a page at
// a time.
function YourEventsPage() {
  const { events, unavailable, past, created } = Route.useLoaderData();
  const search = Route.useSearch();
  const going = events.upcoming_rsvps.filter(
    (event) => event.viewer_rsvp === "yes",
  );
  const maybe = events.upcoming_rsvps.filter(
    (event) => event.viewer_rsvp === "maybe",
  );
  const browse = (
    <ButtonLink to="/events" variant="secondary">
      Browse events
    </ButtonLink>
  );

  return (
    <main className="account-page your-page">
      <PageHeading title="Your events" />
      {unavailable ? (
        <p role="alert">
          Your events are unavailable right now. Please try again in a moment.
        </p>
      ) : (
        <>
          <AccountEventSection
            empty={
              <>
                <p>No plans yet. Find a game night or tournament to go to.</p>
                {browse}
              </>
            }
            events={going}
            heading="Going"
            headingId="your-going-title"
            sectionId="going"
            variant="rsvp"
          />
          <AccountEventSection
            empty={<p>Tournaments you enter or ask to join show here.</p>}
            events={events.upcoming_entries}
            heading="Tournaments"
            headingId="your-tournaments-title"
            sectionId="tournaments"
            variant="entered"
          />
          <AccountEventSection
            empty={<p>No upcoming events where you answered “Maybe”.</p>}
            events={maybe}
            heading="Maybe"
            headingId="your-maybe-title"
            sectionId="maybe"
            variant="rsvp"
          />
          <AccountEventSection
            empty={
              <>
                <p>Events you mark “I'm interested” show here.</p>
                {browse}
              </>
            }
            events={events.interested_events}
            heading="Interested"
            headingId="your-interested-title"
            sectionId="interested"
            variant="interested"
          />
        </>
      )}
      {past.status === "found" ? (
        <AccountEventSection
          empty={
            <p>
              {search.past
                ? "No earlier events you went to."
                : "Events you went to show here after they end."}
            </p>
          }
          events={past.events}
          footer={
            <EventPageLinks
              cursor={search.past}
              label="Past event pages"
              page={past}
              searchKey="past"
            />
          }
          heading="Past events"
          headingId="your-past-title"
          sectionId="past"
          variant="past"
        />
      ) : (
        <p role="alert">
          Your past events are unavailable right now. Please try again in a
          moment.
        </p>
      )}
      {created.status === "found" ? (
        <AccountEventSection
          empty={
            <>
              <p>
                {search.created
                  ? "No earlier events you created."
                  : "Events you create show here, past and upcoming."}
              </p>
              <ButtonLink to="/events/new" variant="secondary">
                Create an event
              </ButtonLink>
            </>
          }
          events={created.events}
          footer={
            <EventPageLinks
              cursor={search.created}
              label="Created event pages"
              page={created}
              searchKey="created"
            />
          }
          heading="Created"
          headingId="your-created-title"
          sectionId="created"
          variant="created"
        />
      ) : (
        <p role="alert">
          The events you created are unavailable right now. Please try again in
          a moment.
        </p>
      )}
    </main>
  );
}

// Paging one list keeps the other list's place in the URL.
function EventPageLinks({
  cursor,
  label,
  page,
  searchKey,
}: {
  cursor: string | undefined;
  label: string;
  page: Extract<EventPageResult, { status: "found" }>;
  searchKey: "created" | "past";
}) {
  if (!cursor && !page.nextCursor) return null;
  return (
    <nav aria-label={label} className="pagination">
      {cursor ? (
        <Link
          hash={searchKey}
          search={(previous) => ({ ...previous, [searchKey]: undefined })}
          to="/account/events"
        >
          Latest
        </Link>
      ) : (
        <span />
      )}
      {page.nextCursor ? (
        <Link
          hash={searchKey}
          search={(previous) => ({
            ...previous,
            [searchKey]: page.nextCursor,
          })}
          to="/account/events"
        >
          Earlier
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

function YourEventsError() {
  return (
    <RouteErrorView
      title="Your events unavailable"
      heading="We could not load your events."
    />
  );
}
