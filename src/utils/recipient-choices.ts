import { Contact } from "@/database/types/contact";
import { searchList } from "./list-search";

const RECENT_COUNT = 3;

/** The addresses paid in the given sends, without repeats, in the order given. */
export function paidAddresses(sends: { batchOutput: { toAddress: string }[] }[]): string[] {
  return [...new Set(sends.flatMap((send) => send.batchOutput.map((item) => item.toAddress)))];
}

export interface RecipientChoices {
  /** Who was paid last, newest first. Empty during a search. */
  recent: Contact[];
  contacts: Contact[];
  accounts: Contact[];
}

/**
 * Who the recipient field offers for what is typed in it. The active account is
 * only offered in a search, as paying it is rarely meant.
 */
export function recipientChoices(
  known: Contact[],
  paid: string[],
  activeAddress: string | undefined,
  query: string
): RecipientChoices {
  const searching = query.trim() !== "";
  const isActive = (contact: Contact) =>
    contact.type === "owner" && contact.address === activeAddress;
  const found = searchList(known, (contact) => contact.aliasName, query).filter(
    (contact) => searching || !isActive(contact)
  );
  const recent = searching
    ? []
    : paid
        .flatMap((address) => found.find((contact) => contact.address === address) ?? [])
        .slice(0, RECENT_COUNT);
  const rest = found.filter((contact) => !recent.includes(contact));
  return {
    recent,
    contacts: rest.filter((contact) => contact.type !== "owner"),
    accounts: rest.filter((contact) => contact.type === "owner"),
  };
}

/** Why text that is no address was refused: a name nobody has, or a wrong address. */
export function unknownRecipient(text: string): string {
  // Every address starts with "n", a few letters and a "1", and is long.
  const likeAddress = /^n[a-z]+1/i.test(text) || text.length > 64;
  return likeAddress ? "Not a valid address for this network." : "No contact has this name.";
}
