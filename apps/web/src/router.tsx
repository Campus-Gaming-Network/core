import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  DefaultError,
  DefaultNotFound,
  DefaultPending,
} from "./components/route-boundaries";
import { currentRequestNonce } from "./server/request-nonce.server";
import { routeTree } from "./routeTree.gen";
import { parseTextSearch, stringifyTextSearch } from "./search-params";

// On the server, the router stamps this request's CSP nonce on the inline
// scripts it renders. The browser has no nonce to give.
const serverNonce = createIsomorphicFn()
  .server(() => currentRequestNonce())
  .client(() => undefined);

/**
 * Links load their page when hovered or focused. A preloaded page counts as
 * fresh for ten seconds, enough for a hover to become a click without showing
 * stale counts later; `router.invalidate()` drops preloads after a mutation.
 * No route opts out: loaders only read, and a form mounted after hydration
 * makes its own idempotency key (`useIdempotencyKey`).
 */
export const preloadOptions = {
  defaultPreload: "intent",
  defaultPreloadStaleTime: 10_000,
} as const;

export function getRouter() {
  return createRouter({
    routeTree,
    ...preloadOptions,
    defaultPendingComponent: DefaultPending,
    defaultErrorComponent: DefaultError,
    defaultNotFoundComponent: DefaultNotFound,
    // A path under a record's page that no route matches, like
    // /events/<slug>/manage, would otherwise render that record's page with a
    // 404 status, since the page has no outlet for the not-found view.
    notFoundMode: "root",
    defaultOnCatch: (error) => {
      void import("./error-monitor").then(({ reportBrowserError }) =>
        reportBrowserError(error),
      );
    },
    parseSearch: parseTextSearch,
    stringifySearch: stringifyTextSearch,
    scrollRestoration: true,
    ssr: { nonce: serverNonce() },
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
  interface HistoryState {
    /** The email a failed login used, for the resend form; kept out of URLs. */
    verifyEmail?: string;
  }
}
