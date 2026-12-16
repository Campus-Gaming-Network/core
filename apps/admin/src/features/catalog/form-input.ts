import * as z from "zod";
import type { Validated } from "./catalog-forms.js";
import type { CatalogFieldErrors } from "./contracts.js";

export function invalid(
  id: string,
  issues: readonly z.core.$ZodIssue[],
): Validated<never> {
  const fieldErrors: CatalogFieldErrors = {};
  for (const issue of issues) {
    const field = typeof issue.path[0] === "string" ? issue.path[0] : "_form";
    const messages = fieldErrors[field] ?? [];
    if (!messages.includes(issue.message)) messages.push(issue.message);
    fieldErrors[field] = messages;
  }
  return {
    valid: false,
    id,
    message: "Check the highlighted fields and try again.",
    fieldErrors,
  };
}

export function inputValue(input: FormData | object, name: string): string {
  const value =
    input instanceof FormData
      ? input.get(name)
      : name in input
        ? Reflect.get(input, name)
        : undefined;
  return typeof value === "string" ? value.trim() : "";
}

export function inputValues(input: FormData | object, name: string): string[] {
  const values =
    input instanceof FormData
      ? input.getAll(name)
      : name in input
        ? [Reflect.get(input, name)].flat()
        : [];
  return values.filter((value): value is string => typeof value === "string");
}

export function checkboxValue(input: FormData | object, name: string): boolean {
  const value =
    input instanceof FormData
      ? input.get(name)
      : name in input
        ? Reflect.get(input, name)
        : undefined;
  return value === true || value === "on" || value === "true";
}

export function firstString(value: unknown): string {
  if (typeof value === "string") return value;
  return Array.isArray(value) && typeof value[0] === "string" ? value[0] : "";
}
