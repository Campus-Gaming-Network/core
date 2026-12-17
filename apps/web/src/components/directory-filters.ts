export type AppliedFilter = {
  key: string;
  name: string;
  value: string;
  label: string;
};

export type FilterChip = {
  key: string;
  text: string;
  search: Record<string, string>;
};

/**
 * One chip per applied filter. Each chip's search keeps every other filter
 * and carries no page cursor, so removing a filter starts from page one.
 */
/**
 * A filter as a chip or an empty list names it. A keyword shows as its quoted
 * text, which already says what it is.
 */
export function filterText(filter: AppliedFilter): string {
  return filter.key === "q" ? filter.label : `${filter.name}: ${filter.label}`;
}

export function activeFilterChips(filters: AppliedFilter[]): FilterChip[] {
  return filters.map((filter) => ({
    key: filter.key,
    text: filterText(filter),
    search: Object.fromEntries(
      filters
        .filter((other) => other.key !== filter.key)
        .map((other) => [other.key, other.value]),
    ),
  }));
}

/**
 * The chip to offer first when nothing matches. `restrictiveOrder` lists
 * filter keys from the one that narrows results most to the one that narrows
 * them least; chips for keys it omits come last.
 */
export function mostRestrictiveChip(
  chips: FilterChip[],
  restrictiveOrder: string[],
): FilterChip | undefined {
  const rank = (chip: FilterChip) => {
    const index = restrictiveOrder.indexOf(chip.key);
    return index === -1 ? restrictiveOrder.length : index;
  };
  let narrowest: FilterChip | undefined;
  for (const chip of chips)
    if (!narrowest || rank(chip) < rank(narrowest)) narrowest = chip;
  return narrowest;
}

/**
 * The query a filter form submits: every named field with a value. Fields
 * left on their "all" option are empty and drop out, and no page cursor is
 * ever a form field, so applying a filter starts from the first page.
 */
export function filterFormSearch(
  entries: Iterable<[string, FormDataEntryValue]>,
): Record<string, string> {
  const search: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (typeof value === "string" && value.trim() !== "") search[name] = value;
  }
  return search;
}

/** "1 team", "48 teams", or "100+ teams" when the API stopped counting. */
export function resultCount(
  count: number,
  noun: string,
  capped = false,
): string {
  return `${count.toLocaleString("en-US")}${capped ? "+" : ""} ${noun}${count === 1 && !capped ? "" : "s"}`;
}

/**
 * `within` names the tab the results are on. A tab's own filter is not
 * counted, so the tab is named to account for it.
 */
export function resultsAnnouncement(
  count: number,
  noun: string,
  filterCount: number,
  capped = false,
  within?: string,
): string {
  const found = `${resultCount(count, noun, capped)} found${within ? ` in ${within}` : ""}`;
  if (filterCount === 0) return `${found}.`;
  return `${found} with ${filterCount} filter${filterCount === 1 ? "" : "s"} applied.`;
}
