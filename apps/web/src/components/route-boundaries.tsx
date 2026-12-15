import { Link, useLocation, useParams } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { siteName } from "./public-page-head.js";
import { slugSearchWords } from "./slug-search.js";
import { Surface } from "./surface.js";

type RoutePendingProps = {
  message?: string;
};

type RouteErrorViewProps = {
  heading?: string;
  showNavigation?: boolean;
  /** The document title, before the site name. */
  title?: string;
};

// Placeholders shaped like the redesigned pages (heading, filter row, compact
// directory rows) so any route can fall back to them. The message stays in the
// live region for screen readers; the placeholders are decorative.
export function RoutePending({ message = "Loading page…" }: RoutePendingProps) {
  return (
    <main className="route-pending" aria-busy="true" aria-live="polite">
      <h1 className="visually-hidden">{message}</h1>
      <div className="route-pending__shapes" aria-hidden="true">
        <div className="route-pending__bar route-pending__bar--title" />
        <div className="route-pending__filters">
          <div className="route-pending__bar route-pending__bar--field" />
          <div className="route-pending__bar route-pending__bar--field" />
          <div className="route-pending__bar route-pending__bar--button" />
        </div>
        <div className="route-pending__list">
          {[0, 1, 2, 3].map((row) => (
            <div className="route-pending__row" key={row}>
              <div className="route-pending__bar route-pending__bar--tile" />
              <div className="route-pending__lines">
                <div className="route-pending__bar route-pending__bar--name" />
                <div className="route-pending__bar route-pending__bar--detail" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}

export function DefaultPending() {
  return <RoutePending />;
}

/**
 * The page a route shows when its loader or render throws. "Try again" loads
 * the same URL as a whole new document rather than refetching in place: a
 * tab left open across a release runs the old build's code, and a refetch
 * would hand that code the new server's data and fail the same way. A full
 * load brings in the current build, and as a plain link it works without
 * JavaScript too.
 */
export function RouteErrorView({
  heading = "We could not load this page.",
  showNavigation = true,
  title = "Something went wrong",
}: RouteErrorViewProps) {
  const href = useLocation({ select: (location) => location.href });
  const [offline, setOffline] = useState(false);

  // Read after hydration so the server and first client render agree.
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return (
    <main className="route-state">
      <Surface variant="empty" className="route-state__panel" role="alert">
        <title>{`${title} | ${siteName}`}</title>
        <meta name="robots" content="noindex,nofollow" />
        <h1>{heading}</h1>
        {offline ? <p>You appear to be offline.</p> : null}
        <div className="actions">
          <a className="button button--primary" href={href}>
            Try again
          </a>
          {showNavigation ? (
            <>
              <Link className="button button--secondary" to="/">
                Go home
              </Link>
              <Link to="/support">Contact support</Link>
            </>
          ) : null}
        </div>
      </Surface>
    </main>
  );
}

// A list whose API request failed, kept distinct from an empty result so an
// outage never reads as "nothing here". Retrying reloads the same URL, so it
// also works without JavaScript.
export function ListUnavailable({ heading }: { heading: string }) {
  const href = useLocation({ select: (location) => location.href });

  return (
    <Surface variant="empty" role="alert">
      <h2>{heading}</h2>
      <div className="actions">
        <a className="button button--primary" href={href}>
          Try again
        </a>
        <Link to="/support">Contact support</Link>
      </div>
    </Surface>
  );
}

export function DefaultError() {
  return <RouteErrorView />;
}

type NotFoundViewProps = {
  heading: string;
  title?: string;
  actions: ReactNode;
};

// The page for a URL that matched no record. The site shell stays around it
// and the response is a 404, so this only adds the document head, the words,
// and the next steps.
function NotFoundView({
  actions,
  heading,
  title: pageTitle = "Page not found",
}: NotFoundViewProps) {
  const title = `${pageTitle} | ${siteName}`;

  return (
    <main className="route-state">
      <Surface variant="empty" className="route-state__panel">
        <title>{title}</title>
        <meta name="description" content={heading} />
        <meta name="robots" content="noindex,nofollow" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={siteName} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={heading} />
        <meta name="twitter:card" content="summary" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={heading} />
        <h1>{heading}</h1>
        <div className="actions">{actions}</div>
      </Surface>
    </main>
  );
}

export function DefaultNotFound() {
  return (
    <NotFoundView
      heading="We could not find that page."
      actions={
        <>
          <Link className="button button--primary" to="/">
            Go home
          </Link>
          <Link className="button button--secondary" to="/events">
            Browse events
          </Link>
          <Link to="/schools">Browse schools</Link>
          <Link to="/teams">Browse teams</Link>
        </>
      }
    />
  );
}

// A club, event, team, or school address that matched nothing. The slug comes from
// the URL, so a school link carries its words into the school search.
export function RecordNotFound({
  kind,
}: {
  kind: "club" | "event" | "school" | "team";
}) {
  const slug = useParams({
    strict: false,
    select: (params) => (typeof params.slug === "string" ? params.slug : ""),
  });
  const q = slugSearchWords(slug);

  if (kind === "event") {
    return (
      <NotFoundView
        title="Event not found"
        heading="We could not find that event."
        actions={
          <>
            <Link className="button button--primary" to="/events">
              Browse events
            </Link>
            <Link className="button button--secondary" to="/">
              Go home
            </Link>
          </>
        }
      />
    );
  }

  if (kind === "club") {
    return (
      <NotFoundView
        title="Club not found"
        heading="We could not find that club."
        actions={
          <>
            <Link className="button button--primary" to="/schools">
              Browse schools
            </Link>
            <Link className="button button--secondary" to="/">
              Go home
            </Link>
          </>
        }
      />
    );
  }

  if (kind === "team") {
    return (
      <NotFoundView
        title="Team not found"
        heading="We could not find that team."
        actions={
          <>
            <Link className="button button--primary" to="/teams">
              Browse teams
            </Link>
            <Link className="button button--secondary" to="/">
              Go home
            </Link>
          </>
        }
      />
    );
  }

  return (
    <NotFoundView
      title="School not found"
      heading="We could not find that school."
      actions={
        <>
          <Link
            className="button button--primary"
            to="/schools"
            search={q ? { q } : {}}
          >
            {q ? `Search schools for "${q}"` : "Browse schools"}
          </Link>
          <Link className="button button--secondary" to="/">
            Go home
          </Link>
        </>
      }
    />
  );
}
