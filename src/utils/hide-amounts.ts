import { formatAmount } from "@/utils/format";
import { readLocalStorageValue, useLocalStorage } from "@mantine/hooks";
import BigNumber from "bignumber.js";

const STORAGE_KEY = "hide-amounts";

// One length for every amount, so the dots do not give its size away.
export const HIDDEN_AMOUNT = "••••••";
export const HIDDEN_AMOUNT_HINT =
  "Amounts are hidden. The eye button on the Wallet page shows them.";

/**
 * Whether the app masks what the wallet holds and has moved, and the switch
 * for it. Kept across restarts. Read before the first paint, so a hidden
 * amount never shows for a moment.
 */
export function useHideAmounts() {
  return useLocalStorage({
    key: STORAGE_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  });
}

/** Whether amounts are hidden, for code outside a component. */
export function amountsHidden(): boolean {
  return readLocalStorageValue({ key: STORAGE_KEY, defaultValue: false });
}

/** An amount as plain text, for a sentence or a tooltip. */
export function useAmountText() {
  const [hidden] = useHideAmounts();
  return (value: BigNumber.Value | null | undefined) =>
    hidden ? HIDDEN_AMOUNT : formatAmount(value);
}
