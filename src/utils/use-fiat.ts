import { useAuth } from "@/store/auth/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useFiatCurrency, useNptPrice } from "@/store/settings/hooks";
import { queryNptPrice } from "@/store/settings/settings-slice";
import { useEffect } from "react";
import { currentRate, priceAge } from "./fiat";
import { useNow } from "./use-now";

// The backend decides when to ask for a new price. Calling it more often shows
// one soon after the computer wakes up or the connection returns.
const PRICE_TICK_MS = 60_000;

/** Keeps the NPT price current while fiat values are on and the wallet is unlocked. */
export function useNptPriceUpdates() {
  const dispatch = useAppDispatch();
  const { hasAuth } = useAuth();
  const on = useFiatCurrency() !== null;
  useEffect(() => {
    if (!on || !hasAuth) return;
    dispatch(queryNptPrice());
    const timer = setInterval(() => dispatch(queryNptPrice()), PRICE_TICK_MS);
    return () => clearInterval(timer);
  }, [on, hasAuth, dispatch]);
}

/** The currency chosen in Settings, null when off, and what one NPT is worth in it. */
export function useFiat() {
  const currency = useFiatCurrency();
  const price = useNptPrice();
  const now = useNow(PRICE_TICK_MS / 2);
  return {
    currency,
    /** Null without a recent price. */
    rate: currentRate(price, currency, now),
    ageSeconds: price ? priceAge(price, now) : 0,
    /** Whether the first answer is still to come. */
    waiting: price === undefined,
  };
}
