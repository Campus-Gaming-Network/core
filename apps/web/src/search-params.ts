type RawSearch = Record<string, unknown>;

/**
 * Reads every query value as text; a repeated key becomes an array.
 *
 * The router's default reads `?q=2048` as a number and `?q=true` as a
 * boolean, which a validator expecting text then rejects.
 */
export function parseTextSearch(query: string): RawSearch {
  const params = new URLSearchParams(query);
  return Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key);
      return [key, values.length > 1 ? values : values[0]];
    }),
  );
}

/**
 * Writes a search as `parseTextSearch` reads it. The server redirects to the
 * URL this builds, so the two must agree.
 */
export function stringifyTextSearch(search: RawSearch): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) params.append(key, String(item));
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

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
