import { WalletBalanceData } from "@/utils/api/types";
import BigNumber from "bignumber.js";

export interface BalanceParts {
  total: string;
  /** What a new send can spend right now. */
  available: string;
  /** The wallet's own outputs, such as change, in sends that are not confirmed yet. */
  awaiting: string;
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
  const awaiting = amount(balance?.pending_change);
  const locked = BigNumber.max(total.minus(available).minus(awaiting), 0);
  return {
    total: total.toFixed(),
    available: available.toFixed(),
    awaiting: awaiting.toFixed(),
    locked: locked.toFixed(),
  };
}
