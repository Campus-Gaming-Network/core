import { useId, type ReactNode } from "react";

/**
 * One section of a sectioned form: a title, then the fields. Render inside a form with the classes `form-stack sectioned-form`.
 * It is a labelled group rather than a fieldset because Safari draws a
 * legend on the fieldset's top border whatever the CSS says. An `id` makes it
 * a target for in-page section links.
 */
export function FormSection({
  children,
  id,
  title,
}: {
  children: ReactNode;
  id?: string;
  title: string;
}) {
  const titleID = useId();
  return (
    <div
      aria-labelledby={titleID}
      className="form-section"
      id={id}
      role="group"
    >
      <p className="form-section-title" id={titleID}>
        {title}
      </p>
      <div className="form-section-fields">{children}</div>
    </div>
  );
}
