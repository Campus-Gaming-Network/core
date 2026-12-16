import { createServerFn } from "@tanstack/react-start";
import { runtimeEnvironment } from "../../server/environment.server.js";

// The style guide is for people working on the site: it serves locally and
// on staging, and production answers not found.
export const getStyleguideAvailable = createServerFn({ method: "GET" }).handler(
  () => runtimeEnvironment() !== "production",
);
