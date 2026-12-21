import { restoreLine, restoreNoticeText } from "@/utils/restore";
import assert from "node:assert";
import test from "node:test";

test("A restore shows the block it is scanning", () => {
  assert.strictEqual(restoreLine({ scanned: 0, total: 37 }), "Block 1 of 37");
  assert.strictEqual(restoreLine({ scanned: 11, total: 37 }), "Block 12 of 37");
});

test("A restore never counts past its total", () => {
  assert.strictEqual(restoreLine({ scanned: 37, total: 37 }), "Block 37 of 37");
});

test("Large counts are grouped", () => {
  assert.strictEqual(restoreLine({ scanned: 1_199, total: 12_500 }), "Block 1,200 of 12,500");
});

test("Each notice says what happens next", () => {
  assert.match(restoreNoticeText({ kind: "no_index" }).message, /block by block/);
  assert.match(restoreNoticeText({ kind: "capped" }).message, /block by block/);
  assert.match(restoreNoticeText({ kind: "index_behind" }).message, /block by block/);
  assert.match(restoreNoticeText({ kind: "failing" }).message, /block by block/);
  assert.match(
    restoreNoticeText({ kind: "missed_spend", height: 61_234 }).message,
    /from 61,234 on is scanned again/
  );
});
