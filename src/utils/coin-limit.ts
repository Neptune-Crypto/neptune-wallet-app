import { CoinsNeeded } from "@/utils/api/types";
import BigNumber from "bignumber.js";

/**
 * Whether a send of `total` takes more coins than it should. `needed` may still
 * answer for an earlier total, so the total itself has to be over the limit too.
 */
export function exceedsCoinLimit(needed: CoinsNeeded, total: string): boolean {
  return needed.coins > needed.limit && new BigNumber(total).gt(needed.limit_total);
}

/**
 * The most a single recipient can get within the limit, cut to the four decimals
 * the amount field takes. Undefined when the fee leaves nothing.
 */
export function amountWithinLimit(needed: CoinsNeeded, fee: string): string | undefined {
  const amount = new BigNumber(needed.limit_total)
    .minus(fee)
    .decimalPlaces(4, BigNumber.ROUND_DOWN);
  return amount.gt(0) ? amount.toFixed() : undefined;
}
