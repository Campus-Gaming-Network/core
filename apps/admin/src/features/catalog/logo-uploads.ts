import * as z from "zod";
import { reasonSchema, type Validated } from "./catalog-forms.js";
import { logoErrorMessages } from "./catalog-notices.js";
import { timestampSchema, uuidSchema } from "./contracts.js";
import { inputValue, invalid } from "./form-input.js";

/** The encoded upload limit the Go API enforces. */
export const maximumLogoBytes = 5 * 1024 * 1024;

export type LogoUploadInput = {
  id: string;
  expected_updated_at: string;
  reason: string;
  file: File;
};

const logoTargetSchema = z.object({
  id: uuidSchema,
  expected_updated_at: timestampSchema,
  reason: reasonSchema,
});

/**
 * Checks the form around a logo file and its size. Whether the bytes are an
 * acceptable image is decided by the Go API alone, never by the file's name
 * or declared type.
 */
export function validateLogoUploadInput(
  input: FormData | object,
): Validated<LogoUploadInput> {
  const id = inputValue(input, "id");
  const target = logoTargetSchema.safeParse({
    id,
    expected_updated_at: inputValue(input, "expected_updated_at"),
    reason: inputValue(input, "reason"),
  });
  const file = input instanceof FormData ? input.get("file") : null;
  const issues: z.core.$ZodIssue[] = target.success ? [] : target.error.issues;
  const fileMessage =
    !(file instanceof File) || file.size === 0
      ? "Choose a PNG or JPEG file."
      : file.size > maximumLogoBytes
        ? logoErrorMessages.logo_too_large
        : "";
  if (fileMessage) {
    issues.push({
      code: "custom",
      path: ["file"],
      message: fileMessage,
      input: undefined,
    });
  }
  if (target.success && file instanceof File && !fileMessage) {
    return { valid: true, value: { ...target.data, file } };
  }
  const result = invalid(id, issues);
  return file instanceof File && file.size > maximumLogoBytes && !result.valid
    ? { ...result, notice: "logo-too-large" }
    : result;
}

const logoKeyPattern =
  /^school-logos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{32}\.(?:png|jpg)$/;

/**
 * A stored logo URL is shown as an image only when it is an object key the
 * API generates, under the configured asset origin. Anything else is not
 * rendered, so a tampered record cannot load content from elsewhere.
 */
export function approvedLogoURL(
  logoURL: string,
  assetBase: string | undefined,
): string {
  if (!assetBase || !logoURL.startsWith(`${assetBase}/`)) return "";
  return logoKeyPattern.test(logoURL.slice(assetBase.length + 1))
    ? logoURL
    : "";
}

const bundledLogoFilePattern =
  /^\d+(?:-athletics)?-[0-9a-f]{12}\.(?:png|jpg|svg)$/;

/**
 * A bundled logo is shown only when it is a file `sync:school-logos` stores
 * under `bundled/school-logos/` in the logo bucket, at the asset origin.
 */
export function approvedBundledLogoURL(
  logoURL: string,
  assetBase: string | undefined,
): string {
  const prefix = `${assetBase}/bundled/school-logos/`;
  if (!assetBase || !logoURL.startsWith(prefix)) return "";
  return bundledLogoFilePattern.test(logoURL.slice(prefix.length))
    ? logoURL
    : "";
}
