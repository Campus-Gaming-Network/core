import * as z from "zod";

export const systemCheckLabels = {
  object_storage: "School logo storage",
  igdb: "IGDB game data",
} as const;

export const systemStatusLabels = {
  ok: "Answering",
  unreachable: "Not answering",
  not_configured: "Not configured",
} as const;

export const gameImportStatusLabels = {
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
} as const;

export const gameImportFailureLabels = {
  igdb_unavailable: "IGDB did not answer",
  rate_limited: "IGDB limited our requests",
  timed_out: "Took longer than an hour",
  shutdown: "The API was restarted",
  abandoned: "Stopped without finishing",
  panicked: "Crashed on a bug",
  internal: "Internal error",
} as const;

const countSchema = z.number().int().nonnegative();

export const systemSchema = z.object({
  checks: z.array(
    z.object({
      name: z.enum(
        Object.keys(systemCheckLabels) as (keyof typeof systemCheckLabels)[],
      ),
      status: z.enum(
        Object.keys(systemStatusLabels) as (keyof typeof systemStatusLabels)[],
      ),
    }),
  ),
  email_outbox: z.object({
    pending: countSchema,
    retrying: countSchema,
    failed: countSchema,
    oldest_pending_at: z.iso.datetime({ offset: true }).nullable(),
  }),
  game_imports: z.array(
    z.object({
      started_at: z.iso.datetime({ offset: true }),
      finished_at: z.iso.datetime({ offset: true }).nullable(),
      status: z.enum(
        Object.keys(
          gameImportStatusLabels,
        ) as (keyof typeof gameImportStatusLabels)[],
      ),
      added: countSchema,
      skipped: countSchema,
      failure_reason: z
        .enum(
          Object.keys(
            gameImportFailureLabels,
          ) as (keyof typeof gameImportFailureLabels)[],
        )
        .nullable(),
    }),
  ),
});

export type SystemStatus = z.output<typeof systemSchema>;
export type GameImport = SystemStatus["game_imports"][number];
