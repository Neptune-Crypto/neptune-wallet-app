import { validateAddress } from "@/commands/wallet";
import { useEffect, useState } from "react";

/** How each key type the backend reports is written in the interface. */
const TYPE_LABELS: Record<string, string> = {
  ViewingAddress: "Viewing address",
  EcHybrid: "EC hybrid",
};

export function addressTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

// An address never changes type, so each one is asked about once per run.
const known = new Map<string, string>();

/** Key type of each address ("Generation", "EcHybrid", ...), from the backend parser. */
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
