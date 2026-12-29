import { onAddresses } from "@/utils/address-name";
import { IncomingPayment } from "@/utils/api/types";
import { formatMoment } from "@/utils/format";
import BigNumber from "bignumber.js";

export type IncomingState = "awaiting" | "dropped" | "confirmed";

const HOUR = 60 * 60 * 1000;
/** Nodes drop a payment that no block took in this time. */
const DROPPED_AFTER = 10 * HOUR;
/** No block takes a payment older than this. */
const EXPIRED_AFTER = 72 * HOUR;

export function incomingState(payment: IncomingPayment): IncomingState {
  return payment.block ? "confirmed" : payment.dropped ? "dropped" : "awaiting";
}

export function awaitedPayments(payments: IncomingPayment[]): IncomingPayment[] {
  return payments.filter((payment) => incomingState(payment) === "awaiting");
}

export function paymentSum(payments: IncomingPayment[]): string {
  return BigNumber.sum(0, ...payments.map((payment) => payment.amount)).toFixed();
}

/** Whether a payment that no block took can never arrive any more. */
export function isExpired(payment: IncomingPayment, now: number): boolean {
  return incomingState(payment) === "dropped" && now - payment.detected_at >= EXPIRED_AFTER;
}

const TITLES: Record<IncomingState, string> = {
  awaiting: "Receiving",
  dropped: "Incoming payment",
  confirmed: "Received",
};

/** "Receiving on Donations", "Incoming payment on Donations", "Received on Donations". */
export function incomingTitle(payment: IncomingPayment): string {
  const on = onAddresses(payment.received_on ? [payment.received_on] : []);
  return `${TITLES[incomingState(payment)]}${on}`;
}

/** "3 confirmations", or "" while the block or the tip is not known. */
export function confirmationsText(height: number, tip: number): string {
  if (!height || tip < height) return "";
  const count = tip - height + 1;
  return `${count.toLocaleString("en-US")} ${count === 1 ? "confirmation" : "confirmations"}`;
}

export interface PaymentStep {
  state: "done" | "current" | "failed" | "over" | "todo";
  title: string;
  text?: string;
}

/** How far an incoming payment has come. */
export function incomingSteps(
  payment: Pick<IncomingPayment, "detected_at" | "dropped" | "block">,
  tip: number
): PaymentStep[] {
  const { block, dropped } = payment;
  const detected: PaymentStep = {
    state: "done",
    title: "Detected",
    text: formatMoment(payment.detected_at),
  };
  if (block) {
    return [
      detected,
      {
        state: "done",
        title: `In block ${block.height.toLocaleString("en-US")}`,
        text: formatMoment(block.timestamp),
      },
      { state: "done", title: "In your balance", text: confirmationsText(block.height, tip) },
    ];
  }
  return [
    detected,
    dropped
      ? {
          state: "failed",
          title: "Didn't go through",
          text: formatMoment(payment.detected_at + DROPPED_AFTER),
        }
      : { state: "current", title: "Waiting for a block" },
    { state: "todo", title: "In your balance" },
  ];
}
