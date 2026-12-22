import { createFileRoute, notFound } from "@tanstack/react-router";
import { PolicyPage } from "../components/policy-page";
import { publicPageHead } from "../components/public-page-head";
import { LaunchPrivacyPage } from "../features/launch-slice/launch-privacy-page";
import { policyDocument, validatePolicySearch } from "../policies";

const description =
  "How Campus Gaming Network collects, uses, and protects your information.";

export const Route = createFileRoute("/privacy")({
  validateSearch: validatePolicySearch,
  loaderDeps: ({ search }) => ({ version: search.version }),
  loader: ({ context, deps }) => {
    // A link from the signup form names the exact version a person accepts.
    if (!policyDocument("privacy", deps.version)) throw notFound();
    return { publicOrigin: context.publicOrigin };
  },
  head: ({ loaderData }) =>
    publicPageHead(loaderData?.publicOrigin, {
      title: "Privacy",
      description,
      path: "/privacy",
    }),
  component: PrivacyPage,
});

function PrivacyPage() {
  const { launch } = Route.useRouteContext();
  const document = policyDocument("privacy", Route.useSearch().version);
  if (launch) return <LaunchPrivacyPage contactEmail={launch.contactEmail} />;
  return document ? <PolicyPage document={document} /> : null;
}
