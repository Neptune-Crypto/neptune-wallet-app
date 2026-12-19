import { qrFileName } from "@/utils/address-name";
import assert from "node:assert/strict";
import test from "node:test";

test("a QR file is named after the label, type and number, without #", () => {
  assert.equal(qrFileName("X", "ViewingAddress", 3), "X - viewing address 3.png");
  assert.equal(
    qrFileName("Alice, invoice 12", "Generation", 7),
    "Alice, invoice 12 - generation address 7.png"
  );
  assert.equal(qrFileName("Shop", "EcHybrid", 0), "Shop - EC hybrid address 0.png");
});

test("without a label the type starts the name", () => {
  assert.equal(qrFileName(null, "Generation", 6), "Generation address 6.png");
  assert.equal(qrFileName(undefined, "EcHybrid", 2), "EC hybrid address 2.png");
  assert.equal(qrFileName("", "ViewingAddress", 0), "Viewing address 0.png");
});

test("characters a file system refuses are replaced or dropped", () => {
  assert.equal(
    qrFileName('a\\b/c:d*e?f"g<h>i|j', "Generation", 1),
    "a-b-c-d-e-f-g-h-i-j - generation address 1.png"
  );
  assert.equal(
    qrFileName("tab\there\u0000\u007f", "Generation", 1),
    "tabhere - generation address 1.png"
  );
});

test("a label cannot hide the file or leave only blanks", () => {
  assert.equal(qrFileName(".hidden", "Generation", 1), "hidden - generation address 1.png");
  assert.equal(qrFileName(" . . ", "Generation", 1), "Generation address 1.png");
  assert.equal(qrFileName("\t", "Generation", 1), "Generation address 1.png");
});

test("the label keeps its own characters", () => {
  assert.equal(
    qrFileName("Café #12 🎉", "Generation", 4),
    "Café #12 🎉 - generation address 4.png"
  );
});
