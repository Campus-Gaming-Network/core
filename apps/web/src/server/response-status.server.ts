import { setResponseStatus } from "@tanstack/react-start/server";

/**
 * Answers the page being rendered with 403. The router itself only sends 200,
 * 404, or 500, so a page that refuses the viewer sets its status here.
 */
export function respondForbidden(): void {
  setResponseStatus(403);
}
