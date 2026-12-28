// The first length at which a list no longer fits the window at its default size.
const SEARCH_FROM = 8;

/**
 * Whether a list of `total` entries is long enough for a search field. One in
 * use stays, as without it the list could not be shown whole again.
 */
export function searchShown(total: number, query: string) {
  return total >= SEARCH_FROM || query !== "";
}

// Addresses run to thousands of characters, so two or three would match by chance.
const ADDRESS_QUERY_FROM = 4;

/**
 * The items whose name contains the query, in any case, or whose address does if
 * the query is long enough.
 */
export function searchList<T extends { address: string }>(
  items: T[],
  name: (item: T) => string,
  query: string
): T[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return items;
  const inAddresses = needle.length >= ADDRESS_QUERY_FROM;
  return items.filter(
    (item) =>
      name(item).toLowerCase().includes(needle) ||
      (inAddresses && item.address.toLowerCase().includes(needle))
  );
}
