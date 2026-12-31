import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { DataTable, dataColumn } from "../../components/data-table";
import { formatCount } from "../../components/format-count";
import { Timestamp } from "../../components/timestamp";
import { UserLink } from "../../components/user-link";
import { FieldError } from "../moderation/moderation-components";
import { CommandForm, StateBadge } from "./catalog-components";
import type { CatalogFieldErrors } from "./contracts";
import {
  eventState,
  hideCategoryLabels,
  peopleTold,
  teamState,
  type AdminEvent,
  type AdminTeam,
  type EventSummary,
  type TeamSummary,
} from "./content-contracts";

const eventColumns = [
  dataColumn<EventSummary>({
    id: "title",
    header: "Event",
    sortValue: (row) => row.title,
    cell: (row) => (
      <Link
        className="data-table__primary"
        params={{ eventId: row.id }}
        to="/events/$eventId"
      >
        {row.title}
      </Link>
    ),
  }),
  dataColumn<EventSummary>({
    id: "school",
    header: "School",
    sortValue: (row) => row.school.name,
    cell: (row) => <SchoolLink school={row.school} />,
  }),
  dataColumn<EventSummary>({
    id: "creator",
    header: "Created by",
    sortValue: (row) => row.creator.name,
    cell: (row) => (
      <UserLink name={row.creator.name} userId={row.creator.user_id} />
    ),
  }),
  dataColumn<EventSummary>({
    id: "starts_at",
    header: "Starts",
    sortValue: (row) => Date.parse(row.starts_at),
    cell: (row) => <Timestamp value={row.starts_at} />,
  }),
  dataColumn<EventSummary>({
    id: "open_reports",
    header: "Open reports",
    sortValue: (row) => row.open_reports,
    cell: (row) => formatCount(row.open_reports),
  }),
  dataColumn<EventSummary>({
    id: "state",
    header: "State",
    sortValue: eventState,
    cell: (row) => <StateBadge state={eventState(row)} />,
  }),
];

const teamColumns = [
  dataColumn<TeamSummary>({
    id: "name",
    header: "Team",
    sortValue: (row) => row.name,
    cell: (row) => (
      <Link
        className="data-table__primary"
        params={{ teamId: row.id }}
        to="/teams/$teamId"
      >
        {row.name}
      </Link>
    ),
  }),
  dataColumn<TeamSummary>({
    id: "school",
    header: "School",
    sortValue: (row) => row.school?.name ?? "None",
    cell: (row) => (row.school ? <SchoolLink school={row.school} /> : "None"),
  }),
  dataColumn<TeamSummary>({
    id: "owner",
    header: "Owner",
    sortValue: (row) => row.owner.name,
    cell: (row) => (
      <UserLink name={row.owner.name} userId={row.owner.user_id} />
    ),
  }),
  dataColumn<TeamSummary>({
    id: "members",
    header: "Members",
    sortValue: (row) => row.member_count,
    cell: (row) => formatCount(row.member_count),
  }),
  dataColumn<TeamSummary>({
    id: "open_reports",
    header: "Open reports",
    sortValue: (row) => row.open_reports,
    cell: (row) => formatCount(row.open_reports),
  }),
  dataColumn<TeamSummary>({
    id: "state",
    header: "State",
    sortValue: teamState,
    cell: (row) => <StateBadge state={teamState(row)} />,
  }),
];

export function EventsTable({
  events,
  label,
}: {
  events: EventSummary[];
  label: string;
}) {
  return (
    <DataTable
      columns={eventColumns}
      data={events}
      getRowId={(event) => event.id}
      label={label}
      rowHeader="title"
    />
  );
}

export function TeamsTable({
  teams,
  label,
}: {
  teams: TeamSummary[];
  label: string;
}) {
  return (
    <DataTable
      columns={teamColumns}
      data={teams}
      getRowId={(team) => team.id}
      label={label}
      rowHeader="name"
    />
  );
}

export function SchoolLink({
  school,
}: {
  school: { id: string; name: string };
}) {
  return (
    <Link
      className="entity-link"
      params={{ schoolId: school.id }}
      to="/schools/$schoolId"
    >
      {school.name}
    </Link>
  );
}

