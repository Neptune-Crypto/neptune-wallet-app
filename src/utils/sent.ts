import { Contact } from "@/database/types/contact";
import { MerageHistory, PendingSend } from "@/store/types";
import { bigNumberPlusToString } from "@/utils/common";
import { contactDisplayName, describeRecipients } from "@/utils/contact-name";
import { formatMoment, formatTime } from "@/utils/format";
import { confirmationsText, PaymentStep } from "@/utils/incoming";
import BigNumber from "bignumber.js";
import { format, isSameDay } from "date-fns";

export type SentState = "awaiting" | "dropped" | "expired";

const STATES: Record<PendingSend["payment"]["status"], SentState> = {
  Pending: "awaiting",
  Dropped: "dropped",
  Expired: "expired",
};

export function sentState(send: PendingSend): SentState {
  return STATES[send.payment.status];
}

/** The payments that hold coins: all but the expired ones. */
export function openPayments(sends: PendingSend[]): PendingSend[] {
  return sends.filter((send) => sentState(send) !== "expired");
}

/** Whether the node dropped the payment and this app knows whom to pay. */
export function canSendAgain(send: PendingSend): boolean {
  return sentState(send) === "dropped" && send.batchOutput.length > 0;
}

/** " to Bob", or "" for a send this app has no record of, whose recipients are unknown. */
export function toRecipients(send: PendingSend, contacts: Contact[]): string {
  const addresses = send.batchOutput.map((output) => output.toAddress);
  return addresses.length > 0 ? ` to ${describeRecipients(contacts, addresses)}` : "";
}

/** "payment to Bob", or "payment" when the recipients are not known. */
export function paymentName(send: PendingSend, contacts: Contact[]): string {
  return `payment${toRecipients(send, contacts)}`;
}

/** "Sending to Bob", "Payment to Bob", "Payment to Bob expired". */
export function sentTitle(send: PendingSend, contacts: Contact[]): string {
  const to = toRecipients(send, contacts);
  const state = sentState(send);
  if (state === "awaiting") return `Sending${to}`;
  return state === "dropped" ? `Payment${to}` : `Payment${to} expired`;
}

/** Who a payment is for, in a sentence: "Bob", "the recipient", "the recipients". */
export function recipientName(send: PendingSend, contacts: Contact[]): string {
  if (send.batchOutput.length > 1) return "the recipients";
  return contactDisplayName(contacts, send.batchOutput[0]?.toAddress) ?? "the recipient";
}

/** "Bob has not been paid." */
function unpaid(send: PendingSend, contacts: Contact[]): string {
  const who = recipientName(send, contacts).replace(/^the /, "The ");
  return `${who} ${send.batchOutput.length > 1 ? "have" : "has"} not been paid.`;
}

/** A send in the shape of a confirmed entry, so both open the same details. */
export function pendingDetail(send: PendingSend): { history: MerageHistory; send: PendingSend } {
  const amounts = [...send.batchOutput.map((output) => output.amount), send.fee, send.priorityFee];
  const total = amounts.reduce((sum, amount) => bigNumberPlusToString(sum, amount || "0"), "0");
  return {
    history: {
      txid: send.txid,
      form: send.address,
      message: "",
      changeAmount: "- " + total,
      fee: send.fee,
      priorityFee: send.priorityFee,
      timestamp: send.timestamp,
      index: 0,
      height: 0,
      release_date: null,
      outputs: send.outputs,
      batchOutput: send.batchOutput,
      utxos: [],
    },
    send,
  };
}

/** What a closed note is remembered by: another state of the payment gets its own. */
export function noteKey(send: PendingSend): string {
  return `${send.txid}:${send.payment.status}`;
}

/** The payment to tell about on the Wallet page: one to act on before an expired one. */
export function notedPayment(sends: PendingSend[], closed: string[]): PendingSend | undefined {
  const open = sends.filter((send) => !closed.includes(noteKey(send)));
  return (
    open.find((send) => sentState(send) === "dropped") ??
    open.find((send) => sentState(send) === "expired")
  );
}

