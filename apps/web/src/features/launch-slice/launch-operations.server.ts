import * as z from "zod";
import type { GoalSender } from "../../server/analytics.server.js";
import type { Fetcher } from "../../server/api.server.js";
import type { LaunchSettings } from "../../server/environment.server.js";
import { reportServerError } from "../../server/error-monitor.server.js";
import {
  launchMessages,
  type LaunchSignup,
  type LaunchSignupResult,
} from "./contracts.js";

const resendOrigin = "https://api.resend.com";

const resendErrorSchema = z.object({ name: z.string().max(100) });

type Dependencies = {
  settings: LaunchSettings | undefined;
  fetcher?: Fetcher;
  reportError?: (error: unknown) => void;
  sendGoal?: GoalSender;
};

/**
 * Adds an address to the launch list in Resend. The answer never says whether
 * the address was already on it.
 */
export async function joinLaunchListOperation(
  { email, trapped }: LaunchSignup,
  {
    settings,
    fetcher = fetch,
    reportError = reportServerError,
    sendGoal = () => {},
  }: Dependencies,
): Promise<LaunchSignupResult> {
  if (trapped) return { status: "joined" };

  try {
    if (!settings) throw new Error("The launch list is not configured");
    const { resendAPIKey, segmentID } = settings;
    const post = (path: string, body?: unknown) =>
      fetcher(`${resendOrigin}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${resendAPIKey}`,
          "content-type": "application/json",
          // Resend refuses a request without one.
          "user-agent": "campus-gaming-network-web",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });

    const created = await post("/contacts", {
      email,
      segments: [{ id: segmentID }],
    });
    if (!created.ok) {
      // Resend does not document what it answers for an address it already
      // holds, so after a refusal that could mean that, add the existing
      // contact to the segment. This fails when there is no such contact.
      const mayExist = [400, 409, 422].includes(created.status);
      const added =
        mayExist &&
        (await post(
          `/contacts/${encodeURIComponent(email)}/segments/${encodeURIComponent(segmentID)}`,
        ));
      if (!added || !added.ok) throw await resendError(created);
    }
  } catch (error) {
    reportError(error);
    return { status: "failed", message: launchMessages.failed };
  }

  sendGoal({ name: "Launch signup" });
  return { status: "joined" };
}

// Names only the status and Resend's error code: its message can repeat the
// address.
async function resendError(response: Response): Promise<Error> {
  const parsed = resendErrorSchema.safeParse(
    await response.json().catch(() => undefined),
  );
  return new Error(
    `Resend refused a launch signup: ${response.status} ${parsed.data?.name ?? "unknown"}`,
  );
}
