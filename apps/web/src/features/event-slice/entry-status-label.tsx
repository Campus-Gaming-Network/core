import { StatusLabel } from "../../components/status-label";
import type { EventBrowseItemDTO } from "./contracts.js";

/** The viewer's own tournament entry on an event row, or nothing. */
export function EntryStatusLabel({
  status,
}: {
  status: EventBrowseItemDTO["viewer_entry_status"];
}) {
  if (!status) return null;
  return status === "registered" ? (
    <StatusLabel tone="mint">Registered</StatusLabel>
  ) : (
    <StatusLabel tone="warning">Requested</StatusLabel>
  );
}