/** What the state of a payment means, and what to do about it. */
export function sentAdvice(send: PendingSend, contacts: Contact[], now: number): string {
  const { drops_at, expires_at, can_free } = send.payment;
  switch (sentState(send)) {
    case "expired":
      return `No block took it in three days, so its coins are available again. ${unpaid(send, contacts)}`;
    case "dropped":
      return (
        `No block took it within 10 hours. ${unpaid(send, contacts)} The money is still yours.` +
        (canSendAgain(send) ? " You can send it again with a higher fee." : "")
      );
    case "awaiting": {
      if (can_free) {
        return (
          "Your node doesn't say whether it still has this payment. If no block takes it by " +
          `${formatMoment(expires_at)}, its coins become available again.`
        );
      }
      const drop = isSameDay(drops_at, now) ? formatTime(drops_at) : formatMoment(drops_at);
      const when = drops_at > now ? ` around ${drop}` : " soon";
      return (
        `Blocks come about every 10 minutes. If none takes it, the network drops it${when}, ` +
        "and then you can send it again."
      );
    }
  }
}

/** How far a payment that no block has taken has come. */
export function sentSteps(send: PendingSend): PaymentStep[] {
  const { sent_again, drops_at, expires_at } = send.payment;
  const sent: PaymentStep = {
    state: "done",
    title: sent_again ? "Sent again" : "Sent",
    text: send.timestamp ? formatMoment(send.timestamp) : undefined,
  };
  const dropped: PaymentStep = {
    state: "failed",
    title: "Didn't go through",
    text: formatMoment(drops_at),
  };
  switch (sentState(send)) {
    case "awaiting":
      return [
        sent,
        { state: "current", title: "Waiting for a block" },
        { state: "todo", title: "Confirmed" },
      ];
    case "dropped":
      return [sent, dropped, { state: "todo", title: "Expires", text: formatMoment(expires_at) }];
    case "expired":
      return [
        sent,
        dropped,
        {
          state: "over",
          title: "Expired",
          text: `${format(expires_at, "d MMM")}, coins are back`,
        },
      ];
  }
}

/** The steps of a payment that a block has taken. */
export function confirmedSteps(
  { sentAt, height, timestamp }: { sentAt: number; height: number; timestamp: number },
  tip: number
): PaymentStep[] {
  return [
    { state: "done", title: "Sent", text: formatMoment(sentAt) },
    {
      state: "done",
      title: `In block ${height.toLocaleString("en-US")}`,
      text: formatMoment(timestamp),
    },
    { state: "done", title: "Confirmed", text: confirmationsText(height, tip) },
  ];
}

/** What "Held by payments" is made of, and when it becomes available. */
export function heldHint(sends: PendingSend[], held: string, contacts: Contact[]): string {
  const open = openPayments(sends);
  if (new BigNumber(held).isZero()) {
    return "Coins tied up in payments you have sent. There are none right now.";
  }
  // The list can come after the balance.
  if (open.length === 0) return "Coins tied up in payments you have sent.";
  const dropped = open.filter((send) => sentState(send) === "dropped");
  if (dropped.length === 0) {
    return open.length === 1
      ? `Change from your ${paymentName(open[0], contacts)}. It becomes available once a block has the payment.`
      : "Change from your payments. It becomes available once blocks have them.";
  }
  if (open.length === 1) {
    const { coins, expires_at } = open[0].payment;
    const them = coins === 1 ? "coin" : "coins";
    const back = `${coins === 1 ? "becomes" : "become"} available on ${formatMoment(expires_at)}.`;
    const lead = `The ${them} behind your ${paymentName(open[0], contacts)}.`;
    return canSendAgain(open[0])
      ? `${lead} Send it again, or the ${them} ${back}`
      : `${lead} The ${them} ${back}`;
  }
  return dropped.length === open.length
    ? "The coins behind payments that didn't go through. Send them again, or the coins become available three days after you sent them."
    : "Change from payments that await confirmation, and the coins behind payments that didn't go through.";
}

/**
 * The fee to offer for another try: `high`, if that is more than the first
 * try paid and no more than `budget`, what the amounts leave.
 */
export function nextFee(firstFee: string, high: string, budget: BigNumber.Value): string {
  const first = new BigNumber(firstFee || 0);
  return first.lt(high) && new BigNumber(high).lte(budget) ? high : first.toFixed();
}
