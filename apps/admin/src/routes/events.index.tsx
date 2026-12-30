import { Link, createFileRoute } from "@tanstack/react-router";
import { adminTitle } from "../components/page-title";
import {
  CatalogFilters,
  CursorPagination,
} from "../features/catalog/catalog-components";
import { getEvents } from "../features/catalog/catalog.functions";
import { EventsTable } from "../features/catalog/content-components";
import { eventStateLabels } from "../features/catalog/content-contracts";
import {
  catalogListKinds,
  validateCatalogSearch,
} from "../features/catalog/contracts";

export const Route = createFileRoute("/events/")({
  validateSearch: validateCatalogSearch("events"),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getEvents({ data: deps }),
  staleTime: 0,
  head: () => ({ meta: [{ title: adminTitle("Events") }] }),
  component: EventsPage,
});

function EventsPage() {
  const page = Route.useLoaderData();
  const search = Route.useSearch();
  // The filter carries a user ID; their events name them.
  const ownerName = search.owner ? page.events[0]?.creator.name : undefined;

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <h1>Events</h1>
        </div>
      </header>

      {search.owner ? (
        <p className="notice">
          Showing events created by {ownerName ?? "the selected user"}.{" "}
          <Link to="/events">Show every event</Link>
        </p>
      ) : null}

      <CatalogFilters
        action="/events"
        label="Title or slug"
        search={search}
        stateLabels={eventStateLabels}
        states={catalogListKinds.events}
      >
        <label>
          When
          <select defaultValue={search.when ?? ""} name="when">
            <option value="">Any time</option>
            <option value="upcoming">Upcoming</option>
            <option value="past">Past</option>
          </select>
        </label>
        {search.owner ? (
          <input name="owner" type="hidden" value={search.owner} />
        ) : null}
      </CatalogFilters>

      {page.events.length ? (
        <EventsTable events={page.events} label="Events" />
      ) : (
        <section className="empty-panel">
          <h2>
            {search.q
              ? `No events match "${search.q}"`
              : "No events match these filters"}
          </h2>
        </section>
      )}

      <CursorPagination
        label="Event pages"
        path="/events"
        search={search}
        previousCursor={page.previous_cursor}
        nextCursor={page.next_cursor}
      />
    </div>
  );
}
