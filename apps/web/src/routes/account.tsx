import { createFileRoute, redirect } from "@tanstack/react-router";

// The account page's sections moved to the home page and the viewer's own
// pages. Old links and bookmarks go to Your events.
export const Route = createFileRoute("/account")({
  beforeLoad: () => {
    throw redirect({ to: "/account/events", statusCode: 307 });
  },
});
