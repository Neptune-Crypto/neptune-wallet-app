import { WalletBalanceData } from "@/utils/api/types";
import BigNumber from "bignumber.js";

export interface BalanceParts {
  total: string;
  /** What a new send can spend right now. */
  available: string;
  /**
   * What sends without a block tie up: the wallet's own outputs, such as
   * change, or the whole coins of a send that didn't go through.
   */
  held: string;
  /** Time-locked coins. */
  locked: string;
}

function amount(value: string | undefined): BigNumber {
  const parsed = new BigNumber(value || 0);
  return parsed.isFinite() ? parsed : new BigNumber(0);
}

/** Splits an account's balance into the parts that add up to its total. */
export function balanceParts(balance: Partial<WalletBalanceData> | null | undefined): BalanceParts {
  const total = amount(balance?.total_balance);
  const available = amount(balance?.spendable_balance);
  const held = amount(balance?.held);
  const locked = BigNumber.max(total.minus(available).minus(held), 0);
  return {
    total: total.toFixed(),
    available: available.toFixed(),
    held: held.toFixed(),
    locked: locked.toFixed(),
  };
}
