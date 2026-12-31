import { rateLimitedMessage } from "../moderation/contracts.js";

export const logoErrorMessages = {
  logo_too_large:
    "The file is larger than 5 MB. Export a smaller PNG or JPEG and try again.",
  logo_unsupported_type:
    "Upload a PNG or JPEG image. SVG, GIF, WebP, and animated images are not accepted.",
  logo_invalid_image:
    "The file could not be read as a complete PNG or JPEG image. Export it again and retry.",
  logo_dimensions_exceeded:
    "The image is larger than 4096 × 4096 pixels or 16 megapixels. Resize it and try again.",
  rate_limited: rateLimitedMessage,
  logo_storage_unavailable:
    "Logo storage is unavailable right now. Try again later.",
} as const;

export const logoErrorNotices: Partial<
  Record<keyof typeof logoErrorMessages, CatalogNotice>
> = {
  logo_too_large: "logo-too-large",
  logo_unsupported_type: "logo-unsupported",
  logo_invalid_image: "logo-invalid",
  logo_dimensions_exceeded: "logo-dimensions",
  rate_limited: "rate-limited",
};

export const igdbErrorMessages = {
  game_not_from_igdb: "This game was not imported from IGDB.",
  igdb_not_configured:
    "IGDB is not configured for this environment. Set the IGDB credentials on the API.",
  igdb_rate_limited: "IGDB is limiting requests right now. Try again shortly.",
  igdb_unavailable: "IGDB could not be reached. Try again later.",
  igdb_game_not_found: "IGDB no longer lists that game.",
  igdb_cover_unusable:
    "IGDB's cover for that game is too large or is not a supported image.",
} as const;

export const igdbErrorNotices: Record<
  keyof typeof igdbErrorMessages,
  CatalogNotice
> = {
  game_not_from_igdb: "not-from-igdb",
  igdb_not_configured: "igdb-not-configured",
  igdb_rate_limited: "igdb-rate-limited",
  igdb_unavailable: "igdb-unavailable",
  igdb_game_not_found: "igdb-game-not-found",
  igdb_cover_unusable: "igdb-cover-unusable",
};

// Redirect notices shown after a catalog form. Failures render as alerts.
export const catalogNotices = {
  created: { message: "Created.", severity: "success" },
  refreshed: { message: "Refreshed from IGDB.", severity: "success" },
  "not-from-igdb": {
    message: igdbErrorMessages.game_not_from_igdb,
    severity: "danger",
  },
  "igdb-not-configured": {
    message: igdbErrorMessages.igdb_not_configured,
    severity: "danger",
  },
  "igdb-rate-limited": {
    message: igdbErrorMessages.igdb_rate_limited,
    severity: "danger",
  },
  "igdb-unavailable": {
    message: igdbErrorMessages.igdb_unavailable,
    severity: "danger",
  },
  "igdb-game-not-found": {
    message: igdbErrorMessages.igdb_game_not_found,
    severity: "danger",
  },
  "igdb-cover-unusable": {
    message: igdbErrorMessages.igdb_cover_unusable,
    severity: "danger",
  },
  saved: { message: "Changes saved.", severity: "success" },
  "links-saved": { message: "Links saved.", severity: "success" },
  "club-hidden": {
    message: "Club hidden. Its page and school listing are gone.",
    severity: "success",
  },
  "club-published": {
    message: "Club published again.",
    severity: "success",
  },
  "club-checked": {
    message: "Marked as checked by Campus Gaming Network today.",
    severity: "success",
  },
  "club-member-removed": {
    message: "Removed from the club. They may join again.",
    severity: "success",
  },
  "event-hidden": {
    message: "Event hidden. The people involved were told.",
    severity: "success",
  },
  "event-restored": {
    message: "Event restored. The people involved were told.",
    severity: "success",
  },
  "team-hidden": {
    message: "Team hidden. The people involved were told.",
    severity: "success",
  },
  "team-restored": {
    message: "Team restored. The people involved were told.",
    severity: "success",
  },
  "owner-deleted": {
    message:
      "This cannot be restored because its owner's account has been deleted.",
    severity: "danger",
  },
  "claim-approved": {
    message: "Claim approved. The applicant owns the club and was emailed.",
    severity: "success",
  },
  "claim-rejected": {
    message: "Claim rejected. The applicant was emailed.",
    severity: "success",
  },
  "club-already-claimed": {
    message:
      "The club already has an owner, so this claim cannot be approved. Reject it instead.",
    severity: "danger",
  },
  "applicant-unavailable": {
    message:
      "The applicant's account is suspended, deleted, or unverified, so it cannot own a club.",
    severity: "danger",
  },
  deactivated: { message: "School deactivated.", severity: "success" },
  reactivated: { message: "Reactivated.", severity: "success" },
  deleted: { message: "Deleted.", severity: "success" },
  "grant-added": {
    message: "School-admin access granted.",
    severity: "success",
  },
  "grant-revoked": {
    message: "School-admin access revoked.",
    severity: "success",
  },
  suspended: {
    message: "Account suspended and its sessions ended.",
    severity: "success",
  },
  "trust-changed": { message: "Trust level updated.", severity: "success" },
  "site-admin-granted": {
    message: "Site-admin access granted.",
    severity: "success",
  },
  "site-admin-revoked": {
    message: "Site-admin access revoked and its admin sessions ended.",
    severity: "success",
  },
  "logo-updated": { message: "Logo updated.", severity: "success" },
  "logo-removed": {
    message: "Logo removed. Public pages use a bundled logo when available.",
    severity: "success",
  },
  "logo-too-large": {
    message: logoErrorMessages.logo_too_large,
    severity: "danger",
  },
  "logo-unsupported": {
    message: logoErrorMessages.logo_unsupported_type,
    severity: "danger",
  },
  "logo-invalid": {
    message: logoErrorMessages.logo_invalid_image,
    severity: "danger",
  },
  "logo-dimensions": {
    message: logoErrorMessages.logo_dimensions_exceeded,
    severity: "danger",
  },
  "rate-limited": {
    message: logoErrorMessages.rate_limited,
    severity: "danger",
  },
  "stepped-up": {
    message:
      "Identity confirmed. Protected actions are available for 10 minutes.",
    severity: "success",
  },
  failed: {
    message: "The change could not be saved. Review the fields and try again.",
    severity: "danger",
  },
  conflict: {
    message:
      "This record changed after you opened it. Review the current values, then try again.",
    severity: "danger",
  },
} as const satisfies Record<
  string,
  { message: string; severity: "success" | "danger" }
>;
export type CatalogNotice = keyof typeof catalogNotices;
