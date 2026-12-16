import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Flag } from "lucide-react";
import { type FormEvent, useState } from "react";
import { FormField } from "../../components/form-field";
import { formString } from "../../components/form-string";
import { useIdempotencyKey } from "../../components/idempotency-key";
import { reportContent } from "./content-report.functions";
import {
  reportContentNotices,
  reportContentPath,
  type ReportContentResult,
  type ReportTarget,
} from "./contracts";

/**
 * Reporting is a quiet line at the end of a team or club page. A visitor is
 * sent to log in first; anyone signed in opens the form on demand.
 */
export function ReportSection({
  target,
  slug,
  signedIn,
  idempotencyKey,
}: {
  target: ReportTarget;
  slug: string;
  signedIn: boolean;
  idempotencyKey: string;
}) {
  if (!signedIn) {
    return (
      <p className="safety-prompt">
        <Link
          className="safety-link"
          to="/login"
          search={{ next: reportContentPath(target, slug) }}
        >
          <Flag aria-hidden="true" size={14} strokeWidth={1.75} />
          Log in to report this {target}
        </Link>
      </p>
    );
  }

  return (
    <details className="safety-details">
      <summary>
        <Flag aria-hidden="true" size={14} strokeWidth={1.75} />
        Report this {target}
      </summary>
      <ReportForm idempotencyKey={idempotencyKey} slug={slug} target={target} />
    </details>
  );
}

function ReportForm({
  target,
  slug,
  idempotencyKey,
}: {
  target: ReportTarget;
  slug: string;
  idempotencyKey: string;
}) {
  const runReportContent = useServerFn(reportContent);
  const idempotency = useIdempotencyKey(idempotencyKey);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ReportContentResult>();

  if (result?.status === "success") {
    return (
      <p aria-live="polite" role="status">
        {result.message}
      </p>
    );
  }

  async function submit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const formData = new FormData(formEvent.currentTarget);
    setPending(true);
    setResult(undefined);
    try {
      setResult(
        await runReportContent({
          data: {
            target,
            slug,
            reason: formString(formData, "reason"),
            idempotency_key: idempotency.key,
          },
        }),
      );
    } catch {
      setResult({
        status: "error",
        notice: "failed",
        message: reportContentNotices.failed.message,
      });
    } finally {
      setPending(false);
    }
  }

  const reasonErrors =
    result?.status === "error" ? result.fieldErrors?.reason : undefined;
  return (
    <form
      action={reportContent.url}
      className="form-stack report-form"
      method="post"
      onSubmit={submit}
    >
      <input name="target" type="hidden" value={target} />
      <input name="slug" type="hidden" value={slug} />
      <input name="idempotency_key" type="hidden" value={idempotency.key} />
      {result ? (
        <p aria-live="polite" role="alert">
          {result.message}
        </p>
      ) : null}
      <FormField
        errorId={`${target}-report-reason-error`}
        errors={reasonErrors}
        label="Reason"
      >
        <textarea maxLength={2000} name="reason" required rows={4} />
      </FormField>
      <button disabled={pending} type="submit">
        {pending ? "Submitting…" : "Submit report"}
      </button>
    </form>
  );
}
