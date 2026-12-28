// The first length at which a list no longer fits the window at its default size.
const SEARCH_FROM = 8;

/**
 * Whether a list of `total` entries is long enough for a search field. One in
 * use stays, as without it the list could not be shown whole again.
 */
export function searchShown(total: number, query: string) {
  return total >= SEARCH_FROM || query !== "";
}

/** The items whose name or address contains the query, in any case. */
export function searchList<T extends { address: string }>(
  items: T[],
  name: (item: T) => string,
  query: string
): T[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return items;
  return items.filter((item) =>
    [name(item), item.address].some((text) => text.toLowerCase().includes(needle))
  );
}
