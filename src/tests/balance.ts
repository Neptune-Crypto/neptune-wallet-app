import { balanceParts } from "@/utils/balance";
import assert from "node:assert";
import test from "node:test";

test("Balance parts add up to the total", () => {
  assert.deepStrictEqual(
    balanceParts({
      spendable_balance: "4433.5500",
      pending_change: "310.2000",
      total_balance: "5243.7500",
    }),
    { total: "5243.75", available: "4433.55", awaiting: "310.2", locked: "500" }
  );
});

test("Balance parts keep precision beyond what a float holds", () => {
  const parts = balanceParts({
    spendable_balance: "9007199254740993.0001",
    pending_change: "0.0001",
    total_balance: "9007199254740994.0003",
  });
  assert.strictEqual(parts.locked, "1.0001");
});

test("Balance parts are zero for a missing or unreadable balance", () => {
  const zero = { total: "0", available: "0", awaiting: "0", locked: "0" };
  assert.deepStrictEqual(balanceParts(undefined), zero);
  assert.deepStrictEqual(
    balanceParts({ spendable_balance: "", pending_change: "x", total_balance: "" }),
    zero
  );
});

test("Locked is never negative", () => {
  const parts = balanceParts({
    spendable_balance: "10",
    pending_change: "5",
    total_balance: "12",
  });
  assert.strictEqual(parts.locked, "0");
});
