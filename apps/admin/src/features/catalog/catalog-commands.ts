import * as z from "zod";
import { hideCategories } from "./content-contracts.js";
import { reasonSchema, slugSchema, type Validated } from "./catalog-forms.js";
import type { CatalogNotice } from "./catalog-notices.js";
import {
  clubTypes,
  timestampSchema,
  uuidPattern,
  uuidSchema,
  type CatalogFieldErrors,
} from "./contracts.js";
import { checkboxValue, inputValue, invalid } from "./form-input.js";

export const catalogCommands = {
  "school.deactivate": { confirm: true, stepUp: false, notice: "deactivated" },
  "school.reactivate": { confirm: false, stepUp: false, notice: "reactivated" },
  "school.delete": { confirm: true, stepUp: false, notice: "deleted" },
  "school.logo_remove": {
    confirm: true,
    stepUp: false,
    notice: "logo-removed",
  },
  "school_grant.grant": {
    confirm: false,
    stepUp: false,
    notice: "grant-added",
  },
  "school_grant.revoke": {
    confirm: true,
    stepUp: false,
    notice: "grant-revoked",
  },
  "game.delete": { confirm: true, stepUp: false, notice: "deleted" },
  "game.refresh": { confirm: false, stepUp: false, notice: "refreshed" },
  "user.suspend": { confirm: true, stepUp: true, notice: "suspended" },
  "user.reactivate": { confirm: false, stepUp: true, notice: "reactivated" },
  "user.trust": { confirm: false, stepUp: false, notice: "trust-changed" },
  "site_grant.grant": {
    confirm: true,
    stepUp: true,
    notice: "site-admin-granted",
  },
  "site_grant.revoke": {
    confirm: true,
    stepUp: true,
    notice: "site-admin-revoked",
  },
  "club.hide": { confirm: true, stepUp: false, notice: "club-hidden" },
  "club.unhide": { confirm: false, stepUp: false, notice: "club-published" },
  "club.check": { confirm: false, stepUp: false, notice: "club-checked" },
  "club.remove_member": {
    confirm: true,
    stepUp: false,
    notice: "club-member-removed",
  },
  "event.hide": { confirm: true, stepUp: false, notice: "event-hidden" },
  "event.unhide": { confirm: false, stepUp: false, notice: "event-restored" },
  "team.hide": { confirm: true, stepUp: false, notice: "team-hidden" },
  "team.unhide": { confirm: false, stepUp: false, notice: "team-restored" },
  "club_claim.approve": {
    confirm: false,
    stepUp: false,
    notice: "claim-approved",
  },
  "club_claim.reject": {
    confirm: false,
    stepUp: false,
    notice: "claim-rejected",
  },
} as const satisfies Record<
  string,
  { confirm: boolean; stepUp: boolean; notice: CatalogNotice }
>;
export type CatalogCommandName = keyof typeof catalogCommands;

