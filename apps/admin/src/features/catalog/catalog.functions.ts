import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import {
  currentAdminRequest,
  isNativeFormPost,
} from "../../server/admin-request.server.js";
import {
  catalogCommandPage,
  validateCatalogCommandInput,
  type CatalogMutationResult,
} from "./catalog-commands.js";
import {
  validateGameFormInput,
  validateSchoolFormInput,
  validateClubFormInput,
  validateClubLinksInput,
  type Validated,
} from "./catalog-forms.js";
import {
  catalogBrowseInputSchema,
  catalogDetailInputSchema,
} from "./contracts.js";
import {
  approvedBundledLogoURL,
  approvedLogoURL,
  validateLogoUploadInput,
} from "./logo-uploads.js";
import {
  getClubClaimDetailOperation,
  getClubDetailOperation,
  listClubClaimsOperation,
  getEventDetailOperation,
  getGameDetailOperation,
  getTeamDetailOperation,
  listEventsOperation,
  listTeamsOperation,
  getNewClubSchoolOperation,
  listClubsOperation,
  saveClubLinksOperation,
  saveClubOperation,
  getSchoolDetailOperation,
  getUserDetailOperation,
  listGamesOperation,
  listSchoolsOperation,
  listSiteGrantsOperation,
  listUsersOperation,
  runCatalogCommandOperation,
  saveGameOperation,
  saveSchoolOperation,
  uploadSchoolLogoOperation,
} from "./catalog-operations.server.js";
import { reportTargetURL } from "../moderation/contracts.js";
import { orNotFound } from "../../server/api.server.js";
import { adminEnvironment } from "../../server/environment.server.js";

export const getSchools = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) =>
    listSchoolsOperation(data, currentAdminRequest(false)),
  );

export const getSchoolDetail = createServerFn({ method: "GET" })
  .validator(catalogDetailInputSchema.extend({ include_grants: z.boolean() }))
  .handler(async ({ data }) => {
    const detail = await orNotFound(
      getSchoolDetailOperation(
        data,
        currentAdminRequest(false),
        data.include_grants,
      ),
    );
    return {
      ...detail,
      logoPreviewURL: approvedLogoURL(
        detail.school.logo_url,
        adminEnvironment().logoAssetBase,
      ),
      bundledLogoPreviewURL: approvedBundledLogoURL(
        detail.school.bundled_logo_url ?? "",
        adminEnvironment().logoAssetBase,
      ),
    };
  });

export const getClubs = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) => listClubsOperation(data, currentAdminRequest(false)));

export const getClubClaims = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) =>
    listClubClaimsOperation(data, currentAdminRequest(false)),
  );

export const getClubClaimDetail = createServerFn({ method: "GET" })
  .validator(catalogDetailInputSchema)
  .handler(({ data }) =>
    orNotFound(getClubClaimDetailOperation(data, currentAdminRequest(false))),
  );

export const getClubDetail = createServerFn({ method: "GET" })
  .validator(catalogDetailInputSchema)
  .handler(({ data }) =>
    orNotFound(getClubDetailOperation(data, currentAdminRequest(false))),
  );

export const getEvents = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) => listEventsOperation(data, currentAdminRequest(false)));

export const getEventDetail = createServerFn({ method: "GET" })
  .validator(catalogDetailInputSchema.extend({ include_reports: z.boolean() }))
  .handler(async ({ data }) => {
    const detail = await orNotFound(
      getEventDetailOperation(
        data,
        currentAdminRequest(false),
        data.include_reports,
      ),
    );
    return {
      ...detail,
      publicURL: reportTargetURL(adminEnvironment().publicSiteOrigin, {
        target_type: "event",
        target_slug: detail.event.slug,
      }),
    };
  });

export const getTeams = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) => listTeamsOperation(data, currentAdminRequest(false)));

export const getTeamDetail = createServerFn({ method: "GET" })
  .validator(catalogDetailInputSchema.extend({ include_reports: z.boolean() }))
  .handler(async ({ data }) => {
    const detail = await orNotFound(
      getTeamDetailOperation(
        data,
        currentAdminRequest(false),
        data.include_reports,
      ),
    );
    return {
      ...detail,
      publicURL: reportTargetURL(adminEnvironment().publicSiteOrigin, {
        target_type: "team",
        target_slug: detail.team.slug,
      }),
    };
  });

export const getNewClubSchool = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string().uuid() }))
  .handler(({ data }) =>
    orNotFound(getNewClubSchoolOperation(data, currentAdminRequest(false))),
  );

