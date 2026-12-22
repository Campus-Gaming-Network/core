import { pageHead, siteName } from "../../components/public-page-head.js";

export function launchHead(publicOrigin?: string) {
  return pageHead(publicOrigin, {
    bareTitle: true,
    title: siteName,
    description: `Get notified when ${siteName} goes live.`,
    path: "",
  });
}
