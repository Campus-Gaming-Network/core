import { Link } from "@tanstack/react-router";
import { ButtonLink } from "../../components/button-link";
import {
  DirectoryRow,
  directoryRowClassName,
} from "../../components/directory-row";
import { SchoolMark } from "../../components/school-mark";
import { StatusLabel } from "../../components/status-label";
import { Surface } from "../../components/surface";
import type { YourClubClaimDTO, YourClubDTO } from "./contracts";

const roleLabels = { owner: "Owner", editor: "Editor", member: "Member" };

const claimKindLabels = {
  claim: "Claim to manage",
  request: "Request to add",
};

const claimStatuses = {
  pending: { label: "In review", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Not approved", tone: "neutral" },
} as const;

/**
 * The clubs the viewer is in, then the clubs they asked to add or manage.
 * A request or claim stays listed after review, with its outcome, and links
 * to its club once the club is listed.
 */
export function YourClubs({
  claims,
  clubs,
}: {
  claims: YourClubClaimDTO[];
  clubs: YourClubDTO[];
}) {
  if (clubs.length === 0 && claims.length === 0) {
    return (
      <Surface as="div" variant="empty">
        <p>No clubs yet.</p>
        <ButtonLink to="/clubs" variant="secondary">
          Find clubs
        </ButtonLink>
      </Surface>
    );
  }
  return (
    <>
      {clubs.length > 0 ? (
        <section aria-labelledby="your-clubs-list">
          <h2 id="your-clubs-list">Clubs</h2>
          <div className="list list--panel">
            {clubs.map((club) => (
              <Link
                className={directoryRowClassName}
                key={club.id}
                params={{ slug: club.slug }}
                to="/clubs/$slug"
              >
                <DirectoryRow
                  detail={roleLabels[club.viewer_role]}
                  identity={
                    <SchoolMark
                      name={club.school.name}
                      size={44}
                      slug={club.school.slug}
                    />
                  }
                  meta={[club.school.name]}
                  name={club.name}
                />
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      {claims.length > 0 ? (
        <section aria-labelledby="your-club-claims">
          <h2 id="your-club-claims">Requests and claims</h2>
          <div className="list list--panel">
            {claims.map((claim) => {
              const status = claimStatuses[claim.status];
              const row = (
                <DirectoryRow
                  detail={claimKindLabels[claim.kind]}
                  identity={
                    <SchoolMark
                      name={claim.school.name}
                      size={44}
                      slug={claim.school.slug}
                    />
                  }
                  meta={[
                    claim.school.name,
                    claim.review_note
                      ? `Reason: ${claim.review_note}`
                      : undefined,
                  ]}
                  name={claim.club?.name ?? claim.name}
                  status={
                    <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
                  }
                />
              );
              return claim.club ? (
                <Link
                  className={directoryRowClassName}
                  key={claim.id}
                  params={{ slug: claim.club.slug }}
                  to="/clubs/$slug"
                >
                  {row}
                </Link>
              ) : (
                <div className={directoryRowClassName} key={claim.id}>
                  {row}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </>
  );
}
