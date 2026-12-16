import * as z from "zod";
import {
  ApiError,
  safeApiErrorMessage,
  type ApiClient,
} from "../../server/api.server.js";
import { apiErrorReporter } from "../../server/api-error-reporter.server.js";
import {
  reportContentPath,
  reportSubmittedMessage,
  type ReportContentInput,
  type ReportContentResult,
} from "./contracts.js";

const idResponseSchema = z.object({ id: z.string().trim().min(1) });

export async function reportContentOperation(
  { target, slug, reason, idempotency_key }: ReportContentInput,
  {
    api,
    cookieHeader,
    reportError = apiErrorReporter("Content report"),
  }: {
    api: ApiClient;
    cookieHeader: string;
    reportError?: (error: unknown) => void;
  },
): Promise<ReportContentResult> {
  try {
    await api({
      path: `${reportContentPath(target, slug)}/report`,
      method: "POST",
      cookieHeader,
      headers: { "idempotency-key": idempotency_key },
      body: { reason },
      responseSchema: idResponseSchema,
    });
    return { status: "success", message: reportSubmittedMessage };
  } catch (error) {
    reportError(error);
    return {
      status: "error",
      notice:
        error instanceof ApiError && error.code === "report_already_open"
          ? "already_open"
          : "failed",
      message: safeApiErrorMessage(error),
    };
  }
}
