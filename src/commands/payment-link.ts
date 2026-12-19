import { invoke } from "@tauri-apps/api/core";

/** A NIP-2 payment link, as the wallet reads it. */
export type LinkReading =
  | {
      kind: "request";
      address: string;
      keyType: string;
      /** "Mainnet", for example. */
      network: string;
      /** In NPT, exact, never rounded. */
      amount: string | null;
      label: string | null;
      message: string | null;
    }
  | {
      kind: "refused";
      /** The link held a secret key. */
      secret: boolean;
      reason: string;
    };

export async function readPaymentLink(link: string): Promise<LinkReading> {
  return await invoke("read_payment_link", { link });
}

/** The link for a request to one of the wallet's addresses. Rejects with a reason. */
export async function makePaymentLink(
  address: string,
  amount: string | null,
  label: string | null,
  message: string | null
): Promise<string> {
  return await invoke("make_payment_link", { address, amount, label, message });
}

/** The text of the QR code in an image's grey levels, or null when there is none. */
export async function readQrCode(
  luma: Uint8Array,
  width: number,
  height: number
): Promise<string | null> {
  return await invoke("read_qr_code", luma, {
    headers: { "qr-width": String(width), "qr-height": String(height) },
  });
}

/** Whether text is a payment link rather than a bare address. */
export function isPaymentLink(text: string) {
  return /^\s*neptunecash:/i.test(text);
}

/**
 * QR segments for a link. The scheme and the upper-cased address fit the
 * compact alphanumeric mode; the rest needs a byte segment of its own.
 */
export function linkQrSegments(link: string): string[] {
  const query = link.indexOf("?");
  if (query < 0) return [link.toUpperCase()];
  return [link.slice(0, query).toUpperCase(), link.slice(query)];
}

const QR_ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]*$/;

/** Whether the segments fit the largest QR code at error correction level L. */
export function qrSegmentsFit(segments: string[]) {
  let bits = 0;
  for (const segment of segments) {
    if (QR_ALPHANUMERIC.test(segment)) {
      bits += 4 + 13 + 11 * Math.floor(segment.length / 2) + 6 * (segment.length % 2);
    } else {
      bits += 4 + 16 + 8 * new TextEncoder().encode(segment).length;
    }
  }
  return bits <= 23648;
}

/** Bytes of UTF-8 text: a link's name and note are limited in bytes, not characters. */
export function utf8Length(text: string) {
  return new TextEncoder().encode(text).length;
}

/** The decimal places the wallet sends; a link asking for more is refused. */
export const SEND_DECIMALS = 4;

/** Why a link's amount cannot be sent as it is, if it cannot. */
export function amountRefusal(amount: string | null): string | null {
  if (!amount || (amount.split(".")[1] ?? "").length <= SEND_DECIMALS) return null;
  return `This link asks for ${amount} NPT, more exact than the ${SEND_DECIMALS} decimal places the wallet sends.`;
}

/** Sent when another app has opened a payment link in this wallet. */
export const PAYMENT_LINK_EVENT = "payment-link";

/** The link another app opened, once. Null when there is none or the wallet is locked. */
export async function takePaymentLink(): Promise<LinkReading | null> {
  return await invoke("take_payment_link");
}

/** Which app opens neptunecash: links, and what this wallet has kept about them. */
export interface LinkHandler {
  holder: "this" | "other" | "nobody" | "unsupported";
  /** "lost": this wallet opened them until another app took them over. */
  choice: "on" | "off" | "lost" | null;
}

export async function paymentLinkHandler(): Promise<LinkHandler> {
  return await invoke("payment_link_handler");
}

export async function setPaymentLinkHandler(on: boolean): Promise<LinkHandler> {
  return await invoke("set_payment_link_handler", { on });
}
