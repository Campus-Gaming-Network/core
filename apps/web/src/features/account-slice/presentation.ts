import type { PageNotice } from "../../components/page-notice.js";
import { pageHead } from "../../components/public-page-head.js";

export const deleteAccountNotices = {
  "delete-failed": {
    message: "We could not delete your account. Please try again.",
    severity: "danger",
  },
  "password-failed": {
    message: "That password is not correct, so your account was not deleted.",
    severity: "danger",
  },
} as const satisfies Record<string, PageNotice>;

export const dataExportNotices = {
  "wrong-password": {
    message: "That password is not correct, so nothing was downloaded.",
    severity: "danger",
  },
  "rate-limited": {
    message:
      "You have downloaded your data several times recently. Wait a few minutes and try again.",
    severity: "danger",
  },
  failed: {
    message: "We could not prepare your data. Please try again.",
    severity: "danger",
  },
} as const satisfies Record<string, PageNotice>;
export type DataExportNotice = keyof typeof dataExportNotices;

export const settingsNotices = {
  "profile-failed": {
    message: "We could not update your profile. Please try again.",
    severity: "danger",
  },
  "profile-updated": { message: "Profile updated.", severity: "success" },
  "school-changed": {
    message: "Your school was changed.",
    severity: "success",
  },
  "school-change-failed": {
    message: "We could not change your school. Please try again.",
    severity: "danger",
  },
  "school-too-soon-failed": {
    message: "You can change your school once every 30 days.",
    severity: "danger",
  },
  "school-unchanged-failed": {
    message: "That is already your school.",
    severity: "danger",
  },
  "games-updated": { message: "Your games were updated.", severity: "success" },
  "games-failed": {
    message: "We could not update your games. Please try again.",
    severity: "danger",
  },
  "favorite-add-failed": {
    message:
      "You can list five favorite games. Remove one before you add another.",
    severity: "danger",
  },
} as const satisfies Record<string, PageNotice>;

export const homeAccountNotices = {
  deleted: { message: "Your account was deleted.", severity: "success" },
} as const satisfies Record<string, PageNotice>;

export function settingsProfileHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    title: "Edit profile",
    description: "Edit your public Campus Gaming Network profile.",
    path: "/settings/profile",
    noIndex: true,
  });
}

export function deleteAccountHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    title: "Delete account",
    description: "Permanently delete your Campus Gaming Network account.",
    path: "/settings/delete-account",
    noIndex: true,
  });
}

export function dataSettingsHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    title: "Your data",
    description:
      "Download or correct the data Campus Gaming Network holds about you.",
    path: "/settings/data",
    noIndex: true,
  });
}

/** Head for the signed-in viewer's own pages, kept out of search. */
export function yourPageHead(
  publicOrigin: string | undefined,
  page: "clubs" | "events" | "schools" | "teams",
) {
  const pages = {
    events: {
      title: "Your events",
      description:
        "Events you are going to, might go to, or are interested in.",
    },
    schools: {
      title: "Your schools",
      description:
        "Your home school, the schools you follow, and events coming up there.",
    },
    clubs: {
      title: "Your clubs",
      description:
        "Your clubs, and the clubs you asked to add or manage, with each review's status.",
    },
    teams: {
      title: "Your teams",
      description: "The teams you belong to on Campus Gaming Network.",
    },
  } as const;
  return pageHead(publicOrigin, {
    ...pages[page],
    path: `/account/${page}`,
    noIndex: true,
  });
}
