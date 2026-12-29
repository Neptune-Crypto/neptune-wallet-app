import { amountParts } from "@/utils/format";
import { HIDDEN_AMOUNT, HIDDEN_AMOUNT_HINT, useHideAmounts } from "@/utils/hide-amounts";
import { VisuallyHidden } from "@mantine/core";
import BigNumber from "bignumber.js";
import { CSSProperties } from "react";

interface AmountProps {
  value: BigNumber.Value | null | undefined;
  /** Mark positive amounts with "+". */
  signed?: boolean;
  /** Append NPT. Leave it off where a column header or label already names the unit. */
  unit?: boolean;
  /** Green, for money coming in. */
  incoming?: boolean;
  /** Greyed and struck through, for money that did not move after all. */
  gone?: boolean;
  /** Stays readable while amounts are hidden: a figure the user is entering or confirming. */
  shown?: boolean;
  fw?: number;
  style?: CSSProperties;
}

// Every standalone NPT figure goes through this component; inside a sentence
// or a label, formatAmount gives the same format as plain text.
export default function Amount({
  value,
  signed,
  unit,
  incoming,
  gone,
  shown,
  fw,
  style,
}: AmountProps) {
  const { sign, whole, decimals } = amountParts(value, signed);
  const [hidden] = useHideAmounts();
  if (hidden && !shown) {
    return (
      <span className="amount" data-hidden title={HIDDEN_AMOUNT_HINT} style={style}>
        <span aria-hidden>{HIDDEN_AMOUNT}</span>
        <VisuallyHidden>Hidden</VisuallyHidden>
        {unit && <span className="amount-unit">NPT</span>}
      </span>
    );
  }
  return (
    <span
      className="amount"
      data-incoming={incoming || undefined}
      data-gone={gone || undefined}
      style={{ fontWeight: fw, ...style }}
    >
      {sign}
      {whole}
      <span className="amount-decimals">{decimals}</span>
      {unit && <span className="amount-unit">NPT</span>}
    </span>
  );
}
