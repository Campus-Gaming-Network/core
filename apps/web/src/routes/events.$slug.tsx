import { createFileRoute, notFound } from "@tanstack/react-router";
import { newIdempotencyKey } from "../components/idempotency-key";
import { pageNoticeKey } from "../components/page-notice";
import {
  RecordNotFound,
  RouteErrorView,
  RoutePending,
} from "../components/route-boundaries";
import { getEventDetail } from "../features/event-slice/event.functions";
import { getEventViewerSession } from "../features/event-slice/auth.functions";
import type {
  EventDetailDTO,
  LockedEventDTO,
} from "../features/event-slice/contracts";
import {
  eventDetailNotices,
  type EventDetailNotice,
} from "../features/event-slice/presentation";
import { eventDetailHead } from "../features/event-slice/event-head";
import eventCSS from "../features/event-slice/events.css?url";
import {
  peoplePreviewSize,
  type PeopleListResult,
} from "../features/people-slice/contracts";
import { getEventAttendees } from "../features/people-slice/people.functions";
import { getEventActivity } from "../features/event-activity/activity.functions";
import {
  eventUpdatesPreviewSize,
  type EventActivityEntry,
} from "../features/event-activity/contracts";
import {
  tournamentNoticeKey,
  type RegistrationTeamDTO,
  type TournamentEntriesResult,
  type TournamentListResult,
  type TournamentNotice,
} from "../features/tournament-registration/contracts";
import {
  getRegistrationTeams,
  getTournamentEntries,
} from "../features/tournament-registration/tournament.functions";
import { getTournamentMatches } from "../features/tournament-bracket/bracket.functions";
import { bracketMayExist } from "../features/tournament-bracket/presentation";
import { viewerBracketMatch } from "../features/tournament-bracket/tournament-page";
import type { ViewerMatch } from "../features/tournament-bracket/viewer-match";
import {
  LockedEventView,
  VisibleEventView,
} from "../features/event-slice/event-detail-view";

type EventRouteData = {
  event: EventDetailDTO;
  authenticated: boolean;
  /** The first people going, read only for a signed-in viewer of a visible event. */
  attendees?: PeopleListResult;
  entries?: TournamentEntriesResult;
  /** Whether the tournament has a generated bracket, which adds its tab. */
  hasBracket?: boolean;
  /** Whether any match has a time, which adds the Schedule tab. */
  hasSchedule?: boolean;
  /** The signed-in entrant's next match or result, once there is a bracket. */
  viewerMatch?: ViewerMatch;
  registrationTeams?: TournamentListResult<RegistrationTeamDTO>;
  /** The latest log entries the viewer may see; empty when there are none or they could not be read. */
  updates: EventActivityEntry[];
  publicOrigin: string;
  idempotencyKey: string;
};

type EventSearch = {
  event?: EventDetailNotice;
  tournament?: TournamentNotice;
};

