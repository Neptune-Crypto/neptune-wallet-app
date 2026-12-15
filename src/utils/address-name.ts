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
 * Title of an incoming entry: "Received on Donations", "Received on generation
 * address #6", "Received on Donations and generation address #6", "Received on Donations and 2 others".
 * Plain "Received" when no own address is known.
 */
export function receivedTitle(keys: ReceivedOn[] = []) {
  const names = keys.map((key) => key.label || addressNumber(key.key_type, key.key_index));
  if (names.length === 0) return "Received";
  if (names.length <= 2) return `Received on ${names.join(" and ")}`;
  return `Received on ${names[0]} and ${names.length - 1} others`;
}
