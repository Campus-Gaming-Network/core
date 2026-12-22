import * as z from "zod";

/**
 * A field people never see. Simple bots fill in every field, so a value here
 * marks the submission as one of theirs.
 */
export const trapField = "website";

const launchSignupSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(320, "Enter a valid email address.")
    .pipe(z.email("Enter a valid email address.")),
  trapped: z.boolean(),
});

export type LaunchSignup = z.output<typeof launchSignupSchema>;

export type LaunchStatus = "joined" | "invalid" | "failed";

export type LaunchSignupResult =
  | { status: "joined" }
  | { status: "invalid" | "failed"; message: string };

export const launchMessages: Record<Exclude<LaunchStatus, "joined">, string> = {
  invalid: "Enter a valid email address.",
  failed: "We could not add you to the list. Please try again.",
};

/** The signup a form carries, or undefined when its email is not valid. */
export function parseLaunchSignup(input: unknown): LaunchSignup | undefined {
  if (!(input instanceof FormData)) return undefined;
  return launchSignupSchema.safeParse({
    email: input.get("email"),
    trapped: Boolean(input.get(trapField)),
  }).data;
}

/** The result a form posted without JavaScript carries back in the address. */
export function launchStatus(value: unknown): LaunchStatus | undefined {
  return value === "joined" || value === "invalid" || value === "failed"
    ? value
    : undefined;
}
