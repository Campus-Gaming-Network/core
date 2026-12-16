import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  currentSessionRequest,
  isNativeFormPost,
  setPrivateNoStoreResponse,
} from "../../server/request-boundary.server.js";
import {
  reportContentNativeDestination,
  validateReportContentServerInput,
  type ReportContentInput,
  type ReportContentResult,
} from "./contracts.js";
import { reportContentOperation } from "./content-report-operations.server.js";

export const reportContent = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: ReportContentInput | FormData) =>
    validateReportContentServerInput(input),
  )
  .handler(async ({ data }): Promise<ReportContentResult> => {
    setPrivateNoStoreResponse();
    const nativeForm = isNativeFormPost();
    if (!data.valid) {
      if (nativeForm) {
        throw redirect({
          href: reportContentNativeDestination(
            data.target,
            data.slug,
            "failed",
          ),
          statusCode: 303,
        });
      }
      return {
        status: "error",
        notice: "failed",
        message: data.message,
        fieldErrors: data.fieldErrors,
      };
    }

    const request = currentSessionRequest();
    const result = await reportContentOperation(data.value, {
      api: request.api,
      cookieHeader: request.cookieHeader,
    });
    if (nativeForm) {
      throw redirect({
        href: reportContentNativeDestination(
          data.value.target,
          data.value.slug,
          result.status === "success" ? "submitted" : result.notice,
        ),
        statusCode: 303,
      });
    }
    return result;
  });
