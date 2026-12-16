import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { Breadcrumbs, BreadcrumbLink } from "../components/breadcrumbs";
import { FormSectionNav } from "../components/form-section-nav";
import { ButtonLink } from "../components/button-link";
import { RouteErrorView, RoutePending } from "../components/route-boundaries";
import { type EditEventPageResult } from "../features/event-slice/contracts";
import { validateNewEventSearch } from "../features/event-slice/event-search";
import {
  EventForm,
  eventFormSections,
} from "../features/event-slice/event-form";
import { getEditEventPage } from "../features/event-slice/event.functions";
import { NoScriptSchoolSearch } from "../features/event-slice/event-school-picker";
import {
  validateOrganizerSearch,
  type OrganizerInvitesResult,
} from "../features/event-organizers/contracts";
import { getOrganizerInvites } from "../features/event-organizers/organizer.functions";
import { OrganizersPanel } from "../features/event-organizers/organizers-panel";
import eventCSS from "../features/event-slice/events.css?url";
import { PageIntro } from "../components/page-heading";
import { Surface } from "../components/surface";
import { ownedSearch } from "../search-params";
import { respondForbidden } from "../server/response-status.server";

type EditEventRouteData =
  | (Extract<EditEventPageResult, { status: "ready" }> & {
      /** The creator's pending invitations; absent for a co-organizer. */
      invites?: OrganizerInvitesResult;
    })
  | Extract<EditEventPageResult, { status: "denied" }>;

// Only the first render is a response with a status; a navigation in the
// browser has none to set.
const forbidResponse = createIsomorphicFn()
  .server(respondForbidden)
  .client(() => undefined);

const validateSearch = ownedSearch(
  (search) => ({
    ...validateNewEventSearch(search),
    ...validateOrganizerSearch(search),
  }),
  { school_q: true, event: true, organizers: true },
);

export const Route = createFileRoute("/events/$slug_/edit")({
  validateSearch,
  loaderDeps: ({ search }) => ({ schoolQuery: search.school_q ?? "" }),
  loader: async ({ deps, params }): Promise<EditEventRouteData> => {
    const result = await getEditEventPage({
      data: { slug: params.slug, schoolQuery: deps.schoolQuery },
    });
    if (result.status === "unauthenticated") {
      throw redirect({
        href: `/login?next=/events/${encodeURIComponent(params.slug)}/edit`,
        statusCode: 307,
      });
    }
    if (result.status === "not_found") throw notFound();
    if (result.status === "error") {
      throw new Error("Event editing is unavailable");
    }
    if (
      result.status === "denied" &&
      (result.reason === "forbidden" || result.reason === "locked")
    ) {
      forbidResponse();
    }
    if (result.status === "ready" && result.event.viewer_is_creator) {
      const invites = await getOrganizerInvites({
        data: { slug: params.slug },
      });
      return { ...result, invites };
    }
    return result;
  },
  headers: () => ({ "cache-control": "private, no-store", vary: "Cookie" }),
  head: () => ({
    meta: [
      { title: "Edit event | Campus Gaming Network" },
      { name: "description", content: "Edit your campus gaming event." },
      { name: "robots", content: "noindex,nofollow" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Campus Gaming Network" },
      {
        property: "og:title",
        content: "Edit event | Campus Gaming Network",
      },
      {
        property: "og:description",
        content: "Edit your campus gaming event.",
      },
      { name: "twitter:card", content: "summary" },
      {
        name: "twitter:title",
        content: "Edit event | Campus Gaming Network",
      },
      {
        name: "twitter:description",
        content: "Edit your campus gaming event.",
      },
    ],
    links: [{ rel: "stylesheet", href: eventCSS }],
  }),
  pendingComponent: EditEventPending,
  errorComponent: EditEventError,
  component: EditEventPage,
});

const editDenials = {
  locked: {
    heading: "This private event is locked.",
    detail:
      "Only an event organizer can load private event details for editing.",
  },
  forbidden: {
    heading: "You do not have permission to edit this event.",
    detail: "Only an event organizer can change it.",
  },
  cancelled: {
    heading: "This event was cancelled.",
    detail: "A cancelled event can no longer be changed.",
  },
  ended: {
    heading: "This event has ended.",
    detail: "An event that has ended can no longer be changed or cancelled.",
  },
} as const;

function EditEventPage() {
  const data = Route.useLoaderData();
  const { slug } = Route.useParams();
  const search = Route.useSearch();

  if (data.status === "denied") {
    return (
      <main className="prose">
        <Surface variant="empty">
          <h1>{editDenials[data.reason].heading}</h1>
          <p>{editDenials[data.reason].detail}</p>
          <div className="actions">
            <ButtonLink
              variant="secondary"
              to="/events/$slug"
              params={{ slug }}
            >
              Back to event
            </ButtonLink>
          </div>
        </Surface>
      </main>
    );
  }

  const schoolQuery = search.school_q ?? "";
  return (
    <main className="form-page">
      <Breadcrumbs current="Edit">
        <BreadcrumbLink to="/events">Events</BreadcrumbLink>
        <BreadcrumbLink to="/events/$slug" params={{ slug }}>
          {data.event.title}
        </BreadcrumbLink>
      </Breadcrumbs>
      <div className="form-page__layout">
        <FormSectionNav heading="Edit event" sections={eventFormSections} />
        <div className="form-page__body">
          <PageIntro title="Edit event" />
          {search.event === "failed" ? (
            <p role="alert">
              We could not update that event. Please try again.
            </p>
          ) : null}
          <NoScriptSchoolSearch
            action={`/events/${encodeURIComponent(slug)}/edit`}
            query={schoolQuery}
          />
          <EventForm
            event={data.event}
            games={data.games}
            hostClubs={data.hostClubs}
            hostTeams={data.hostTeams}
            initialSchoolQuery={schoolQuery}
            initialSchoolSearchFailed={data.schoolSearchFailed}
            mode="edit"
            schools={data.schools}
          />
          <OrganizersPanel
            invites={data.invites}
            notice={search.organizers}
            organizers={data.event.organizers ?? []}
            slug={slug}
            viewerID={data.viewerID}
            viewerIsCreator={data.event.viewer_is_creator === true}
          />
        </div>
      </div>
    </main>
  );
}

function EditEventPending() {
  return <RoutePending message="Loading event form…" />;
}

function EditEventError() {
  return (
    <RouteErrorView
      title="Event editing unavailable"
      heading="We could not load this event for editing."
      showNavigation={false}
    />
  );
}
