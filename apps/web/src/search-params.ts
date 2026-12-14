type RawSearch = Record<string, unknown>;

/** The API rejects NUL in a query, so it counts as a value the page rejects. */
function hasNUL(value: unknown): boolean {
  return Array.isArray(value)
    ? value.some(hasNUL)
    : typeof value === "string" && value.includes("\0");
}

/**
 * A route's `validateSearch` that really drops the values it rejects.
 *
 * The router spreads a validator's result over the raw query, so a key the
 * validator leaves out keeps its raw value and reaches the loader. This sets
 * each of the route's own keys that was not returned to `undefined`. Other
 * keys pass through, so a campaign link keeps its `utm_` tags.
 *
 * Call it outside the route's options: inside them, TypeScript infers `{}` for
 * the route's search.
 */
export function ownedSearch<Search extends object>(
  validate: (search: RawSearch) => Search,
  keys: Record<keyof Search, true>,
): (search: RawSearch) => Search {
  return (search) => {
    const owned = Object.keys(keys).filter((key) => key in search);
    return {
      ...Object.fromEntries(owned.map((key) => [key, undefined])),
      ...validate(
        Object.fromEntries(
          Object.entries(search).filter(([, value]) => !hasNUL(value)),
        ),
      ),
    };
  };
}
