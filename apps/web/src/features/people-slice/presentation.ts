import { pageHead, siteName } from "../../components/public-page-head.js";
import {
  roleIndicatorLabel,
  verificationLabel,
} from "../event-slice/presentation.js";
import { teamRoleLabel } from "../team-slice/presentation.js";
import type { PersonDTO } from "./contracts.js";

export function verificationDetail({
  role_indicators = [],
  verification_level,
}: Pick<PersonDTO, "role_indicators" | "verification_level">): string {
  return [
    verificationLabel(verification_level),
    ...role_indicators
      .filter((role) => role !== verification_level)
      .map(roleIndicatorLabel),
  ].join(" · ");
}

export function personDetail(person: PersonDTO): string {
  if (person.role) {
    return person.role === "editor" ? "Editor" : teamRoleLabel(person.role);
  }
  const detail = verificationDetail(person);
  return person.hidden_from_lists ? `${detail} · Hidden from lists` : detail;
}

/**
 * Head for a people page. These pages are for signed-in viewers, so they are
 * kept out of search results.
 */
export function peopleHead({
  description,
  path,
  publicOrigin,
  title,
}: {
  description: string;
  path: `/${string}`;
  publicOrigin?: string;
  title: string;
}) {
  return pageHead(publicOrigin, { description, path, title, noIndex: true });
}

export function unavailablePeopleHead() {
  return {
    meta: [
      { title: `People | ${siteName}` },
      { name: "robots", content: "noindex,nofollow" },
    ],
  };
}
