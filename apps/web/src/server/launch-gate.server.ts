import { launchMode } from "./environment.server.js";

type Environment = Readonly<Record<string, string | undefined>>;

const launchPaths: ReadonlySet<string> = new Set([
  "/",
  "/privacy",
  "/robots.txt",
  "/sitemap.xml",
  "/api/health",
  "/api/error-monitoring-test",
  "/insights/script.js",
  "/insights/event",
]);

/**
 * In launch mode, sends every request that is not for the launch page or the
 * few addresses it needs back to `/`. Server functions pass, because the form
 * posts to one; the API client refuses the rest (bff.server.ts). The redirect
 * is temporary, since each address works after launch.
 */
export function launchGateResponse(
  request: Request,
  handlerType: "router" | "serverFn",
  environment: Environment = process.env,
): Response | undefined {
  if (!launchMode(environment) || handlerType === "serverFn") return undefined;
  if (launchPaths.has(new URL(request.url).pathname)) return undefined;
  return new Response(null, {
    status: 302,
    headers: { "cache-control": "no-store", location: "/" },
  });
}
