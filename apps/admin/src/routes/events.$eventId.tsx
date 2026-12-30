import { Link, createFileRoute } from "@tanstack/react-router";
import { CopyIdButton } from "../components/copy-id-button";
import { formatCount } from "../components/format-count";
import { adminTitle } from "../components/page-title";
import { Timestamp } from "../components/timestamp";
import {
  CatalogAuditPanel,
  CatalogNoticeView,
  StateBadge,
} from "../features/catalog/catalog-components";
import { getEventDetail } from "../features/catalog/catalog.functions";
import {
  DetailPanel,
  EventModerationForm,
  PeopleList,
  SchoolLink,
  UserText,
} from "../features/catalog/content-components";
import {
  eventState,
  hideCategoryLabels,
  optionLabel,
} from "../features/catalog/content-contracts";
import { validateCatalogDetailSearch } from "../features/catalog/contracts";
import {
  DetailFact,
  ReportsPanel,
} from "../features/moderation/moderation-components";

export const Route = createFileRoute("/events/$eventId")({
  validateSearch: validateCatalogDetailSearch,
  loaderDeps: ({ search }) => ({
    audit_after: search.audit_after,
    audit_before: search.audit_before,
  }),
  loader: ({ context, params, deps }) =>
    getEventDetail({
      data: {
        id: params.eventId,
        ...deps,
        include_reports:
          context.admin.status === "authenticated" &&
          context.admin.session.capabilities.includes("reports.read"),
      },
    }),
  staleTime: 0,
  head: ({ loaderData }) => ({
    meta: [{ title: adminTitle(loaderData?.event.title ?? "Event", "Events") }],
  }),
  component: EventDetailPage,
});

