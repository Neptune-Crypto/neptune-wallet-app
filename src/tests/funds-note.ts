import { fundsNote } from "@/utils/funds-note";
import { formatLag } from "@/utils/sync-status";
import assert from "node:assert";
import test from "node:test";

const note = (held: string | null, syncHeight: number | null, latestBlock = 66_840) =>
  fundsNote({ held, syncHeight, latestBlock, blockIntervalMs: 600_000 });

test("Only an account known to be empty has no warning", () => {
  assert.deepStrictEqual(note(null, 66_840), {
    warn: false,
    text: "This account's balance is 0.0000 NPT.",
  });
  assert.strictEqual(note(null, 66_842).warn, false);
  for (const syncHeight of [null, 66_839, 60_000, 66_843]) {
    assert.strictEqual(note(null, syncHeight).warn, true);
  }
  assert.strictEqual(note(null, 66_840, 0).warn, true);
});

test("An up-to-date balance is stated as it is", () => {
  assert.deepStrictEqual(note("5.0000 NPT", 66_840), {
    warn: true,
    text: "This account holds 5.0000 NPT.",
  });
});

test("An older balance comes with its age", () => {
  assert.match(note("5.0000 NPT", 66_552).text, /held 5\.0000 NPT .* about 2 days ago\. That may/);
  assert.match(note(null, 66_552).text, /was empty .* about 2 days ago\. It may/);
});

test("Without a usable chain height the note names the block", () => {
  assert.match(note("5.0000 NPT", 60_000, 0).text, /last synced, at block 60,000\./);
  assert.match(note(null, 90_000).text, /last synced, at block 90,000\./);
});

test("An account that never synced has no known balance", () => {
  assert.match(note(null, null).text, /never synced, so it is not known what it holds/);
});

test("A lag is a time, or blocks without a block interval", () => {
  assert.strictEqual(formatLag(1, 600_000), "10 minutes");
  assert.strictEqual(formatLag(12, 600_000), "2 hours");
  assert.strictEqual(formatLag(288, 600_000), "2 days");
  assert.strictEqual(formatLag(1, null), "1 block");
  assert.strictEqual(formatLag(1_440, null), "1,440 blocks");
});
