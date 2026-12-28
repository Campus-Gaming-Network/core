import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import {
  FormErrorSummary,
  useEnhancedMutation,
} from "../../components/enhanced-mutation";
import { FormSection } from "../../components/form-section";
import {
  NoScriptSchoolSearch,
  SchoolSearchSelect,
  type SchoolOption,
} from "../../components/school-search-select";
import { formString } from "../../components/form-string";
import type { PageNotice } from "../../components/page-notice";
import { PageNoticeView } from "../../components/page-notice-view";
import { changeHomeSchool } from "./account.functions";

/**
 * The School card: the current school, whose Change button opens the search,
 * and a submit that appears once a different school is chosen. Without
 * JavaScript the submit always shows (the no-JavaScript rule in the document
 * head), because the fallback select cannot report a change. The outcome of a
 * change is shown here, where the redirect scrolls to, not at the page top.
 */
export function HomeSchoolForm({
  current,
  notice,
  query,
  schools,
  searchFailed,
}: {
  current?: SchoolOption;
  notice?: PageNotice;
  query: string;
  schools: SchoolOption[];
  searchFailed: boolean;
}) {
  const [chosenID, setChosenID] = useState(current?.id ?? "");
  const changed = chosenID !== "" && chosenID !== current?.id;
  const runChange = useServerFn(changeHomeSchool);
  const mutation = useEnhancedMutation(
    "We could not change your school. Please try again.",
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await mutation.execute(() =>
      runChange({ data: { school_id: formString(form, "school_id") } }),
    );
  }

  return (
    <>
      <NoScriptSchoolSearch action="/settings/profile" query={query} />
      <form
        action={changeHomeSchool.url}
        className="form-stack sectioned-form"
        method="post"
        onSubmit={submit}
      >
        <FormErrorSummary
          fieldErrors={mutation.fieldErrors}
          fieldIds={{ school_id: "home-school-error" }}
          message={mutation.message}
          summaryRef={mutation.errorSummaryRef}
        />
        <FormSection id="school" title="School">
          <PageNoticeView notice={notice} />
          <SchoolSearchSelect
            defaultSchool={current}
            defaultValue={current?.id ?? ""}
            describedBy={
              mutation.fieldErrors.school_id ? "home-school-error" : undefined
            }
            emptyLabel="Choose your school"
            initialQuery={query}
            initialSchools={schools}
            initialSearchFailed={searchFailed}
            invalid={Boolean(mutation.fieldErrors.school_id?.length)}
            label="Your school"
            name="school_id"
            onValueChange={setChosenID}
            required
            valueField="id"
          />
          <div className="school-change__submit" hidden={!changed}>
            <button disabled={mutation.pending} type="submit">
              {mutation.pending
                ? "Saving…"
                : current
                  ? "Change school"
                  : "Add school"}
            </button>
          </div>
        </FormSection>
      </form>
    </>
  );
}