const catalogCommandSchema = z
  .object({
    command: z.enum(
      Object.keys(catalogCommands) as [
        CatalogCommandName,
        ...CatalogCommandName[],
      ],
    ),
    id: uuidSchema,
    grant_id: z.union([uuidSchema, z.literal("")]),
    user_id: z.union([uuidSchema, z.literal("")]),
    user_email: z.union([z.email().max(320), z.literal("")]),
    expected_updated_at: z.union([timestampSchema, z.literal("")]),
    staff_faculty: z.enum(["true", "false", ""]),
    // The club an approved request creates.
    club_name: z
      .string()
      .trim()
      .max(120, "Keep the name to 120 characters.")
      .optional(),
    club_slug: z.union([slugSchema, z.literal("")]).optional(),
    club_type: z.union([z.enum(clubTypes), z.literal("")]).optional(),
    // Why an event or team is hidden, and whether a repeating event's later
    // dates go with it.
    category: z.union([z.enum(hideCategories), z.literal("")]).optional(),
    later_dates: z.boolean().optional(),
    confirmed: z.boolean(),
    reason: reasonSchema,
  })
  .superRefine((input, context) => {
    const policy = catalogCommands[input.command];
    if (policy.confirm && !input.confirmed) {
      context.addIssue({
        code: "custom",
        path: ["confirmed"],
        message: "Confirm that you intend to make this change.",
      });
    }
    const needsVersion = !(
      input.command === "school_grant.grant" && input.grant_id === ""
    );
    if (needsVersion && input.expected_updated_at === "") {
      context.addIssue({
        code: "custom",
        path: ["expected_updated_at"],
        message: "Reload the page and try again.",
      });
    }
    if (
      (input.command === "site_grant.grant" ||
        input.command === "club.remove_member") &&
      input.user_id === ""
    ) {
      context.addIssue({
        code: "custom",
        path: ["user_id"],
        message: "Reload the page and try again.",
      });
    }
    if (
      input.command === "school_grant.grant" &&
      input.user_id === "" &&
      input.user_email === ""
    ) {
      context.addIssue({
        code: "custom",
        path: ["user_email"],
        message: "Enter the user's email address.",
      });
    }
    if (input.command === "school_grant.revoke" && input.grant_id === "") {
      context.addIssue({
        code: "custom",
        path: ["grant_id"],
        message: "Reload the page and try again.",
      });
    }
    const newClub = [
      input.club_name ?? "",
      input.club_slug ?? "",
      input.club_type ?? "",
    ];
    if (
      input.command === "club_claim.approve" &&
      newClub.some((value) => value !== "") &&
      newClub.some((value) => value === "")
    ) {
      for (const [index, path, message] of [
        [0, "club_name", "Enter the club's name."],
        [1, "club_slug", "Enter the club's page address."],
        [2, "club_type", "Choose the club's type."],
      ] as const) {
        if (newClub[index] === "") {
          context.addIssue({ code: "custom", path: [path], message });
        }
      }
    }
    if (
      (input.command === "event.hide" || input.command === "team.hide") &&
      !input.category
    ) {
      context.addIssue({
        code: "custom",
        path: ["category"],
        message: "Choose a category.",
      });
    }
    if (input.command === "user.trust" && input.staff_faculty === "") {
      context.addIssue({
        code: "custom",
        path: ["staff_faculty"],
        message: "Choose the staff or faculty setting.",
      });
    }
  });

export type CatalogCommandInput = z.output<typeof catalogCommandSchema>;

/**
 * The page that hosts a command's form. A command redirects back to it with a
 * notice, and a step-up returns to it. Unvalidated input falls back to a list.
 */
export function catalogCommandPage(
  command: string,
  id: string,
  userID: string,
): string {
  if (command === "site_grant.revoke") return "/access/site-admins";
  if (command === "site_grant.grant") {
    return uuidPattern.test(userID) ? `/users/${userID}` : "/users";
  }
  const collection = command.startsWith("school")
    ? "schools"
    : command.startsWith("club_claim")
      ? "club-claims"
      : command.startsWith("club")
        ? "clubs"
        : command.startsWith("game")
          ? "games"
          : command.startsWith("event")
            ? "events"
            : command.startsWith("team")
              ? "teams"
              : command.startsWith("user")
                ? "users"
                : undefined;
  if (!collection) return "/";
  return uuidPattern.test(id) ? `/${collection}/${id}` : `/${collection}`;
}

export function validateCatalogCommandInput(
  input: FormData | object,
): Validated<CatalogCommandInput> {
  const id = inputValue(input, "id");
  const parsed = catalogCommandSchema.safeParse({
    command: inputValue(input, "command"),
    id,
    grant_id: inputValue(input, "grant_id"),
    user_id: inputValue(input, "user_id"),
    user_email: inputValue(input, "user_email").trim().toLowerCase(),
    expected_updated_at: inputValue(input, "expected_updated_at"),
    staff_faculty: inputValue(input, "staff_faculty"),
    club_name: inputValue(input, "club_name"),
    club_slug: inputValue(input, "club_slug"),
    club_type: inputValue(input, "club_type"),
    category: inputValue(input, "category"),
    later_dates: checkboxValue(input, "later_dates"),
    confirmed: checkboxValue(input, "confirmed"),
    reason: inputValue(input, "reason"),
  });
  return parsed.success
    ? { valid: true, value: parsed.data }
    : invalid(id, parsed.error.issues);
}

export type CatalogMutationResult =
  | { status: "success"; redirectTo: string }
  | { status: "step-up-required"; redirectTo: string }
  | { status: "session-ended" }
  | {
      status: "error";
      message: string;
      fieldErrors?: CatalogFieldErrors;
      /** The current version after a stale write, so a retry can proceed. */
      currentUpdatedAt?: string;
      /** The notice a no-JavaScript form shows instead of the generic one. */
      notice?: CatalogNotice;
    };
