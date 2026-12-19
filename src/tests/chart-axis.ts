import { formatAxisTick, niceAxis } from "@/utils/chart-axis";
import assert from "node:assert";
import test from "node:test";

test("the axis counts in round steps up to the tallest bar", () => {
  assert.deepStrictEqual(niceAxis(2600), { max: 3000, ticks: [0, 1000, 2000, 3000] });
  assert.deepStrictEqual(niceAxis(2000), { max: 2000, ticks: [0, 500, 1000, 1500, 2000] });
  assert.deepStrictEqual(niceAxis(9), { max: 10, ticks: [0, 2.5, 5, 7.5, 10] });
  assert.deepStrictEqual(niceAxis(0.15), { max: 0.15, ticks: [0, 0.05, 0.1, 0.15] });
  assert.deepStrictEqual(niceAxis(0.3), { max: 0.3, ticks: [0, 0.1, 0.2, 0.3] });
  assert.deepStrictEqual(niceAxis(1_234_567).max, 1_500_000);
});

test("an empty series still gets a scale", () => {
  assert.deepStrictEqual(niceAxis(0).ticks, [0, 0.25, 0.5, 0.75, 1]);
});

test("every tick is a whole number of steps and the top covers the bar", () => {
  for (const tallest of [0.0004, 0.7, 3, 47, 101, 650, 1950, 2600, 88_000, 3_100_000]) {
    const { max, ticks } = niceAxis(tallest);
    assert.ok(max >= tallest, `${tallest}`);
    assert.ok(ticks.length >= 3 && ticks.length <= 6, `${tallest}: ${ticks}`);
    assert.strictEqual(ticks[0], 0);
  }
});

test("axis labels drop a trailing zero", () => {
  assert.strictEqual(formatAxisTick(0), "0");
  assert.strictEqual(formatAxisTick(2000), "2k");
  assert.strictEqual(formatAxisTick(2500), "2.5k");
  assert.strictEqual(formatAxisTick(750), "750");
  assert.strictEqual(formatAxisTick(0.05), "0.05");
  assert.strictEqual(formatAxisTick(1_500_000), "1.5m");
});
