import { searchList, searchShown } from "@/utils/list-search";
import assert from "node:assert";
import test from "node:test";

test("A search shows from eight entries on, and stays while it holds text", () => {
  assert.deepStrictEqual(
    [0, 7, 8, 20].map((total) => searchShown(total, "")),
    [false, false, true, true]
  );
  assert.strictEqual(searchShown(7, "bob"), true);
});

test("A search matches names, and addresses from four characters on", () => {
  const items = [
    { name: "Alice", address: "nolgam1xyz" },
    { name: "Bob", address: "nechm1alq" },
    { name: null, address: "nview1qqq" },
  ];
  const found = (query: string) =>
    searchList(items, (item) => item.name ?? "", query).map((item) => item.address);
  assert.deepStrictEqual(found("AL"), ["nolgam1xyz"]);
  assert.deepStrictEqual(found("alq"), []);
  assert.deepStrictEqual(found("1alq"), ["nechm1alq"]);
  assert.deepStrictEqual(found(" NVIEW1 "), ["nview1qqq"]);
  assert.deepStrictEqual(found("carol"), []);
  assert.deepStrictEqual(found("  ").length, 3);
});
