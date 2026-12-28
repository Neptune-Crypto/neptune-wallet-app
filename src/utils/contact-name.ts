import { Contact } from "@/database/types/contact";
import { shorten } from "@/utils/format";

// Resolve an address to its human name: a saved contact's alias, or — for the
// wallet's own addresses (type "owner") — the account name marked as such.
// Purely a lookup against the user's local contact list, so it can't be spoofed
// by the sender of an address. Returns undefined for unknown addresses.
export function contactDisplayName(contacts: Contact[], address?: string): string | undefined {
  if (!address) return undefined;
  const trimmed = address.trim();
  if (!trimmed) return undefined;
  const contact = contacts.find((c) => c.address === trimmed);
  if (!contact) return undefined;
  return contact.type === "owner" ? `${contact.aliasName} (my account)` : contact.aliasName;
}

/**
 * Names the recipients of a transaction in a few words: "Alice", "Alice and
 * Bob", "Alice and 2 others". A sole recipient without a saved name is shown by
 * its shortened address; among several they are counted: "2 addresses", "Alice
 * and 1 address".
 */
export function describeRecipients(contacts: Contact[], addresses: string[]): string {
  if (addresses.length === 1) {
    return contactDisplayName(contacts, addresses[0]) ?? shorten(addresses[0].trim());
  }
  const names: string[] = [];
  let unnamed = 0;
  for (const address of addresses) {
    const name = contactDisplayName(contacts, address);
    if (name) names.push(name);
    else unnamed += 1;
  }
  const addressCount = `${unnamed} ${unnamed === 1 ? "address" : "addresses"}`;
  if (names.length === 0) return addressCount;
  if (names.length === 1) return unnamed === 0 ? names[0] : `${names[0]} and ${addressCount}`;
  if (names.length === 2 && unnamed === 0) return `${names[0]} and ${names[1]}`;
  const others = names.length - 1 + unnamed;
  return `${names[0]} and ${others} others`;
}

/** Up to two initials for an avatar: "Alice Lindqvist" gives "AL", "Bob" gives "B". */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word));
  return words
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");
}
