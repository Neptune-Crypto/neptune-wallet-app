import { validateAddress } from "@/commands/wallet";
import { useEffect, useState } from "react";

/**
 * Each address type's name in tags and tabs. The keys cover both spellings
 * the backend uses: the parser's ("EC hybrid") and the key type's ("EcHybrid").
 */
const TYPE_NAMES: Record<string, string> = {
  Generation: "Generation",
  Symmetric: "Symmetric",
  EcHybrid: "EC hybrid",
  "EC hybrid": "EC hybrid",
  ViewingAddress: "Viewing",
  Viewing: "Viewing",
};

/** An address type as a tag: "Generation", "EC hybrid", "Viewing". */
export function addressTypeTag(type: string): string {
  return TYPE_NAMES[type] ?? type;
}

/** An address type in running text: "generation address", "EC hybrid address". */
export function addressTypeName(type: string): string {
  const name = addressTypeTag(type);
  return `${name.startsWith("EC") ? name : name.toLowerCase()} address`;
}

/** The same at the start of a label: "Generation address". */
export function addressTypeTitle(type: string): string {
  const name = addressTypeName(type);
  return name[0].toUpperCase() + name.slice(1);
}

// An address never changes type, so each one is asked about once per run.
const known = new Map<string, string>();

/** Key type of each address ("Generation", "EC hybrid", ...), from the backend parser. */
export function useAddressTypes(addresses: string[]): Record<string, string> {
  const [, setVersion] = useState(0);
  const key = addresses.join("\n");

  useEffect(() => {
    let cancelled = false;
    addresses
      .filter((address) => !known.has(address))
      .forEach((address) => {
        validateAddress(address)
          .then((verdict) => {
            known.set(address, verdict.valid ? (verdict.keyType ?? "") : "");
            if (!cancelled) setVersion((version) => version + 1);
          })
          .catch(() => {});
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const types: Record<string, string> = {};
  addresses.forEach((address) => {
    const type = known.get(address);
    if (type) types[address] = type;
  });
  return types;
}
