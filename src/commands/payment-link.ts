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
