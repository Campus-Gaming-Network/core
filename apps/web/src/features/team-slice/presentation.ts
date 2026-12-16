import type { PageNotice } from "../../components/page-notice.js";
import {
  absoluteUrl,
  pageHead,
  previewText,
  siteName,
} from "../../components/public-page-head.js";
import { firstGameCoverUrl } from "../seo-slice/preview.js";
import type { TeamDTO, TeamRole } from "./contracts.js";

// Native team forms redirect failures to the team page, or to the browse page
// when the submitted slug was unusable.
export const teamBrowseNotices = {
  "join-failed": {
    message: "We could not join that team. Please try again.",
    severity: "danger",
  },
  "manage-failed": {
    message: "We could not update team management. Please try again.",
    severity: "danger",
  },
  "leave-failed": {
    message:
      "We could not take you off this team. An owner must transfer ownership before leaving.",
    severity: "danger",
  },
} as const satisfies Record<string, PageNotice>;

export const teamDetailNotices = {
  ...teamBrowseNotices,
  "captain-updated": { message: "Captain role updated.", severity: "success" },
  created: { message: "Team created.", severity: "success" },
  joined: { message: "You joined the team.", severity: "success" },
  "ownership-transferred": {
    message: "Ownership transferred.",
    severity: "success",
  },
  left: { message: "You left the team.", severity: "success" },
  "member-removed": { message: "Member removed.", severity: "success" },
  edited: { message: "Team details saved.", severity: "success" },
  "password-reset": {
    message:
      "Join password changed. Members stay on the team; new members need the new password.",
    severity: "success",
  },
} as const satisfies Record<string, PageNotice>;

/** Outcomes of a post without JavaScript that returns to the edit page. */
export const editTeamNotices = {
  "edit-failed": {
    message: "We could not save the team's details. Please try again.",
    severity: "danger",
  },
  "password-failed": {
    message: "We could not change the join password. Please try again.",
    severity: "danger",
  },
} as const satisfies Record<string, PageNotice>;

export type TeamBrowseNotice = keyof typeof teamBrowseNotices;
export type TeamDetailNotice = keyof typeof teamDetailNotices;
export type EditTeamNotice = keyof typeof editTeamNotices;

const teamsDescription =
  "Browse collegiate gaming teams and find one to join on your campus.";
const newTeamDescription = "Start a new collegiate gaming team.";

export function teamRoleLabel(role: TeamRole): string {
  const labels: Record<TeamRole, string> = {
    owner: "Owner",
    captain: "Captain",
    member: "Member",
  };
  return labels[role];
}

export function teamsHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    title: "Teams",
    description: teamsDescription,
    path: "/teams",
  });
}

export function teamHead(team: TeamDTO | undefined, publicOrigin?: string) {
  if (!team) {
    return {
      meta: [
        { title: `Team | ${siteName}` },
        { name: "description", content: "Team details are unavailable." },
        { name: "robots", content: "noindex,nofollow" },
      ],
      links: [],
    };
  }

  const description = previewText(
    team.description.trim() ||
      `A collegiate gaming team at ${team.school?.name ?? siteName}.`,
  );
  const path = `/teams/${encodeURIComponent(team.slug)}` as const;
  // The roster is never part of the head: a team page names its school only.
  const cover = firstGameCoverUrl(publicOrigin, team.games);
  return pageHead(publicOrigin, {
    title: team.name,
    description,
    path,
    breadcrumbs: [{ name: "Teams", path: "/teams" }],
    ...(cover
      ? {
          image: cover,
          imageAlt: `${team.games.find((game) => game.has_cover)?.name} cover art`,
        }
      : {}),
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "SportsTeam",
      name: team.name,
      url: absoluteUrl(publicOrigin, path),
      description,
      sport: "Esports",
      ...(cover ? { image: cover } : {}),
      ...(team.school
        ? {
            parentOrganization: {
              "@type": "CollegeOrUniversity",
              name: team.school.name,
              url: absoluteUrl(
                publicOrigin,
                `/schools/${encodeURIComponent(team.school.slug)}`,
              ),
            },
          }
        : {}),
    },
  });
}

export function newTeamHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    title: "Start a team",
    description: newTeamDescription,
    path: "/teams/new",
    noIndex: true,
  });
}

export function editTeamHead(slug: string, publicOrigin?: string) {
  return pageHead(publicOrigin, {
    title: "Edit team",
    description: "Change a team's details and join password.",
    path: `/teams/${encodeURIComponent(slug)}/edit`,
    noIndex: true,
  });
}
