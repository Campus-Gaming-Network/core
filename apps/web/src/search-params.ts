type RawSearch = Record<string, unknown>;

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
      ...validate(search),
    };
  };
}
