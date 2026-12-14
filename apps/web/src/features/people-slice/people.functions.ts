import { slugReadInput } from "../../slug-input.js";
import { createServerFn } from "@tanstack/react-start";
import {
  currentSessionRequest,
  eventUnlockHeaders,
  setPrivateNoStoreResponse,
} from "../../server/request-boundary.server.js";
import {
  eventAttendeesInputSchema,
  schoolMembersInputSchema,
  teamMembersInputSchema,
  clubMembersInputSchema,
} from "./contracts.js";
import {
  eventAttendeesOperation,
  schoolMembersOperation,
  teamMembersOperation,
  clubMembersOperation,
} from "./people-operations.server.js";

// Lists belong to the viewer's session, so the responses are never cached. A
// request without a session sets nothing: it never reaches the API, and the
// public page around it keeps its own cache policy.

export const getEventAttendees = createServerFn({ method: "GET" })
  .validator(slugReadInput(eventAttendeesInputSchema))
  .handler(async ({ data }) => {
    const request = currentSessionRequest();
    if (request.sessionCookieValue) setPrivateNoStoreResponse();

    return eventAttendeesOperation(data, {
      api: request.api,
      cookieHeader: request.cookieHeader,
      unlockHeaders: eventUnlockHeaders(data.slug),
    });
  });

export const getSchoolMembers = createServerFn({ method: "GET" })
  .validator(slugReadInput(schoolMembersInputSchema))
  .handler(async ({ data }) => {
    const request = currentSessionRequest();
    if (request.sessionCookieValue) setPrivateNoStoreResponse();

    return schoolMembersOperation(data, {
      api: request.api,
      cookieHeader: request.cookieHeader,
    });
  });

export const getTeamMembers = createServerFn({ method: "GET" })
  .validator(slugReadInput(teamMembersInputSchema))
  .handler(async ({ data }) => {
    const request = currentSessionRequest();
    if (request.sessionCookieValue) setPrivateNoStoreResponse();

    return teamMembersOperation(data, {
      api: request.api,
      cookieHeader: request.cookieHeader,
    });
  });

export const getClubMembers = createServerFn({ method: "GET" })
  .validator(slugReadInput(clubMembersInputSchema))
  .handler(async ({ data }) => {
    const request = currentSessionRequest();
    if (request.sessionCookieValue) setPrivateNoStoreResponse();

    return clubMembersOperation(data, {
      api: request.api,
      cookieHeader: request.cookieHeader,
    });
  });
