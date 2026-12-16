import { firstString } from "./form-input.js";

/** The Go API accepts a step-up for 10 minutes. */
export const recentAuthenticationWindowMs = 10 * 60 * 1000;

export function hasRecentStepUp(
  stepUpAt: string | undefined,
  now: number,
): boolean {
  if (!stepUpAt) return false;
  const elapsed = now - Date.parse(stepUpAt);
  return elapsed >= 0 && elapsed < recentAuthenticationWindowMs;
}

/** Only same-app paths are valid step-up return targets. */
export function safeReturnPath(value: unknown): string {
  const path = firstString(value);
  return /^\/(?![/\\])[\w\-./?=&%]*$/.test(path) && path.length <= 512
    ? path
    : "/";
}
