import { Contact } from "@/database/types/contact";
import { PendingSend } from "@/store/types";
import { SentPayment } from "@/utils/api/types";
import {
  canSendAgain,
  heldHint,
  nextFee,
  notedPayment,
  noteKey,
  openPayments,
  pendingDetail,
  recipientName,
  sentAdvice,
  sentSteps,
  sentTitle,
} from "@/utils/sent";
import assert from "node:assert";
import test from "node:test";

const HOUR = 3_600_000;
// Local time, as the texts show it.
const START = new Date(2026, 11, 27, 9, 30).getTime();

const contacts = [
  { address: "bob", aliasName: "Bob" },
  { address: "alice", aliasName: "Alice" },
] as Contact[];

const send = (
  status: SentPayment["status"],
  more: Partial<SentPayment> & { to?: string[] } = {}
): PendingSend => {
  const { to = ["bob"], ...payment } = more;
  const txid = payment.tx_id ?? "t1";
  return {
    txid,
    timestamp: to.length > 0 ? START : 0,
    height: 0,
    addressId: 1,
    address: "",
    fee: "0.1",
    priorityFee: "0",
    outputs: [],
    batchOutput: to.map((toAddress, index) => ({ index, toAddress, amount: "20" })),
    payment: {
      tx_id: txid,
      status,
      drops_at: START + 10 * HOUR,
      expires_at: START + 72 * HOUR,
      coins: 1,
      coins_amount: "50",
      sent_again: false,
      can_free: status === "Dropped",
      ...payment,
    },
  };
};

test("The title says who a payment is for and whether it is over", () => {
  assert.equal(sentTitle(send("Pending"), contacts), "Sending to Bob");
  assert.equal(sentTitle(send("Dropped"), contacts), "Payment to Bob");
  assert.equal(sentTitle(send("Expired"), contacts), "Payment to Bob expired");
  assert.equal(sentTitle(send("Expired", { to: [] }), contacts), "Payment expired");
});

test("Only a dropped payment with known recipients can be sent again", () => {
  assert.equal(canSendAgain(send("Dropped")), true);
  assert.equal(canSendAgain(send("Dropped", { to: [] })), false);
  assert.equal(canSendAgain(send("Pending")), false);
  assert.equal(canSendAgain(send("Expired")), false);
});

test("The amount of a payment includes its fee", () => {
  const { history } = pendingDetail(send("Pending", { to: ["bob", "alice"] }));
  assert.equal(history.changeAmount, "- 40.1");
});

test("The advice follows the state and never promises more than is known", () => {
  assert.equal(
    sentAdvice(send("Pending"), contacts, START),
    "Blocks come about every 10 minutes. If none takes it, the network drops it around 19:30, and then you can send it again."
  );
  assert.match(
    sentAdvice(send("Pending"), contacts, START - 24 * HOUR),
    /drops it around 27 Dec, 19:30,/
  );
  assert.match(sentAdvice(send("Pending"), contacts, START + 11 * HOUR), /drops it soon,/);
  assert.match(
    sentAdvice(send("Pending", { can_free: true }), contacts, START + 11 * HOUR),
    /^Your node doesn't say whether .* by 30 Dec, 09:30,/
  );
  assert.equal(
    sentAdvice(send("Dropped"), contacts, START),
    "No block took it within 10 hours. Bob has not been paid. The money is still yours. You can send it again with a higher fee."
  );
  assert.match(
    sentAdvice(send("Dropped", { to: [] }), contacts, START),
    /The recipient has not been paid\. The money is still yours\.$/
  );
  assert.match(
    sentAdvice(send("Expired", { to: ["bob", "alice"] }), contacts, START),
    /The recipients have not been paid\.$/
  );
});

test("The steps show what happened and what comes next", () => {
  const steps = (item: PendingSend) =>
    sentSteps(item).map(({ state, title, text }) => [state, title, text ?? ""]);
  assert.deepEqual(steps(send("Pending", { sent_again: true })), [
    ["done", "Sent again", "27 Dec, 09:30"],
    ["current", "Waiting for a block", ""],
    ["todo", "Confirmed", ""],
  ]);
  assert.deepEqual(steps(send("Dropped")), [
    ["done", "Sent", "27 Dec, 09:30"],
    ["failed", "Didn't go through", "27 Dec, 19:30"],
    ["todo", "Expires", "30 Dec, 09:30"],
  ]);
  assert.deepEqual(steps(send("Expired", { to: [] })), [
    ["done", "Sent", ""],
    ["failed", "Didn't go through", "27 Dec, 19:30"],
    ["over", "Expired", "30 Dec, coins are back"],
  ]);
});

test("The hint says what holds the coins", () => {
  const hint = (sends: PendingSend[], held = "50") => heldHint(sends, held, contacts);
  assert.match(hint([], "0.0000"), /There are none right now\.$/);
  assert.match(hint([send("Expired")], "0"), /There are none right now\.$/);
  assert.equal(hint([]), "Coins tied up in payments you have sent.");
  assert.match(hint([send("Pending")]), /^Change from your payment to Bob\. /);
  assert.match(hint([send("Pending", { to: [] })]), /^Change from your payment\. /);
  assert.match(hint([send("Pending"), send("Pending")]), /^Change from your payments\. /);
  assert.equal(
    hint([send("Dropped"), send("Expired")]),
    "The coin behind your payment to Bob. Send it again, or the coin becomes available on 30 Dec, 09:30."
  );
  assert.equal(
    hint([send("Dropped", { coins: 2, to: [] })]),
    "The coins behind your payment. The coins become available on 30 Dec, 09:30."
  );
  assert.match(hint([send("Dropped"), send("Dropped")]), /^The coins behind payments that/);
  assert.match(hint([send("Dropped"), send("Pending")]), /^Change from payments .*, and the coins/);
});

test("A dropped payment is told about first, and a closed note stays closed", () => {
  const dropped = send("Dropped", { tx_id: "d" });
  const expired = send("Expired", { tx_id: "e" });
  const sends = [send("Pending"), expired, dropped];
  assert.equal(notedPayment(sends, []), dropped);
  assert.equal(notedPayment(sends, [noteKey(dropped)]), expired);
  assert.equal(notedPayment(sends, [noteKey(dropped), noteKey(expired)]), undefined);
  // The same payment has a new note once its state changes.
  const later = { ...dropped, payment: { ...dropped.payment, status: "Expired" as const } };
  assert.equal(notedPayment([later], [noteKey(dropped)]), later);
});

test("An expired payment no longer holds coins", () => {
  const waiting = send("Pending");
  assert.deepEqual(openPayments([waiting, send("Expired")]), [waiting]);
});

test("Another try offers a higher fee when the money allows it", () => {
  assert.equal(nextFee("0.1", "0.5", 30), "0.5");
  assert.equal(nextFee("0.1", "0.5", "0.4"), "0.1");
  assert.equal(nextFee("0.5", "0.5", 30), "0.5");
  assert.equal(nextFee("1.25", "0.5", 30), "1.25");
  assert.equal(nextFee("", "0.5", 0), "0");
});

test("A payment to someone without a name is for the recipient", () => {
  assert.equal(recipientName(send("Dropped"), contacts), "Bob");
  assert.equal(recipientName(send("Dropped", { to: ["x"] }), contacts), "the recipient");
  assert.equal(recipientName(send("Dropped", { to: ["bob", "x"] }), contacts), "the recipients");
});
