import { secondsLeft, syncStatus } from "@/utils/sync-status";
import assert from "node:assert";
import test from "node:test";

test("The status waits until the chain height is known", () => {
  assert.deepStrictEqual(syncStatus(0, 0), { state: "waiting", percent: 0, blocksLeft: 0 });
  assert.strictEqual(syncStatus(66_840, 0).state, "waiting");
});

test("At or past the tip counts as synced", () => {
  assert.deepStrictEqual(syncStatus(66_840, 66_840), {
    state: "synced",
    percent: 100,
    blocksLeft: 0,
  });
  assert.strictEqual(syncStatus(66_841, 66_840).state, "synced");
});

test("One block behind counts as synced", () => {
  assert.deepStrictEqual(syncStatus(46_083, 46_084), {
    state: "synced",
    percent: 100,
    blocksLeft: 1,
  });
});

test("Two blocks short of the tip is not shown as 100%", () => {
  const status = syncStatus(46_082, 46_084);
  assert.strictEqual(status.state, "syncing");
  assert.strictEqual(status.percent, 99.9);
  assert.strictEqual(status.blocksLeft, 2);
});

test("Progress is the share of the chain already scanned", () => {
  const status = syncStatus(16_710, 66_840);
  assert.strictEqual(status.percent, 25);
  assert.strictEqual(status.blocksLeft, 50_130);
});

test("Time left follows the pace since the catch up began", () => {
  const start = { at: 0, block: 1_000 };
  // 500 blocks in 10 s leaves 60 s for the 3,000 that remain.
  assert.strictEqual(secondsLeft(start, { at: 10_000, block: 1_500 }, 4_500), 60);
});

test("Time left is withheld until the pace is known", () => {
  const start = { at: 0, block: 1_000 };
  assert.strictEqual(secondsLeft(start, { at: 2_000, block: 1_400 }, 4_500), null);
  assert.strictEqual(secondsLeft(start, { at: 20_000, block: 1_003 }, 4_500), null);
});