/** Text a user typed, as plain text. Nothing shows for an empty value. */
export function UserText({ title, value }: { title: string; value: string }) {
  if (!value) return null;
  return (
    <div className="stored-content">
      <h3>{title}</h3>
      <p>{value}</p>
    </div>
  );
}

export function DetailPanel({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="detail-panel" aria-labelledby={id}>
      <div className="panel-heading">
        <div>
          <h2 id={id}>{title}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}

/** Names of people, each linked, with an account that is not active marked. */
export function PeopleList({
  people,
}: {
  people: { user_id: string; name: string; account_status: string }[];
}) {
  if (!people.length) return "None";
  return people.map((person, index) => (
    <span key={person.user_id}>
      {index ? ", " : null}
      <UserLink name={person.name} userId={person.user_id} />
      {person.account_status === "active"
        ? null
        : ` (${person.account_status})`}
    </span>
  ));
}

function CategoryField({ errors }: { errors: CatalogFieldErrors }) {
  return (
    <label>
      Category
      <select
        aria-describedby={
          errors.category?.length ? "category-error" : undefined
        }
        aria-invalid={errors.category?.length ? true : undefined}
        defaultValue=""
        name="category"
        required
      >
        <option disabled value="">
          Choose a category
        </option>
        {Object.entries(hideCategoryLabels).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <FieldError id="category-error" messages={errors.category} />
    </label>
  );
}

function LaterDatesField({
  verb,
  count,
  told,
}: {
  verb: string;
  count: number;
  told?: number;
}) {
  if (!count) return null;
  return (
    <label className="checkbox-field">
      <input name="later_dates" type="checkbox" />
      {count === 1
        ? `Also ${verb} the later date in this series`
        : `Also ${verb} the ${formatCount(count)} later dates in this series`}
      {told === undefined ? null : `, telling ${peopleTold(told)} in all`}
    </label>
  );
}

const ownerDeleted = (
  <p className="field-help">
    This cannot be restored because its owner&apos;s account has been deleted.
  </p>
);

export function EventModerationForm({ event }: { event: AdminEvent }) {
  const form = {
    expectedUpdatedAt: event.updated_at,
    id: event.id,
    returnPath: `/events/${encodeURIComponent(event.id)}`,
  };
  if (event.hidden_at) {
    if (event.creator.account_status === "deleted") return ownerDeleted;
    return (
      <CommandForm
        {...form}
        command="event.unhide"
        submitLabel="Restore event"
        title="Restore event"
      >
        <LaterDatesField count={event.later_dates} verb="restore" />
      </CommandForm>
    );
  }
  return (
    <CommandForm
      {...form}
      command="event.hide"
      confirmLabel={`I understand the event leaves the public site now and ${peopleTold(event.people_told)} will be told.`}
      submitLabel="Hide event"
      title="Hide event"
    >
      {(errors) => (
        <>
          <CategoryField errors={errors} />
          <LaterDatesField
            count={event.later_dates}
            told={event.people_told_with_later_dates}
            verb="hide"
          />
        </>
      )}
    </CommandForm>
  );
}

/** Nothing for a team its owner deleted, which can be neither. */
export function TeamModerationForm({ team }: { team: AdminTeam }) {
  const form = {
    expectedUpdatedAt: team.updated_at,
    id: team.id,
    returnPath: `/teams/${encodeURIComponent(team.id)}`,
  };
  if (team.hidden_at) {
    if (team.owner.account_status === "deleted") return ownerDeleted;
    return (
      <CommandForm
        {...form}
        command="team.unhide"
        submitLabel="Restore team"
        title="Restore team"
      />
    );
  }
  return (
    <CommandForm
      {...form}
      command="team.hide"
      confirmLabel={`I understand the team leaves the public site now and ${peopleTold(team.people_told)} will be told.`}
      submitLabel="Hide team"
      title="Hide team"
    >
      {(errors) => <CategoryField errors={errors} />}
    </CommandForm>
  );
}
