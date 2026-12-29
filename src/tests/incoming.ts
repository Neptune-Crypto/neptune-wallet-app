import { IncomingPayment } from "@/utils/api/types";
import {
  awaitedPayments,
  confirmationsText,
  incomingSteps,
  incomingTitle,
  isExpired,
  paymentSum,
} from "@/utils/incoming";
import assert from "node:assert";
import test from "node:test";

const HOUR = 60 * 60 * 1000;
const DETECTED = new Date(2026, 11, 27, 21, 50).getTime();
const BLOCK = { height: 69250, timestamp: DETECTED + HOUR / 4 };

const payment = (more: Partial<IncomingPayment> = {}): IncomingPayment => ({
  id: "a",
  amount: "75.0000000000000000000000000000000000",
  received_on: { key_type: "Generation", key_index: 4, label: "Shop checkout" },
  detected_at: DETECTED,
  dropped: false,
  block: null,
  ...more,
});

test("Only payments that still wait for a block count as incoming", () => {
  const payments = [
    payment(),
    payment({ amount: "20.00005" }),
    payment({ amount: "3", dropped: true }),
    payment({ amount: "4", block: BLOCK }),
  ];
  assert.strictEqual(paymentSum(awaitedPayments(payments)), "95.00005");
  assert.strictEqual(paymentSum([]), "0");
});

test("The title says how far a payment has come", () => {
  assert.strictEqual(incomingTitle(payment()), "Receiving on Shop checkout");
  assert.strictEqual(
    incomingTitle(payment({ dropped: true })),
    "Incoming payment on Shop checkout"
  );
  assert.strictEqual(incomingTitle(payment({ block: BLOCK })), "Received on Shop checkout");
  assert.strictEqual(incomingTitle(payment({ received_on: null })), "Receiving");
});

test("A dropped payment can still arrive for three days", () => {
  const dropped = payment({ dropped: true });
  assert.strictEqual(isExpired(dropped, DETECTED + 71 * HOUR), false);
  assert.strictEqual(isExpired(dropped, DETECTED + 72 * HOUR), true);
  assert.strictEqual(isExpired(payment(), DETECTED + 72 * HOUR), false);
});

test("The steps follow a payment into its block, or to its end", () => {
  const steps = (more: Partial<IncomingPayment>) =>
    incomingSteps(payment(more), 69252).map((s) => [s.state, s.title, s.text]);
  const detected = ["done", "Detected", "27 Dec, 21:50"];

  assert.deepStrictEqual(steps({}), [
    detected,
    ["current", "Waiting for a block", undefined],
    ["todo", "In your balance", undefined],
  ]);
  assert.deepStrictEqual(steps({ dropped: true }), [
    detected,
    ["failed", "Didn't go through", "28 Dec, 07:50"],
    ["todo", "In your balance", undefined],
  ]);
  assert.deepStrictEqual(steps({ block: BLOCK }), [
    detected,
    ["done", "In block 69,250", "27 Dec, 22:05"],
    ["done", "In your balance", "3 confirmations"],
  ]);
});

test("Confirmations count the payment's own block", () => {
  assert.strictEqual(confirmationsText(100, 100), "1 confirmation");
  assert.strictEqual(confirmationsText(100, 1099), "1,000 confirmations");
  assert.strictEqual(confirmationsText(100, 99), "");
  assert.strictEqual(confirmationsText(0, 99), "");
});
