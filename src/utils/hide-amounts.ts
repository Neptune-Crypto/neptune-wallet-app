import { formatAmount } from "@/utils/format";
import { readLocalStorageValue } from "@mantine/hooks";
import BigNumber from "bignumber.js";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "hide-amounts";

// One length for every amount, so the dots do not give its size away.
export const HIDDEN_AMOUNT = "••••••";
export const HIDDEN_AMOUNT_HINT =
  "Amounts are hidden. The eye button on the Wallet page shows them.";

// Shared by every amount: useLocalStorage signals all other users of its key as
// it mounts, which is slow in a long list.
let hidden: boolean = readLocalStorageValue({ key: STORAGE_KEY, defaultValue: false });
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setHidden(next: boolean) {
  hidden = next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  listeners.forEach((listener) => listener());
}

/**
 * Whether the app masks what the wallet holds and has moved, and the switch
 * for it. Kept across restarts. Known before the first paint, so a hidden
 * amount never shows for a moment.
 */
export function useHideAmounts() {
  return [useSyncExternalStore(subscribe, amountsHidden), setHidden] as const;
}

/** Whether amounts are hidden, for code outside a component. */
export function amountsHidden(): boolean {
  return hidden;
}

/** An amount as plain text, for a sentence or a tooltip. */
export function useAmountText() {
  const [hidden] = useHideAmounts();
  return (value: BigNumber.Value | null | undefined) =>
    hidden ? HIDDEN_AMOUNT : formatAmount(value);
}
