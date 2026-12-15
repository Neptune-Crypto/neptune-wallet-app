import { amountParts } from "@/utils/format";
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
  fw?: number;
  style?: CSSProperties;
}

// Every NPT figure on screen goes through this component. formatAmount gives
// the same format as plain text.
export default function Amount({ value, signed, unit, incoming, fw, style }: AmountProps) {
  const { sign, whole, decimals } = amountParts(value, signed);
  return (
    <span
      className="amount"
      data-incoming={incoming || undefined}
      style={{ fontWeight: fw, ...style }}
    >
      {sign}
      {whole}
      <span className="amount-decimals">{decimals}</span>
      {unit && <span className="amount-unit">NPT</span>}
    </span>
  );
}
