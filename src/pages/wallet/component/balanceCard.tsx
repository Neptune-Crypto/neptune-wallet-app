import Amount from "@/components/amount";
import { useBalanceData, useLoadingBalance } from "@/store/wallet/hooks";
import { balanceParts } from "@/utils/balance";
import { Tooltip } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import BigNumber from "bignumber.js";
import classes from "./balanceCard.module.css";

interface PartProps {
  label: string;
  value: string;
  hint?: string;
  /** The part a user acts on, set apart from the rest. */
  lead?: boolean;
}

function Part({ label, value, hint, lead }: PartProps) {
  const zero = new BigNumber(value).isZero();
  return (
    <div
      className={classes.part}
      data-lead={lead || undefined}
      data-zero={(zero && !lead) || undefined}
    >
      <dt>
        <span className={classes.label}>{label}</span>
        {hint && (
          <Tooltip label={hint} multiline w={250} withArrow position="top">
            <IconInfoCircle size={14} style={{ opacity: 0.75, cursor: "help" }} />
          </Tooltip>
        )}
      </dt>
      <dd>
        <Amount value={value} />
      </dd>
    </div>
  );
}

// The active account's total, and beside it the parts that add up to it.
// Available is the figure the Send page offers to spend.
export default function BalanceCard() {
  const loading = useLoadingBalance();
  const { total, available, awaiting, locked } = balanceParts(useBalanceData());

  return (
    // A refresh, after an account switch for example, dims the figures in place.
    <div className={classes.cards} data-loading={loading || undefined}>
      <div className={classes.total}>
        <span className={classes.totalLabel}>Total balance</span>
        <span className={classes.figure}>
          <Amount value={total} unit />
        </span>
      </div>
      <dl className={`panel ${classes.parts}`}>
        <Part lead label="Available" value={available} />
        <Part
          label="Awaiting confirmation"
          value={awaiting}
          hint="Coins coming back to you from a send that is not confirmed yet, such as change. They become available when the send confirms."
        />
        <Part
          label="Locked"
          value={locked}
          hint="Time-locked coins. They are yours, and become available at a set date."
        />
      </dl>
    </div>
  );
}
