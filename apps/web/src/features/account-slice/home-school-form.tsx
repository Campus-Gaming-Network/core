import { useServerFn } from "@tanstack/react-start";
import type { FormEvent } from "react";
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
import { changeHomeSchool } from "./account.functions";

export function HomeSchoolForm({
  current,
  query,
  schools,
  searchFailed,
}: {
  current?: SchoolOption;
  query: string;
  schools: SchoolOption[];
  searchFailed: boolean;
}) {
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
        <FormSection title="School">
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
            required
            valueField="id"
          />
          <div>
            <button disabled={mutation.pending} type="submit">
              {mutation.pending ? "Changing…" : "Change school"}
            </button>
          </div>
        </FormSection>
      </form>
    </>
  );
}
