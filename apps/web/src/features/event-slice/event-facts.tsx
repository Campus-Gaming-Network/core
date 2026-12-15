import {
  Cog,
  Globe,
  GraduationCap,
  Presentation,
  School,
  Shield,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { StatusLabel, type TagTint } from "../../components/status-label.js";
import type { EventBrowseItemDTO } from "./contracts.js";
import { eventAudienceLabels, eventTypeLabels } from "./presentation.js";

type EventType = NonNullable<EventBrowseItemDTO["event_type"]>;
type EventAudience = NonNullable<EventBrowseItemDTO["audience"]>;

// The types whose tag carries an icon before its word. The word always
// carries the meaning; the icon only helps the eye find it.
const eventTypeIcons: Partial<Record<EventType, LucideIcon>> = {
  meeting: Presentation,
  tournament: Trophy,
  workshop: Cog,
};

// Every audience has an icon, so the eye can tell who may come at a glance.
export const eventAudienceIcons: Record<EventAudience, LucideIcon> = {
  open: Globe,
  collegiate: GraduationCap,
  campus: School,
  members: Shield,
};

// Each type has its own pale color, so a list of events can be scanned by
// kind. Audience tags stay gray, so the two never blur together.
const eventTypeTints: Record<Exclude<EventType, "other">, TagTint> = {
  game_night: "blue",
  lan: "teal",
  tournament: "brown",
  watch_party: "rose",
  tryout: "indigo",
  meeting: "slate",
  workshop: "plum",
};

/**
 * An event's type as a tag, with its icon when the type has one. "Other" says
 * nothing about the event, so it shows no tag.
 */
export function EventTypeTag({ type }: { type: EventType }) {
  if (type === "other") return null;
  const Icon = eventTypeIcons[type];
  return (
    <StatusLabel tint={eventTypeTints[type]}>
      {Icon ? <Icon aria-hidden="true" size={12} strokeWidth={2.25} /> : null}
      {eventTypeLabels[type]}
    </StatusLabel>
  );
}

function EventAudienceTag({ audience }: { audience: EventAudience }) {
  const Icon = eventAudienceIcons[audience];
  return (
    <StatusLabel>
      <Icon aria-hidden="true" size={12} strokeWidth={2.25} />
      {eventAudienceLabels[audience]}
    </StatusLabel>
  );
}

/**
 * An event's type, in its own color, and audience, in gray, as tags: they
 * are facts, not statuses. The format is left to the location line ("Online", or the place
 * then "+ online"), and the cost to the event page. A fact the event does not state is left out.
 */
export function EventFacts({
  event,
}: {
  event: Pick<EventBrowseItemDTO, "event_type" | "audience">;
}) {
  return (
    <>
      {event.event_type ? <EventTypeTag type={event.event_type} /> : null}
      {event.audience ? <EventAudienceTag audience={event.audience} /> : null}
    </>
  );
}
