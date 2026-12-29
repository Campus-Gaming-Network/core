import { adminTitle } from "../components/page-title";
import { formatCount } from "../components/format-count";
import { Link, createFileRoute } from "@tanstack/react-router";
import { DataTable, dataColumn } from "../components/data-table";
import { stickiness, type Metrics } from "../features/metrics/contracts";
import { getMetrics } from "../features/metrics/metrics.functions";

export const Route = createFileRoute("/metrics")({
  loader: () => getMetrics(),
  staleTime: 0,
  head: () => ({ meta: [{ title: adminTitle("Metrics") }] }),
  component: MetricsPage,
});

type Day = Metrics["days"][number];
type School = Metrics["schools"][number];

const createdRecords = [
  { key: "signups", label: "New accounts" },
  { key: "club_joins", label: "Club joins" },
  { key: "rsvps", label: "RSVPs" },
  { key: "events_created", label: "Events created" },
  { key: "teams_created", label: "Teams created" },
] as const;

const dayColumns = [
  dataColumn<Day>({
    id: "day",
    header: "Day (UTC)",
    sortValue: (row) => row.day,
  }),
  dataColumn<Day>({
    id: "active",
    header: "Active accounts",
    sortValue: (row) => row.active,
    cell: (row) => formatCount(row.active),
  }),
  ...createdRecords.map(({ key, label }) =>
    dataColumn<Day>({
      id: key,
      header: label,
      sortValue: (row) => row[key],
      cell: (row) => formatCount(row[key]),
    }),
  ),
];

const schoolColumns = [
  dataColumn<School>({
    id: "name",
    header: "Home school",
    sortValue: (row) => row.name,
    cell: (row) => (
      <Link
        className="data-table__primary"
        params={{ schoolId: row.id }}
        to="/schools/$schoolId"
      >
        {row.name}
      </Link>
    ),
  }),
  dataColumn<School>({
    id: "active",
    header: "Active accounts, last 30 days",
    sortValue: (row) => row.active,
    cell: (row) => formatCount(row.active),
  }),
];

function MetricsPage() {
  const metrics = Route.useLoaderData();

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <h1>Metrics</h1>
        </div>
      </header>

      <section aria-labelledby="active-heading">
        <div className="section-heading">
          <h2 id="active-heading">{`Active accounts through ${metrics.as_of} UTC`}</h2>
        </div>
        <div className="summary-grid">
          <div className="summary-card">
            <span>Today</span>
            <strong>{formatCount(metrics.active.day)}</strong>
          </div>
          <div className="summary-card">
            <span>Last 7 days</span>
            <strong>{formatCount(metrics.active.week)}</strong>
          </div>
          <div className="summary-card">
            <span>Last 30 days</span>
            <strong>{formatCount(metrics.active.month)}</strong>
          </div>
          <div className="summary-card">
            <span>Today ÷ last 30 days</span>
            <strong>{stickiness(metrics.active)}</strong>
          </div>
        </div>
      </section>

      <section aria-labelledby="created-heading">
        <div className="section-heading">
          <h2 id="created-heading">Last 30 days</h2>
        </div>
        <div className="summary-grid">
          {createdRecords.map(({ key, label }) => (
            <div className="summary-card" key={key}>
              <span>{label}</span>
              <strong>
                {formatCount(
                  metrics.days.reduce((total, day) => total + day[key], 0),
                )}
              </strong>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="days-heading">
        <div className="section-heading">
          <h2 id="days-heading">By day</h2>
        </div>
        <DataTable
          columns={dayColumns}
          data={metrics.days}
          getRowId={(row) => row.day}
          label="Active accounts and new records by day"
        />
      </section>

      <section aria-labelledby="schools-heading">
        <div className="section-heading">
          <h2 id="schools-heading">By home school</h2>
        </div>
        {metrics.schools.length ? (
          <DataTable
            columns={schoolColumns}
            data={metrics.schools}
            getRowId={(row) => row.id}
            label="Active accounts by home school"
            rowHeader="name"
          />
        ) : (
          <p className="empty-copy">
            No account was active in the last 30 days.
          </p>
        )}
      </section>
    </div>
  );
}
