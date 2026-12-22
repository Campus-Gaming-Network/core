import {
  ApiError,
  createApiClient,
  type ApiClient,
  type ApiContractError,
  type Fetcher,
} from "./api.server.js";
import { launchMode } from "./environment.server.js";
import { reportApiContractViolation } from "./error-monitor.server.js";
import { headersWithTrustedVisitorIdentity } from "./visitor-identity.server.js";

type HeaderReader = Pick<Headers, "get">;

export type GoBFFClientDependencies = {
  incomingHeaders: HeaderReader;
  proxySecret?: string;
  cloudflareOriginSecret?: string;
  trustRailwayHeaders?: boolean;
  baseUrl?: string;
  fetcher?: Fetcher;
  onSessionRejected?: () => void;
  onContractViolation?: (error: ApiContractError) => void;
};

/**
 * Adapts the framework-neutral HTTP client to the Go API trust boundary.
 * Browser-provided internal identity headers are always discarded before the
 * BFF derives and authenticates a replacement from hosting headers.
 */
export function createGoBFFClient({
  incomingHeaders,
  proxySecret = process.env.API_PROXY_SHARED_SECRET ?? "",
  cloudflareOriginSecret = process.env.CLOUDFLARE_ORIGIN_SECRET ?? "",
  trustRailwayHeaders = Boolean(process.env.RAILWAY_ENVIRONMENT_ID),
  baseUrl = process.env.API_INTERNAL_URL ?? "http://localhost:8080",
  fetcher = fetch,
  onSessionRejected,
  onContractViolation = reportApiContractViolation,
}: GoBFFClientDependencies): ApiClient {
  // The launch gate covers pages, but any server function can still be called
  // by its address. None may reach the API before launch.
  if (launchMode()) {
    return () => Promise.reject(new ApiError(404, "not_launched"));
  }
  return createApiClient({
    baseUrl,
    fetcher,
    onSessionRejected,
    onContractViolation,
    prepareHeaders: (headers) =>
      headersWithTrustedVisitorIdentity({
        incomingHeaders,
        outgoingHeaders: headers,
        proxySecret,
        cloudflareOriginSecret,
        trustRailwayHeaders,
      }),
  });
}
