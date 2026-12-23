import { shortName } from "../components/short-name";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ChevronRight, Globe, MapPinned, School } from "lucide-react";
import { ButtonLink } from "../components/button-link";
import { useViewer } from "../components/viewer";
import { pageNoticeKey } from "../components/page-notice";
import { PageNoticeView } from "../components/page-notice-view";
import { homeAccountNotices } from "../features/account-slice/presentation";
import { GameCoverImage } from "../components/game-cover-image";
import { SchoolMark } from "../components/school-mark";
import { EventCard } from "../features/event-slice/event-card";
import type { EventBrowseItemDTO } from "../features/event-slice/contracts";
import {
  loadDirectorySidebar,
  loadHomeActivity,
} from "../features/account-slice/account.functions";
import { AccountEventList } from "../features/account-slice/account-lists";
import { DirectorySidebar } from "../components/directory-sidebar";
import homeCSS from "../features/home-slice/home.css?url";
import { getHomeEvents } from "../features/event-slice/event.functions";
import { getHomeCatalog } from "../features/school-slice/catalog.functions";
import { getPopularGames } from "../features/popular-games/popular-games.functions";
import { PopularGamesPanel } from "../features/popular-games/popular-games-panel";
import { catalogClientStaleTime } from "../features/school-slice/contracts";
import {
  homeHead,
  schoolLocation,
} from "../features/school-slice/presentation";
import launchCSS from "../features/launch-slice/launch.css?url";
import { launchStatus } from "../features/launch-slice/contracts";
import { LaunchPage } from "../features/launch-slice/launch-page";
import { launchHead } from "../features/launch-slice/presentation";
import { Surface } from "../components/surface";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => {
    const account = pageNoticeKey(homeAccountNotices, search.account);
    const launch = launchStatus(search.launch);
    return {
      ...(account ? { account } : {}),
      ...(launch ? { launch } : {}),
    };
  },
  loader: async ({ context }) => {
    if (context.launch) {
      return { launch: true as const, publicOrigin: context.publicOrigin };
    }
    return {
      launch: false as const,
      publicOrigin: context.publicOrigin,
      ...(await loadHomeData()),
    };
  },
  staleTime: catalogClientStaleTime,
  head: ({ loaderData }) => {
    const { css, head } = loaderData?.launch
      ? { css: launchCSS, head: launchHead(loaderData.publicOrigin) }
      : { css: homeCSS, head: homeHead(loaderData?.publicOrigin) };
    return {
      ...head,
      links: [...head.links, { rel: "stylesheet", href: css }],
    };
  },
  component: IndexPage,
});

type HomeData = Awaited<ReturnType<typeof loadHomeData>>;

async function loadHomeData() {
  const [catalog, events, sidebar, activity, popularGames] = await Promise.all([
    getHomeCatalog(),
    getHomeEvents(),
    loadDirectorySidebar(),
    loadHomeActivity(),
    getPopularGames({ data: {} }),
  ]);
  return { catalog, events, sidebar, activity, popularGames };
}

function IndexPage() {
  const data = Route.useLoaderData();
  const { launch } = Route.useSearch();
  return data.launch ? (
    <LaunchPage initialStatus={launch} />
  ) : (
    <HomePage data={data} />
  );
}