export const saveClub = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData | object) => validateClubFormInput(input))
  .handler(({ data }) =>
    respond(
      data,
      (id) => (id ? `/clubs/${id}` : "/clubs"),
      (value) => saveClubOperation(value, currentAdminRequest(true)),
    ),
  );

export const saveClubLinks = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData | object) => validateClubLinksInput(input))
  .handler(({ data }) =>
    respond(
      data,
      (id) => (id ? `/clubs/${id}` : "/clubs"),
      (value) => saveClubLinksOperation(value, currentAdminRequest(true)),
    ),
  );

export const getGames = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) => listGamesOperation(data, currentAdminRequest(false)));

export const getGameDetail = createServerFn({ method: "GET" })
  .validator(catalogDetailInputSchema)
  .handler(({ data }) =>
    orNotFound(getGameDetailOperation(data, currentAdminRequest(false))),
  );

export const getUsers = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) => listUsersOperation(data, currentAdminRequest(false)));

export const getUserDetail = createServerFn({ method: "GET" })
  .validator(
    catalogDetailInputSchema.extend({
      include: z.object({
        reports: z.boolean(),
        events: z.boolean(),
        teams: z.boolean(),
      }),
    }),
  )
  .handler(({ data }) =>
    orNotFound(
      getUserDetailOperation(data, currentAdminRequest(false), data.include),
    ),
  );

export const getSiteGrants = createServerFn({ method: "GET" })
  .validator(catalogBrowseInputSchema)
  .handler(({ data }) =>
    listSiteGrantsOperation(data, currentAdminRequest(false)),
  );

export const saveSchool = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData | object) => validateSchoolFormInput(input))
  .handler(({ data }) =>
    respond(
      data,
      (id) => (id ? `/schools/${id}` : "/schools/new"),
      (value) => saveSchoolOperation(value, currentAdminRequest(true)),
    ),
  );

export const saveGame = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData | object) => validateGameFormInput(input))
  .handler(({ data }) =>
    respond(
      data,
      (id) => (id ? `/games/${id}` : "/games"),
      (value) => saveGameOperation(value, currentAdminRequest(true)),
    ),
  );

export const uploadSchoolLogo = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData | object) => validateLogoUploadInput(input))
  .handler(({ data }) =>
    respond(
      data,
      (id) => (id ? `/schools/${id}` : "/schools"),
      (value) => uploadSchoolLogoOperation(value, currentAdminRequest(true)),
    ),
  );

export const runCatalogCommand = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData | object) => ({
    command: formValue(input, "command"),
    userID: formValue(input, "user_id"),
    validated: validateCatalogCommandInput(input),
  }))
  .handler(({ data }) =>
    respond(
      data.validated,
      (id) => catalogCommandPage(data.command, id, data.userID),
      (value) => runCatalogCommandOperation(value, currentAdminRequest(true)),
    ),
  );

// Enhanced submissions receive the result. Native form posts redirect: to
// the result's destination, to step-up, to the shell when the session ended,
// or back to the form's page with a failure notice.
async function respond<T>(
  data: Validated<T>,
  page: (id: string) => string,
  run: (value: T) => Promise<CatalogMutationResult>,
): Promise<CatalogMutationResult> {
  const nativeForm = isNativeFormPost();
  // Only a well-formed ID may reach a redirect path.
  const candidate = data.valid ? (data.value as { id?: unknown }).id : data.id;
  const id =
    typeof candidate === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      candidate,
    )
      ? candidate
      : "";
  if (!data.valid) {
    if (nativeForm)
      nativeRedirect(`${page(id)}?notice=${data.notice ?? "failed"}`);
    return {
      status: "error",
      message: data.message,
      fieldErrors: data.fieldErrors,
    };
  }

  const result = await run(data.value);
  if (nativeForm) {
    nativeRedirect(
      result.status === "success" || result.status === "step-up-required"
        ? result.redirectTo
        : result.status === "session-ended"
          ? "/"
          : `${page(id)}?notice=${result.notice ?? (result.currentUpdatedAt ? "conflict" : "failed")}`,
    );
  }
  return result;
}

function nativeRedirect(href: string): never {
  throw redirect({ href, statusCode: 303 });
}

function formValue(input: FormData | object, name: string): string {
  const value =
    input instanceof FormData
      ? input.get(name)
      : name in input
        ? Reflect.get(input, name)
        : undefined;
  return typeof value === "string" ? value.trim() : "";
}
