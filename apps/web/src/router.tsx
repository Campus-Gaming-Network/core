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

export function getRouter() {
  return createRouter({
    routeTree,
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
