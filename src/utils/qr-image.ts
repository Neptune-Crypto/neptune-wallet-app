import { isPaymentLink, readPaymentLink } from "@/commands/payment-link";

/** The longest side an image is read at; larger ones are scaled down. */
export const QR_MAX_SIDE = 4096;

/** An image's size, scaled down if needed to fit QR_MAX_SIDE. */
export function fitSize(width: number, height: number) {
  const scale = Math.min(1, QR_MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Grey levels from RGBA pixels, weighted as the eye sees brightness (BT.601, in 256ths). */
export function lumaOf(rgba: Uint8ClampedArray | Uint8Array) {
  const luma = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = (rgba[4 * i] * 77 + rgba[4 * i + 1] * 150 + rgba[4 * i + 2] * 29) >> 8;
  }
  return luma;
}

/**
 * What a QR code's text fills in on Send: a payment link as it is, or an
 * address. This wallet's codes up to v4.4.0 hold "NPT:" and the address.
 */
export function qrEntry(text: string): { link: string } | { address: string } {
  const trimmed = text.trim();
  if (isPaymentLink(trimmed)) return { link: trimmed };
  const address = trimmed.replace(/^npt:/i, "");
  // Codes hold an address in capitals, the compact form; it is the same address.
  return { address: /[a-z]/.test(address) ? address : address.toLowerCase() };
}

/**
 * Whether an address from a code is a secret key. NIP-2 asks that the address in
 * an old code get the same checks as a link's, so it goes through the link reader.
 */
export async function isSecretKey(address: string, read = readPaymentLink) {
  const reading = await read(`neptunecash:${address}`);
  return reading.kind === "refused" && reading.secret;
}

/**
 * The grey levels of an image, scaled to fit QR_MAX_SIDE. Transparent parts
 * read as white. Throws when the image cannot be opened.
 */
export async function imageLuma(image: Blob) {
  const url = URL.createObjectURL(image);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const { width, height } = fitSize(picture.naturalWidth, picture.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(picture, 0, 0, width, height);
    return { luma: lumaOf(context.getImageData(0, 0, width, height).data), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
