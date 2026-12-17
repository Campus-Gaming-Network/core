// A leading title is part of the name a person typed, not what they go by.
const titles = new Set(["dr", "prof", "mr", "mrs", "ms", "mx", "coach", "rev"]);

/**
 * The word to greet a person by: the first word of their name, skipping a
 * leading title ("Dr. Ruth Okafor" is "Ruth"). A name that is only a title
 * keeps it.
 */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? "";
  if (words.length > 1 && titles.has(first.replace(/\.$/, "").toLowerCase()))
    return words[1] ?? first;
  return first;
}
