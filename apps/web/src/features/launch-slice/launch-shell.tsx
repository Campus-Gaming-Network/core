import { Link, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BrandMark } from "../../components/brand-mark";
import { SiteSocialLinks } from "../../components/site-social-links";

/**
 * The site's header and footer without links to pages that are not open yet.
 * The launch page carries its own logo, so it has no header.
 */
export function LaunchShell({ children }: { children: ReactNode }) {
  const onLaunchPage = useLocation({
    select: ({ pathname }) => pathname === "/",
  });
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      {onLaunchPage ? null : (
        <header className="site-header">
          <Link aria-label="Campus Gaming Network" className="brand" to="/">
            <BrandMark className="brand-mark" />
            <span className="brand-name">CGN</span>
          </Link>
        </header>
      )}
      <div id="main-content" tabIndex={-1}>
        {children}
      </div>
      <footer className="site-footer">
        <div className="site-footer__inner">
          <span className="site-footer__brand">
            <BrandMark className="brand-mark" />
            Campus Gaming Network
          </span>
          <nav aria-label="Footer">
            <ul>
              <li>
                <Link to="/privacy">Privacy</Link>
              </li>
              <li>
                <a href="https://www.igdb.com/" rel="noreferrer">
                  Game covers from IGDB.com
                </a>
              </li>
            </ul>
          </nav>
          <SiteSocialLinks />
        </div>
      </footer>
    </>
  );
}
