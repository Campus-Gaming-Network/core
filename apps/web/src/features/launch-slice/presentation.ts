import { pageHead, siteName } from "../../components/public-page-head.js";

export function launchHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    bareTitle: true,
    title: siteName,
    description: `${siteName} is coming in 2027. Get notified when the site goes live.`,
    path: "",
  });
}
