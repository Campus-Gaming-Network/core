import { adminTitle } from "../components/page-title";
import { DataTable, dataColumn } from "../components/data-table";
import { formatCount } from "../components/format-count";
import { Timestamp } from "../components/timestamp";
import { createFileRoute } from "@tanstack/react-router";
import { DetailFact } from "../features/moderation/moderation-components";
import {
  gameImportFailureLabels,
  gameImportStatusLabels,
  systemCheckLabels,
  systemStatusLabels,
  type GameImport,
  type SystemStatus,
} from "../features/system/contracts";
import { getSystem } from "../features/system/system.functions";

export const Route = createFileRoute("/system")({
  loader: () => getSystem(),
  staleTime: 0,
  head: () => ({ meta: [{ title: adminTitle("System") }] }),
  component: SystemPage,
});

const statusClasses: Record<SystemStatus["checks"][number]["status"], string> =
  {
    ok: "queue-status record-state--active",
    unreachable: "queue-status record-state--deleted",
    not_configured: "queue-status",
  };

const importStatusClasses: Record<GameImport["status"], string> = {
  running: "queue-status record-state--pending",
  succeeded: "queue-status record-state--active",
  failed: "queue-status record-state--deleted",
};

const importColumns = [
  dataColumn<GameImport>({
    id: "started",
    header: "Started",
    sortValue: (row) => Date.parse(row.started_at),
    cell: (row) => <Timestamp value={row.started_at} />,
  }),
  dataColumn<GameImport>({
    id: "result",
    header: "Result",
    sortValue: (row) => gameImportStatusLabels[row.status],
    cell: (row) => (
      <span className={importStatusClasses[row.status]}>
        {gameImportStatusLabels[row.status]}
      </span>
    ),
  }),
  dataColumn<GameImport>({
    id: "reason",
    header: "Reason",
    sortValue: (row) =>
      row.failure_reason ? gameImportFailureLabels[row.failure_reason] : "—",
  }),
  dataColumn<GameImport>({
    id: "added",
    header: "Games added",
    sortValue: (row) => row.added,
  }),
  dataColumn<GameImport>({
    id: "skipped",
    header: "Left out",
    sortValue: (row) => row.skipped,
  }),
];

function SystemPage() {
  const system = Route.useLoaderData();
  const outbox = system.email_outbox;

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <h1>System</h1>
        </div>
      </header>

      <section className="detail-panel" aria-labelledby="dependencies-heading">
        <div className="panel-heading">
          <h2 id="dependencies-heading">Dependencies</h2>
        </div>
        <dl className="detail-facts">
          {system.checks.map((check) => (
            <DetailFact key={check.name} label={systemCheckLabels[check.name]}>
              <span className={statusClasses[check.status]}>
                {systemStatusLabels[check.status]}
              </span>
            </DetailFact>
          ))}
        </dl>
      </section>

      <section aria-labelledby="outbox-heading">
        <div className="section-heading">
          <h2 id="outbox-heading">Email outbox</h2>
        </div>
        <div className="summary-grid">
          <div className="summary-card">
            <span>Waiting to send</span>
            <strong>{formatCount(outbox.pending)}</strong>
          </div>
          <div className="summary-card">
            <span>Being retried</span>
            <strong>{formatCount(outbox.retrying)}</strong>
          </div>
          <div className="summary-card">
            <span>Failed in the last 7 days</span>
            <strong>{formatCount(outbox.failed)}</strong>
          </div>
        </div>
        <p className="empty-copy">
          {outbox.oldest_pending_at ? (
            <>
              Oldest waiting message queued{" "}
              <Timestamp value={outbox.oldest_pending_at} />.
            </>
          ) : (
            "No email is waiting."
          )}
        </p>
      </section>

      <section aria-labelledby="imports-heading">
        <div className="section-heading">
          <h2 id="imports-heading">Game imports</h2>
        </div>
        {system.game_imports.length ? (
          <DataTable
            columns={importColumns}
            data={system.game_imports}
            getRowId={(run) => run.started_at}
            label="Game imports"
            rowHeader="started"
          />
        ) : (
          <p className="empty-copy">No import has run.</p>
        )}
      </section>
    </div>
  );
}
