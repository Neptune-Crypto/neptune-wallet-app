import { Contact } from "@/database/types/contact";
import { describeRecipients } from "@/utils/contact-name";
import assert from "node:assert";
import test from "node:test";

const contact = (aliasName: string, address: string, type?: string) =>
  ({ aliasName, address, type }) as Contact;

const contacts = [
  contact("Alice", "nolgam1alice"),
  contact("Bob", "nolgam1bob"),
  contact("Savings", "nolgam1own", "owner"),
];
const UNKNOWN = "nolgam1q7xw2" + "a".repeat(3000) + "tky83j80vsdv";

test("A sole recipient is shown by name, or else by address", () => {
  const sole = (address: string) => describeRecipients(contacts, [address]);
  assert.strictEqual(sole("nolgam1alice"), "Alice");
  assert.strictEqual(sole("nolgam1own"), "Savings (my account)");
  assert.strictEqual(sole(` ${UNKNOWN} `), "nolgam1q7xw2…tky83j80vsdv");
});

test("Among several recipients, those without a name are counted", () => {
  const several = (...addresses: string[]) => describeRecipients(contacts, addresses);
  assert.strictEqual(several(UNKNOWN, "nolgam1x"), "2 addresses");
  assert.strictEqual(several(UNKNOWN, "nolgam1bob"), "Bob and 1 address");
  assert.strictEqual(several("nolgam1alice", "nolgam1bob"), "Alice and Bob");
  assert.strictEqual(several("nolgam1alice", UNKNOWN, "nolgam1bob"), "Alice and 2 others");
});
