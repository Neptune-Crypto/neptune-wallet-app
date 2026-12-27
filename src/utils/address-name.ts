import { NeptuneKeyType, ReceivedOn } from "@/utils/api/types";

const TYPE_NAMES: Record<NeptuneKeyType, string> = {
  Generation: "generation address",
  EcHybrid: "EC hybrid address",
  ViewingAddress: "viewing address",
};

/** An own address by its type and number: "generation address #6", "EC hybrid address #2". */
export function addressNumber(keyType: NeptuneKeyType, keyIndex: number) {
  return `${TYPE_NAMES[keyType] ?? "generation address"} #${keyIndex}`;
}

/**
 * A file name for an address's saved QR code: "Alice - generation address 3.png",
 * or "Generation address 3.png" without a label. No "#", which links read as a
 * fragment. The label loses only what a file system refuses (control and
 * Windows-reserved characters) and leading dots, which hide a file.
 */
export function qrFileName(
  label: string | null | undefined,
  keyType: NeptuneKeyType,
  keyIndex: number
) {
  const type = `${TYPE_NAMES[keyType] ?? "generation address"} ${keyIndex}`;
  const name = [...(label ?? "")]
    .filter((char) => char >= " " && char !== "\u007f")
    .join("")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/^[\s.]+/, "")
    .trim();
  return name ? `${name} - ${type}.png` : `${type[0].toUpperCase()}${type.slice(1)}.png`;
}

/**
 * The end of an incoming entry's title: " on Donations", " on Donations and
 * generation address #6", " on Donations and 2 others", or nothing when no own
 * address is known.
 */
export function onAddresses(keys: ReceivedOn[]) {
  const names = keys.map((key) => key.label || addressNumber(key.key_type, key.key_index));
  if (names.length === 0) return "";
  if (names.length <= 2) return ` on ${names.join(" and ")}`;
  return ` on ${names[0]} and ${names.length - 1} others`;
}

/** Title of a confirmed incoming entry, such as "Received on Donations". */
export function receivedTitle(keys: ReceivedOn[] = []) {
  return `Received${onAddresses(keys)}`;
}
