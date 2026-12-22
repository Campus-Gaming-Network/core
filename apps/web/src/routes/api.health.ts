import { createFileRoute } from "@tanstack/react-router";
import { launchMode } from "../server/environment.server";
import {
  apiHealthResponse,
  launchHealthResponse,
  methodNotAllowedResponse,
} from "../server/health.server";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: healthResponse,
      HEAD: healthResponse,
      POST: methodNotAllowedResponse,
      PUT: methodNotAllowedResponse,
      PATCH: methodNotAllowedResponse,
      DELETE: methodNotAllowedResponse,
      OPTIONS: methodNotAllowedResponse,
    },
  },
});

function healthResponse(): Response | Promise<Response> {
  return launchMode() ? launchHealthResponse() : apiHealthResponse();
}