function EventDetailPage() {
  const { event, audit, reports, publicURL } = Route.useLoaderData();
  const search = Route.useSearch();
  const { admin } = Route.useRouteContext();
  const capabilities =
    admin.status === "authenticated" ? admin.session.capabilities : [];
  const { content } = event;
  const { tournament } = content;
  const state = eventState(event);

  return (
    <div className="page-stack detail-page">
      <header className="detail-header">
        <div>
          <Link className="back-link" to="/events">
            ← Events
          </Link>
          <h1>{event.title}</h1>
          <CopyIdButton entity="event" id={event.id} />
        </div>
        <StateBadge state={state} />
      </header>

      <CatalogNoticeView notice={search.notice} />

      <DetailPanel id="event-facts" title="Event information">
        <dl className="detail-facts">
          <DetailFact label="Created by">
            <PeopleList people={[event.creator]} />
          </DetailFact>
          <DetailFact label="Co-organizers">
            <PeopleList
              people={event.organizers.filter(
                (person) => person.role !== "creator",
              )}
            />
          </DetailFact>
          <DetailFact label="School">
            <SchoolLink school={event.school} />
          </DetailFact>
          <DetailFact label="Host">
            {content.host_team ? (
              <Link
                params={{ teamId: content.host_team.id }}
                to="/teams/$teamId"
              >
                {content.host_team.name}
              </Link>
            ) : content.host_club ? (
              <Link
                params={{ clubId: content.host_club.id }}
                to="/clubs/$clubId"
              >
                {content.host_club.name}
              </Link>
            ) : (
              "None"
            )}
          </DetailFact>
          <DetailFact label="Starts">
            <Timestamp value={event.starts_at} />
          </DetailFact>
          <DetailFact label="Ends">
            <Timestamp value={event.ends_at} />
          </DetailFact>
          <DetailFact label="Going">
            {formatCount(content.rsvp_yes_count)}
            {content.capacity ? ` of ${formatCount(content.capacity)}` : ""}
          </DetailFact>
          <DetailFact label="Maybe">
            {formatCount(event.maybe_count)}
          </DetailFact>
          <DetailFact label="Interested">
            {formatCount(content.interest_count)}
          </DetailFact>
          <DetailFact label="Visibility">
            {optionLabel(event.visibility)}
          </DetailFact>
          {event.cancelled_at ? (
            <DetailFact label="Cancelled">
              <Timestamp value={event.cancelled_at} />
            </DetailFact>
          ) : null}
          {event.hidden_at ? (
            <DetailFact label="Hidden">
              <Timestamp value={event.hidden_at} />
            </DetailFact>
          ) : null}
          {event.hidden_category ? (
            <DetailFact label="Hidden for">
              {hideCategoryLabels[event.hidden_category]}
            </DetailFact>
          ) : null}
          <DetailFact label="Created">
            <Timestamp value={event.created_at} />
          </DetailFact>
          <DetailFact label="Last changed">
            <Timestamp value={event.updated_at} />
          </DetailFact>
        </dl>
        {publicURL && state === "published" ? (
          <div className="related-actions">
            <a
              className="secondary-button"
              href={publicURL}
              rel="noreferrer"
              target="_blank"
            >
              View public page
            </a>
          </div>
        ) : null}
      </DetailPanel>

      <DetailPanel id="event-content" title="Public content">
        <dl className="detail-facts">
          <DetailFact label="Format">{optionLabel(content.format)}</DetailFact>
          {content.event_type ? (
            <DetailFact label="Type">
              {optionLabel(content.event_type)}
            </DetailFact>
          ) : null}
          {content.audience ? (
            <DetailFact label="Audience">
              {optionLabel(content.audience)}
            </DetailFact>
          ) : null}
          <DetailFact label="Games">
            {content.games.map((game) => game.name).join(", ") || "None"}
          </DetailFact>
          {content.location_name ? (
            <DetailFact label="Location">{content.location_name}</DetailFact>
          ) : null}
          {content.address ? (
            <DetailFact label="Address">{content.address}</DetailFact>
          ) : null}
          {content.online_url ? (
            <DetailFact label="Online link">{content.online_url}</DetailFact>
          ) : null}
          <DetailFact label="Cost">{optionLabel(content.cost)}</DetailFact>
          {content.payment_url ? (
            <DetailFact label="Payment link">{content.payment_url}</DetailFact>
          ) : null}
          <DetailFact label="Time zone">{content.timezone}</DetailFact>
          {content.recurrence_rule ? (
            <DetailFact label="Repeats">
              {optionLabel(content.recurrence_rule)}
            </DetailFact>
          ) : null}
        </dl>
        <UserText title="Description" value={content.description} />
        <UserText title="Payment note" value={content.payment_note} />
      </DetailPanel>

      {tournament ? (
        <DetailPanel id="event-tournament" title="Tournament">
          <dl className="detail-facts">
            <DetailFact label="Game">{tournament.game.name}</DetailFact>
            <DetailFact label="Status">
              {optionLabel(tournament.status)}
            </DetailFact>
            <DetailFact label="Entries">
              {formatCount(tournament.entry_count)}
              {tournament.entrant_cap
                ? ` of ${formatCount(tournament.entrant_cap)}`
                : ""}
            </DetailFact>
            {tournament.bracket_url ? (
              <DetailFact label="Bracket link">
                {tournament.bracket_url}
              </DetailFact>
            ) : null}
          </dl>
          <UserText title="Rules" value={tournament.rules} />
          <UserText title="Prizes" value={tournament.prizes} />
        </DetailPanel>
      ) : null}

      {reports ? (
        <ReportsPanel
          empty="Nobody has reported this event."
          reports={reports}
          title="Reports against this event"
        />
      ) : null}

      {capabilities.includes("events.manage") ? (
        <DetailPanel id="event-actions" title="Actions">
          <EventModerationForm event={event} />
        </DetailPanel>
      ) : null}

      {capabilities.includes("audit.read") ? (
        <CatalogAuditPanel
          audit={audit}
          path={`/events/${encodeURIComponent(event.id)}`}
          search={search}
        />
      ) : null}
    </div>
  );
}
