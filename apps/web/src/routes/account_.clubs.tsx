import { createFileRoute, redirect } from "@tanstack/react-router";
import { PageHeading } from "../components/page-heading";
import { RouteErrorView, RoutePending } from "../components/route-boundaries";
import { getYourClubs } from "../features/club-slice/club.functions";
import { YourClubs } from "../features/club-slice/your-clubs";
import { yourPageHead } from "../features/account-slice/presentation";
import accountCSS from "../features/account-slice/account.css?url";

export const Route = createFileRoute("/account_/clubs")({
  loader: async ({ context }) => {
    const result = await getYourClubs();
    if (result.status === "unauthenticated") {
      throw redirect({ to: "/login", search: { next: "/account/clubs" } });
    }
    if (result.status !== "found") {
      throw new Error("Your clubs are unavailable");
    }
    return {
      clubs: result.clubs,
      claims: result.claims,
      publicOrigin: context.publicOrigin,
    };
  },
  staleTime: 0,
  headers: () => ({ "cache-control": "private, no-store", vary: "Cookie" }),
  head: ({ loaderData }) => ({
    ...yourPageHead(loaderData?.publicOrigin, "clubs"),
    links: [{ rel: "stylesheet", href: accountCSS }],
  }),
  pendingComponent: () => <RoutePending message="Loading your clubs…" />,
  errorComponent: YourClubsError,
  component: YourClubsPage,
});

function YourClubsPage() {
  const { clubs, claims } = Route.useLoaderData();
  return (
    <main className="account-page your-page">
      <PageHeading title="Your clubs" />
      <YourClubs claims={claims} clubs={clubs} />
    </main>
  );
}

function YourClubsError() {
  return (
    <RouteErrorView
      title="Your clubs unavailable"
      heading="We could not load your clubs."
    />
  );
}
