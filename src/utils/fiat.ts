import BigNumber from "bignumber.js";
import { toAmount } from "./format";

/** The NPT price as the backend last got it. */
export interface NptPrice {
  /** What one NPT is worth, by currency code. */
  rates: Record<string, number>;
  /** In Unix seconds. */
  updatedAt: number;
}

// The price can move a lot in an hour, so an older one is not shown.
const MAX_AGE_SECONDS = 60 * 60;

/** How old a price is. A clock that runs slow makes it new, not negative. */
export function priceAge(price: NptPrice, now: number): number {
  return Math.max(0, now / 1000 - price.updatedAt);
}

/** What one NPT is worth, or null without a recent price. */
export function currentRate(
  price: NptPrice | null | undefined,
  currency: string | null,
  now: number
): number | null {
  if (!price || !currency || priceAge(price, now) > MAX_AGE_SECONDS) return null;
  return price.rates[currency] ?? null;
}

const digits = new Map<string, number>();

/** The decimals a currency has: two for most, none for the yen and the won. */
function currencyDigits(currency: string): number {
  let count = digits.get(currency);
  if (count === undefined) {
    const format = new Intl.NumberFormat("en", { style: "currency", currency });
    count = format.resolvedOptions().maximumFractionDigits ?? 2;
    digits.set(currency, count);
  }
  return count;
}

/**
 * What an NPT amount is worth: "≈ 12.17 EUR", "≈ 638 EUR", "< 0.01 EUR".
 * From 100 up the decimals go, as the price is not that exact.
 */
export function formatFiat(
  amount: BigNumber.Value | null | undefined,
  rate: number,
  currency: string
): string {
  const value = toAmount(amount).times(rate);
  const decimals = currencyDigits(currency);
  if (value.isZero()) return `${value.toFormat(decimals)} ${currency}`;
  const smallest = new BigNumber(10).pow(-decimals);
  if (value.lt(smallest)) return `< ${smallest.toFormat(decimals)} ${currency}`;
  const whole = value.decimalPlaces(decimals, BigNumber.ROUND_HALF_UP).gte(100);
  return `≈ ${value.toFormat(whole ? 0 : decimals, BigNumber.ROUND_HALF_UP)} ${currency}`;
}

/** "1 NPT ≈ 0.122 EUR": three digits, or all the whole ones from 100 up. */
export function formatRate(rate: number, currency: string): string {
  const value = new BigNumber(rate);
  const shown = value.gte(100)
    ? value.decimalPlaces(0, BigNumber.ROUND_HALF_UP)
    : value.precision(3, BigNumber.ROUND_HALF_UP);
  return `1 NPT ≈ ${shown.toFormat()} ${currency}`;
}

/** "Euro" for "EUR". */
export function currencyName(currency: string): string {
  return new Intl.DisplayNames("en", { type: "currency" }).of(currency) ?? currency;
}
