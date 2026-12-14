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
