import { currentRate, formatFiat, formatRate } from "@/utils/fiat";
import assert from "node:assert";
import test from "node:test";

test("Cents show below 100, whole figures from there", () => {
  assert.strictEqual(formatFiat("100", 0.1217, "EUR"), "≈ 12.17 EUR");
  assert.strictEqual(formatFiat("5243.7519", 0.1217, "EUR"), "≈ 638 EUR");
  assert.strictEqual(formatFiat("99.994", 1, "EUR"), "≈ 99.99 EUR");
  assert.strictEqual(formatFiat("99.996", 1, "EUR"), "≈ 100 EUR");
  assert.strictEqual(formatFiat("100.496", 1, "EUR"), "≈ 100 EUR");
  assert.strictEqual(formatFiat("42000000", 0.1217, "EUR"), "≈ 5,111,400 EUR");
});

test("Zero and less than a cent are told apart", () => {
  assert.strictEqual(formatFiat("0", 0.1217, "EUR"), "0.00 EUR");
  assert.strictEqual(formatFiat("", 0.1217, "EUR"), "0.00 EUR");
  assert.strictEqual(formatFiat(null, 0.1217, "EUR"), "0.00 EUR");
  assert.strictEqual(formatFiat("0.05", 0.1217, "EUR"), "< 0.01 EUR");
  assert.strictEqual(formatFiat("0.1", 0.1217, "EUR"), "≈ 0.01 EUR");
});

test("A currency without cents shows none", () => {
  assert.strictEqual(formatFiat("2", 20.31, "JPY"), "≈ 41 JPY");
  assert.strictEqual(formatFiat("0.01", 20.31, "JPY"), "< 1 JPY");
  assert.strictEqual(formatFiat("0", 20.31, "JPY"), "0 JPY");
  assert.strictEqual(formatFiat("1000", 180.4, "KRW"), "≈ 180,400 KRW");
});

test("The rate keeps three digits", () => {
  assert.strictEqual(formatRate(0.121738, "EUR"), "1 NPT ≈ 0.122 EUR");
  assert.strictEqual(formatRate(0.0095141, "CHF"), "1 NPT ≈ 0.00951 CHF");
  assert.strictEqual(formatRate(17.88, "JPY"), "1 NPT ≈ 17.9 JPY");
  assert.strictEqual(formatRate(146.12, "KRW"), "1 NPT ≈ 146 KRW");
  assert.strictEqual(formatRate(2028.92, "KRW"), "1 NPT ≈ 2,029 KRW");
});

test("Only a recent price in the chosen currency counts", () => {
  const price = { rates: { EUR: 0.1217 }, updatedAt: 1_000_000 };
  const after = (minutes: number) => (1_000_000 + minutes * 60) * 1000;
  assert.strictEqual(currentRate(price, "EUR", after(2)), 0.1217);
  assert.strictEqual(currentRate(price, "EUR", after(60)), 0.1217);
  assert.strictEqual(currentRate(price, "EUR", after(61)), null);
  // The computer's clock runs behind.
  assert.strictEqual(currentRate(price, "EUR", after(-5)), 0.1217);
  assert.strictEqual(currentRate(price, "USD", after(2)), null);
  assert.strictEqual(currentRate(price, null, after(2)), null);
  assert.strictEqual(currentRate(null, "EUR", after(2)), null);
  assert.strictEqual(currentRate(undefined, "EUR", after(2)), null);
});
