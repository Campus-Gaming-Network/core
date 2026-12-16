import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite-plus";

/**
 * Vite shows every error a dev middleware passes on as an overlay on each open
 * page. A request the browser gave up on (a school search replaced by the next
 * keystroke, a form left mid-upload) fails with Node's `aborted` error once its
 * connection is gone, which is no fault of the server.
 */
export function ignoreAbortedRequest(
  error: unknown,
  req: IncomingMessage,
  res: ServerResponse,
  next: (error?: unknown) => void,
): void {
  const code =
    error instanceof Error && "code" in error ? error.code : undefined;
  const aborted =
    error instanceof Error &&
    (code === "ECONNRESET" || error.name === "AbortError");
  if (!aborted || !req.destroyed) {
    next(error);
    return;
  }
  res.destroy();
}

export function quietAbortedRequests(): Plugin {
  return {
    name: "cgn:quiet-aborted-requests",
    apply: "serve",
    configureServer(server) {
      // A returned hook runs after the plugins listed earlier have added their
      // middleware, and before Vite adds its error handler, so this sees
      // Nitro's errors first. List the plugin after nitro().
      return () => {
        server.middlewares.use(ignoreAbortedRequest);
      };
    },
  };
}
