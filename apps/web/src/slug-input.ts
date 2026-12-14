import { notFound } from "@tanstack/react-router";
import * as z from "zod";

/**
 * No stored slug contains NUL or `%`. PostgreSQL text cannot hold NUL, and the
 * API decodes a slug twice, so one with `%` is a 400 rather than a missing
 * record.
 */
export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((slug) => !/[\0%]/.test(slug));

/**
 * The validator for a read addressed by the slug in the page's URL. A slug no
 * record can have means the page does not exist; a plain schema would throw
 * its ZodError through the loader and answer 500.
 */
export function slugReadInput<Schema extends z.ZodType<{ slug: string }>>(
  schema: Schema,
) {
  return (input: z.input<Schema>): z.output<Schema> => {
    const parsed = schema.safeParse(input);
    if (parsed.success) return parsed.data;
    if (parsed.error.issues.some((issue) => issue.path[0] === "slug")) {
      throw notFound();
    }
    throw parsed.error;
  };
}
