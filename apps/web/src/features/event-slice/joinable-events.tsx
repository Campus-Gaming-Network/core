import { Link } from "@tanstack/react-router";
import { ButtonLink } from "../../components/button-link";
import { usStateName } from "../school-slice/us-states";

/**
 * Where an empty school or campus list sends a visitor: online events anyone
 * can join, then events at schools in the same state when the state is
 * known. Hosting comes last, since most visitors come to join.
 */
export function JoinableEventActions({
  state,
  showOnline = true,
}: {
  state?: string;
  showOnline?: boolean;
}) {
  return (
    <div className="actions">
      {showOnline ? (
        <ButtonLink
          variant="primary"
          to="/events"
          search={{ scope: "online", format: "online", audience: "open" }}
        >
          Online events open to everyone
        </ButtonLink>
      ) : null}
      {state ? (
        <ButtonLink
          variant={showOnline ? "secondary" : "primary"}
          to="/events"
          search={{ state }}
        >
          Events in {usStateName(state)}
        </ButtonLink>
      ) : null}
      <Link className="link" to="/events/new">
        Create an event
      </Link>
    </div>
  );
}