export const Route = createFileRoute("/events/$slug")({
  validateSearch: validateEventSearch,
  loader: async ({ context, params }): Promise<EventRouteData> => {
    // Cookie forwarding, upstream validation, and private-event access checks
    // stay behind these server functions. The loader only consumes their safe
    // serializable DTOs. The reads run together: the stricter private cache
    // policy sticks however they finish (setViewerResponseCache).
    const [session, detail] = await Promise.all([
      getEventViewerSession(),
      getEventDetail({ data: { slug: params.slug } }),
    ]);

    if (detail.status === "not_found") {
      throw notFound();
    }

    if (detail.status !== "found") {
      throw new Error("Event detail is unavailable");
    }

    if (session.status === "unavailable") {
      throw new Error("Event viewer session is unavailable");
    }

    // Who is going is for signed-in viewers only, and a locked or cancelled
    // event shows nothing. A list that cannot be read is reported in the
    // result and never fails the page.
    const visible = isLockedEvent(detail.event) ? undefined : detail.event;
    const tournament = visible?.tournament;
    const slug = params.slug;
    const [entries, bracket, registrationTeams, attendees, activity] =
      await Promise.all([
        // A tournament's entrants take the place of who's going, and an open
        // team tournament needs the viewer's teams for its registration forms.
        tournament ? getTournamentEntries({ data: { slug } }) : undefined,
        // A bracket exists only once the tournament has started.
        tournament && bracketMayExist(tournament)
          ? getTournamentMatches({ data: { slug } })
          : undefined,
        session.authenticated &&
        tournament?.entry_type === "team" &&
        tournament.status === "registration_open" &&
        !tournament.viewer_entry
          ? getRegistrationTeams({ data: { slug } })
          : undefined,
        session.authenticated && visible && !tournament && !visible.cancelled_at
          ? getEventAttendees({
              data: { slug, response: "yes", limit: peoplePreviewSize },
            })
          : undefined,
        // A log that cannot be read leaves the Updates section out.
        visible
          ? getEventActivity({
              data: { slug, limit: eventUpdatesPreviewSize },
            })
          : undefined,
      ]);
    const viewerMatch = tournament
      ? viewerBracketMatch(tournament, bracket)
      : undefined;

    return {
      event: detail.event,
      authenticated: session.authenticated,
      ...(attendees ? { attendees } : {}),
      ...(entries ? { entries } : {}),
      hasBracket: bracket?.status === "ready" && bracket.matches.length > 0,
      hasSchedule:
        bracket?.status === "ready" &&
        bracket.matches.some((match) => match.scheduled_at !== undefined),
      ...(viewerMatch ? { viewerMatch } : {}),
      ...(registrationTeams ? { registrationTeams } : {}),
      updates: activity?.status === "found" ? activity.page.entries : [],
      publicOrigin: context.publicOrigin,
      idempotencyKey: newIdempotencyKey(),
    };
  },
  headers: () => ({
    "cache-control": "private, no-store",
    vary: "Cookie",
  }),
  // Without loader data the page is a not-found or error view, which sets its
  // own title and robots; adding the private-event head would duplicate them.
  head: ({ loaderData }) =>
    loaderData
      ? eventDetailHead(loaderData, [{ rel: "stylesheet", href: eventCSS }])
      : { links: [{ rel: "stylesheet", href: eventCSS }] },
  pendingComponent: EventPending,
  errorComponent: EventError,
  notFoundComponent: () => <RecordNotFound kind="event" />,
  component: EventPage,
});

function validateEventSearch(search: Record<string, unknown>): EventSearch {
  const event = pageNoticeKey(eventDetailNotices, search.event);
  const tournament = tournamentNoticeKey(search.tournament);
  return {
    ...(event ? { event } : {}),
    ...(tournament ? { tournament } : {}),
  };
}

function EventPage() {
  const {
    attendees,
    entries,
    event,
    authenticated,
    hasBracket,
    hasSchedule,
    idempotencyKey,
    publicOrigin,
    registrationTeams,
    updates,
    viewerMatch,
  } = Route.useLoaderData();
  const search = Route.useSearch();

  if (isLockedEvent(event)) {
    return (
      <LockedEventView
        slug={event.slug}
        authenticated={authenticated}
        notice={search.event}
      />
    );
  }

  return (
    <VisibleEventView
      attendees={attendees}
      entries={entries}
      updates={updates}
      event={event}
      authenticated={authenticated}
      hasBracket={Boolean(hasBracket)}
      hasSchedule={Boolean(hasSchedule)}
      idempotencyKey={idempotencyKey}
      notice={search.event}
      publicOrigin={publicOrigin}
      registrationTeams={registrationTeams}
      tournamentNotice={search.tournament}
      viewerMatch={viewerMatch}
    />
  );
}

function EventPending() {
  return <RoutePending message="Loading event…" />;
}

function EventError() {
  return (
    <RouteErrorView
      title="Event unavailable"
      heading="We could not load this event."
      description="This is usually temporary. Try again in a moment."
    />
  );
}

function isLockedEvent(event: EventDetailDTO): event is LockedEventDTO {
  return "locked" in event && event.locked === true;
}
