import { formatFiat, formatRate } from "@/utils/fiat";
import { formatAgo } from "@/utils/format";
import { useHideAmounts } from "@/utils/hide-amounts";
import { useFiat } from "@/utils/use-fiat";
import { Tooltip } from "@mantine/core";
import BigNumber from "bignumber.js";

interface FiatProps {
  /** In NPT. */
  value: BigNumber.Value | null | undefined;
  /** Stays readable while amounts are hidden, like the NPT amount it belongs to. */
  shown?: boolean;
  /** Whether pointing at it shows the price behind it. */
  tip?: boolean;
}

/**
 * The line under an NPT amount that says what it is worth. Draws nothing while
 * fiat values are off, the NPT amount is hidden or there is no recent price.
 */
export default function Fiat({ value, shown, tip = true }: FiatProps) {
  const { currency, rate, ageSeconds } = useFiat();
  const [hidden] = useHideAmounts();
  if (!currency || !rate || (hidden && !shown)) return null;
  return (
    <div className="fiat">
      <Tooltip
        position="bottom"
        disabled={!tip}
        label={`${formatRate(rate, currency)}, from CoinGecko ${formatAgo(ageSeconds)}`}
      >
        <span>{formatFiat(value, rate, currency)}</span>
      </Tooltip>
    </div>
  );
}
