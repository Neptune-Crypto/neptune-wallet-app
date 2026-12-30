import { paidAddresses, recipientChoices, unknownRecipient } from "@/utils/recipient-choices";
import assert from "node:assert";
import test from "node:test";

const person = (aliasName: string, type = "contact") => ({
  aliasName,
  address: `nolgam1${aliasName.toLowerCase()}`,
  type,
  remark: "",
  createdTime: 0,
});
const known = [
  ...["Ann", "Bob", "Cleo", "Dan", "Eve"].map((name) => person(name)),
  person("Main", "owner"),
  person("Savings", "owner"),
];
const offered = (paid: string[], query: string) => {
  const { recent, contacts, accounts } = recipientChoices(known, paid, "nolgam1main", query);
  return [recent, contacts, accounts].map((people) => people.map((one) => one.aliasName));
};

test("Paid addresses keep their order and don't repeat", () => {
  const send = (...addresses: string[]) => ({
    batchOutput: addresses.map((toAddress) => ({ toAddress })),
  });
  assert.deepStrictEqual(paidAddresses([send("b", "a"), send("c"), send("a", "b")]), [
    "b",
    "a",
    "c",
  ]);
});

test("The last three people paid come first, and only once", () => {
  const paid = ["nolgam1unknown", "nolgam1dan", "nolgam1savings", "nolgam1ann", "nolgam1bob"];
  assert.deepStrictEqual(offered(paid, ""), [
    ["Dan", "Savings", "Ann"],
    ["Bob", "Cleo", "Eve"],
    [],
  ]);
});

test("The active account is offered in a search only", () => {
  assert.deepStrictEqual(offered([], ""), [[], ["Ann", "Bob", "Cleo", "Dan", "Eve"], ["Savings"]]);
  assert.deepStrictEqual(offered(["nolgam1main"], "")[0], []);
  assert.deepStrictEqual(offered([], "main"), [[], [], ["Main"]]);
});

test("A search has no recent people of its own", () => {
  assert.deepStrictEqual(offered(["nolgam1ann"], " an "), [[], ["Ann", "Dan"], []]);
  assert.deepStrictEqual(offered([], "zoe"), [[], [], []]);
});

test("Text nobody matches is a wrong address or an unknown name", () => {
  for (const text of ["nolgam1abc", "NECHM1ABC", "x".repeat(65)])
    assert.match(unknownRecipient(text), /valid address/);
  for (const text of ["bo", "Nina", "n1", "Dan 2"])
    assert.match(unknownRecipient(text), /this name/);
});
