import { amountWithinLimit, exceedsCoinLimit } from "@/utils/coin-limit";
import assert from "node:assert";
import test from "node:test";

const needed = { coins: 37, limit: 10, limit_total: "2450.3" };

test("A send exceeds the limit only with too many coins", () => {
  assert.strictEqual(exceedsCoinLimit(needed, "4000.3"), true);
  assert.strictEqual(exceedsCoinLimit({ ...needed, coins: 10 }, "2450.3"), false);
});

test("An answer for an earlier total does not warn about one that fits", () => {
  assert.strictEqual(exceedsCoinLimit(needed, "2450.3"), false);
  assert.strictEqual(exceedsCoinLimit({ ...needed, coins: 3 }, "4000.3"), false);
});

test("The amount within the limit leaves room for the fee", () => {
  assert.strictEqual(amountWithinLimit(needed, "0.3"), "2450");
  assert.strictEqual(
    amountWithinLimit({ ...needed, limit_total: "2450.38999999" }, "0.3"),
    "2450.0899"
  );
});

test("There is no amount when the fee takes it all", () => {
  assert.strictEqual(amountWithinLimit({ ...needed, limit_total: "0.3" }, "0.3"), undefined);
  assert.strictEqual(amountWithinLimit({ ...needed, limit_total: "0.30001" }, "0.3"), undefined);
});
