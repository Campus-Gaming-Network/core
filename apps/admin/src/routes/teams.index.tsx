import { Link, createFileRoute } from "@tanstack/react-router";
import { adminTitle } from "../components/page-title";
import {
  CatalogFilters,
  CursorPagination,
} from "../features/catalog/catalog-components";
import { getTeams } from "../features/catalog/catalog.functions";
import { TeamsTable } from "../features/catalog/content-components";
import { teamStateLabels } from "../features/catalog/content-contracts";
import {
  catalogListKinds,
  validateCatalogSearch,
} from "../features/catalog/contracts";

export const Route = createFileRoute("/teams/")({
  validateSearch: validateCatalogSearch("teams"),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getTeams({ data: deps }),
  staleTime: 0,
  head: () => ({ meta: [{ title: adminTitle("Teams") }] }),
  component: TeamsPage,
});

function TeamsPage() {
  const page = Route.useLoaderData();
  const search = Route.useSearch();
  // The filter carries a user ID; their teams name them.
  const ownerName = search.owner ? page.teams[0]?.owner.name : undefined;

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <h1>Teams</h1>
        </div>
      </header>

      {search.owner ? (
        <p className="notice">
          Showing teams owned by {ownerName ?? "the selected user"}.{" "}
          <Link to="/teams">Show every team</Link>
        </p>
      ) : null}

      <CatalogFilters
        action="/teams"
        label="Name or slug"
        search={search}
        stateLabels={teamStateLabels}
        states={catalogListKinds.teams}
      >
        {search.owner ? (
          <input name="owner" type="hidden" value={search.owner} />
        ) : null}
      </CatalogFilters>

      {page.teams.length ? (
        <TeamsTable label="Teams" teams={page.teams} />
      ) : (
        <section className="empty-panel">
          <h2>
            {search.q
              ? `No teams match "${search.q}"`
              : "No teams match these filters"}
          </h2>
        </section>
      )}

      <CursorPagination
        label="Team pages"
        path="/teams"
        search={search}
        previousCursor={page.previous_cursor}
        nextCursor={page.next_cursor}
      />
    </div>
  );
}
