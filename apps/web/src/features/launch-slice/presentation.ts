import {
  absoluteUrl,
  pageHead,
  siteName,
} from "../../components/public-page-head.js";
import { cgnSocialAccounts } from "../../components/site-social-links.js";

const title = `${siteName} | College gaming events and teams`;
const description =
  "Where college gamers meet, team up, and play. Gaming events, teams, and clubs at your school, coming in 2027. Get notified when the site goes live.";

export function launchHead(publicOrigin?: string) {
  const url = absoluteUrl(publicOrigin, "");
  return pageHead(publicOrigin, {
    bareTitle: true,
    title,
    description,
    path: "",
    // Tells search engines the site's name and which social accounts are ours.
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "WebSite", name: siteName, alternateName: "CGN", url },
        {
          "@type": "Organization",
          name: siteName,
          alternateName: "CGN",
          url,
          logo: absoluteUrl(publicOrigin, "/icon-512.png"),
          sameAs: cgnSocialAccounts.map((account) => account.url),
        },
      ],
    },
  });
}