function HomePage({
  data: { catalog, events, sidebar, activity, popularGames },
}: {
  data: HomeData;
}) {
  const viewer = useViewer();
  const search = Route.useSearch();
  const firstName = viewer ? shortName(viewer.name) : undefined;
  const homeSchool =
    sidebar.status === "found" ? sidebar.homeSchool : undefined;

  return (
    <main
      className={
        sidebar.status === "found"
          ? "home-page layout-with-sidebar"
          : "home-page"
      }
    >
      <div className="home-main">
        <PageNoticeView
          notice={
            search.account ? homeAccountNotices[search.account] : undefined
          }
        />
        <section className="home-welcome" aria-labelledby="page-title">
          <div className="home-welcome__copy">
            {viewer ? (
              <>
                <h1 id="page-title">Welcome, {firstName}</h1>
              </>
            ) : (
              <>
                <h1 id="page-title">Find gaming events at your school</h1>
                <div className="actions">
                  <ButtonLink variant="primary" to="/signup">
                    Create a free account
                  </ButtonLink>
                  <ButtonLink variant="secondary" to="/login">
                    Log in
                  </ButtonLink>
                </div>
              </>
            )}
          </div>
          {viewer ? null : (
            <div className="home-welcome__covers">
              <GameCoverImage
                className="home-welcome__cover"
                url="/api/games/rocket-league/cover"
              />
              <GameCoverImage
                className="home-welcome__cover"
                url="/api/games/minecraft/cover"
              />
              <GameCoverImage
                className="home-welcome__cover"
                url="/api/games/fortnite/cover"
              />
            </div>
          )}
        </section>
        <ul className="home-scopes" aria-label="Browse events">
          <li>
            {homeSchool ? (
              <Link
                className="home-scope home-scope--current"
                to="/events"
                search={{ scope: "my-school", school: homeSchool.slug }}
              >
                <School aria-hidden="true" size={20} strokeWidth={2} />
                <span>
                  <strong>{homeSchool.name}</strong>
                </span>
              </Link>
            ) : (
              <Link className="home-scope" to="/schools">
                <School aria-hidden="true" size={20} strokeWidth={2} />
                <span>
                  <strong>Find your school</strong>
                </span>
              </Link>
            )}
          </li>
          <li>
            <Link
              className="home-scope"
              to="/events"
              search={{ scope: "online", format: "online" }}
            >
              <Globe aria-hidden="true" size={20} strokeWidth={2} />
              <span>
                <strong>Play online</strong>
              </span>
            </Link>
          </li>
          <li>
            <Link className="home-scope" to="/events">
              <MapPinned aria-hidden="true" size={20} strokeWidth={2} />
              <span>
                <strong>Browse all events</strong>
              </span>
            </Link>
          </li>
        </ul>

        <div className="home-events-column">
          {activity.upcoming.length > 0 ? (
            <section
              className="home-events"
              aria-labelledby="your-upcoming-events"
            >
              <div className="home-events__header">
                <h2 id="your-upcoming-events">Your upcoming events</h2>
                <Link aria-label="View all your events" to="/account/events">
                  View all
                </Link>
              </div>
              <AccountEventList events={activity.upcoming} variant="rsvp" />
            </section>
          ) : null}
          {activity.followed.length > 0 ? (
            <section
              className="home-events"
              aria-labelledby="followed-school-events"
            >
              <div className="home-events__header">
                <h2 id="followed-school-events">From schools you follow</h2>
                <Link
                  aria-label="View all events at schools you follow"
                  hash="events"
                  to="/account/schools"
                >
                  View all
                </Link>
              </div>
              <AccountEventList events={activity.followed} variant="followed" />
            </section>
          ) : null}
          <HomeEventsSection
            events={events.thisWeek}
            empty="Nothing is happening this week."
            heading="Events this week"
            id="events-this-week"
            unavailable={events.unavailable}
          />
          <HomeEventsSection
            events={events.later}
            empty="No events are planned after this week yet."
            heading="More events"
            id="more-events"
            unavailable={events.unavailable}
          />
        </div>

        <div className="home-aside">
          <Surface variant="flush" aria-labelledby="schools-title">
            <div className="panel__header">
              <h2 id="schools-title">
                {catalog.schoolsPopular
                  ? "Popular schools"
                  : "Start with a school"}
              </h2>
              <Link aria-label="View all schools" to="/schools">
                View all
              </Link>
            </div>
            {catalog.schoolsUnavailable ? (
              <p className="panel__body muted">
                School results are unavailable right now. Please try again in a
                moment.
              </p>
            ) : catalog.schools.length > 0 ? (
              <ul className="home-schools">
                {catalog.schools.map((school) => (
                  <li key={school.id}>
                    <Link
                      className="home-school"
                      to="/schools/$slug"
                      params={{ slug: school.slug }}
                    >
                      <SchoolMark
                        logoURL={
                          school.logo_wordmark ? undefined : school.logo_url
                        }
                        name={school.name}
                        size={40}
                        slug={school.slug}
                      />
                      <span className="home-school__copy">
                        <strong>{school.name}</strong>
                        <small>{schoolLocation(school)}</small>
                      </span>
                      <ChevronRight aria-hidden="true" size={16} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="panel__body muted">No schools are listed yet.</p>
            )}
          </Surface>

          <PopularGamesPanel heading="Popular games" result={popularGames} />

          <Surface variant="panel" aria-labelledby="host-title">
            <h2 id="host-title">Host something</h2>
            <div className="actions">
              <ButtonLink variant="primary" to="/events/new">
                Create event
              </ButtonLink>
              <ButtonLink variant="secondary" to="/teams/new">
                Create team
              </ButtonLink>
            </div>
          </Surface>
        </div>
      </div>
      <DirectorySidebar sidebar={sidebar} />
    </main>
  );
}

function HomeEventsSection({
  empty,
  events,
  heading,
  id,
  unavailable,
}: {
  empty: string;
  events: EventBrowseItemDTO[];
  heading: string;
  id: string;
  unavailable: boolean;
}) {
  return (
    <section className="home-events" aria-labelledby={id}>
      <div className="home-events__header">
        <h2 id={id}>{heading}</h2>
        <Link aria-label="View all events" to="/events">
          View all
        </Link>
      </div>
      {unavailable ? (
        <p className="panel muted">
          Events are unavailable right now. Please try again in a moment.
        </p>
      ) : events.length > 0 ? (
        <div className="list list--panel directory-list">
          {events.map((event) => (
            <EventCard event={event} key={event.id} />
          ))}
        </div>
      ) : (
        <p className="panel muted">
          {empty} <Link to="/events/new">Create an event.</Link>
        </p>
      )}
    </section>
  );
}
