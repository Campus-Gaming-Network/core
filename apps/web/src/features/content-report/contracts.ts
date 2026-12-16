import * as z from "zod";
import {
  pageNoticeKey,
  type PageNotice,
} from "../../components/page-notice.js";

export const reportTargets = ["team", "club"] as const;
export type ReportTarget = (typeof reportTargets)[number];

const targetSection: Record<ReportTarget, string> = {
  team: "teams",
  club: "clubs",
};

const targetSchema = z.enum(reportTargets);
const slugSchema = z
  .string()
  .trim()
  .min(1, "Page is required.")
  .max(200, "Page must be 200 characters or fewer.");

export const reportContentInputSchema = z.object({
  target: targetSchema,
  slug: slugSchema,
  reason: z
    .string()
    .trim()
    .min(1, "Reason is required.")
    .max(2000, "Reason must be 2000 characters or fewer."),
  idempotency_key: z.uuid("Reload the page and try again."),
});

export type ReportContentInput = z.output<typeof reportContentInputSchema>;

export const reportSubmittedMessage = "Report submitted for review.";

export const reportContentNotices = {
  failed: {
    message: "We could not submit that report. Please try again.",
    severity: "danger",
  },
  already_open: {
    message:
      "You already reported this, and moderators have not finished reviewing it.",
    severity: "danger",
  },
  submitted: { message: reportSubmittedMessage, severity: "success" },
} as const satisfies Record<string, PageNotice>;

export type ReportContentNotice = keyof typeof reportContentNotices;

export type ReportContentResult =
  | { status: "success"; message: typeof reportSubmittedMessage }
  | {
      status: "error";
      notice: Exclude<ReportContentNotice, "submitted">;
      message: string;
      fieldErrors?: Record<string, string[] | undefined>;
    };

export type ValidatedReportContentInput =
  | { valid: true; value: ReportContentInput }
  | {
      valid: false;
      message: "Check the highlighted fields and try again.";
      fieldErrors: Record<string, string[] | undefined>;
      target?: ReportTarget;
      slug?: string;
    };

export function validateReportContentServerInput(
  input: ReportContentInput | FormData,
): ValidatedReportContentInput {
  const candidate = {
    target: inputValue(input, "target"),
    slug: inputValue(input, "slug"),
    reason: inputValue(input, "reason"),
    idempotency_key: inputValue(input, "idempotency_key"),
  };
  const parsed = reportContentInputSchema.safeParse(candidate);
  if (parsed.success) {
    return { valid: true, value: parsed.data };
  }

  const fieldErrors: Record<string, string[] | undefined> = {};
  for (const issue of parsed.error.issues) {
    const field = typeof issue.path[0] === "string" ? issue.path[0] : "_form";
    const messages = fieldErrors[field] ?? [];
    if (!messages.includes(issue.message)) messages.push(issue.message);
    fieldErrors[field] = messages;
  }

  const target = targetSchema.safeParse(candidate.target);
  const slug = slugSchema.safeParse(candidate.slug);
  return {
    valid: false,
    message: "Check the highlighted fields and try again.",
    fieldErrors,
    ...(target.success ? { target: target.data } : {}),
    ...(slug.success ? { slug: slug.data } : {}),
  };
}

export function reportContentPath(target: ReportTarget, slug: string): string {
  return `/${targetSection[target]}/${encodeURIComponent(slug)}`;
}

export function reportContentNativeDestination(
  target: ReportTarget | undefined,
  slug: string | undefined,
  notice: ReportContentNotice,
): string {
  return target && slug
    ? `${reportContentPath(target, slug)}?report=${notice}`
    : "/";
}

export function reportContentNoticeKey(
  search: Record<string, unknown>,
): ReportContentNotice | undefined {
  return pageNoticeKey(reportContentNotices, search.report);
}

function inputValue(
  input: ReportContentInput | FormData,
  name: keyof ReportContentInput,
): string {
  const value = input instanceof FormData ? input.get(name) : input[name];
  return typeof value === "string" ? value : "";
}
