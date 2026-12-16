import Amount from "@/components/amount";
import CrossFade from "@/components/cross-fade";
import {
  useBalanceData,
  useBalanceWalletId,
  useCurrentWalledId,
  useLoadingBalance,
  useWallets,
} from "@/store/wallet/hooks";
import { balanceParts } from "@/utils/balance";
import { useHideAmounts } from "@/utils/hide-amounts";
import { Tooltip } from "@mantine/core";
import { IconEye, IconEyeOff, IconInfoCircle } from "@tabler/icons-react";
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
  const [hidden] = useHideAmounts();
  return (
    <div
      className={classes.part}
      data-lead={lead || undefined}
      // A dimmed line would tell a hidden zero from a hidden figure.
      data-zero={(zero && !lead && !hidden) || undefined}
    >
      <dt>
        <span className={classes.label}>{label}</span>
        {hint && (
          <Tooltip label={hint} multiline w={280} position="top">
            <IconInfoCircle size={14} color="var(--ink-3)" style={{ cursor: "help" }} />
          </Tooltip>
        )}
      </dt>
      <dd>
        <CrossFade value={value}>
          <Amount value={value} />
        </CrossFade>
      </dd>
    </div>
  );
}

// The active account's total, and beside it the parts that add up to it.
// Available is the figure the Send page offers to spend.
export default function BalanceCard() {
  const loading = useLoadingBalance();
  const { total, available, awaiting, locked } = balanceParts(useBalanceData());
  const [hidden, setHidden] = useHideAmounts();
  // The account the figure was read from: right after a switch, still the
  // previous one. Before the first figure, the active account.
  const balanceWalletId = useBalanceWalletId();
  const currentWalletId = useCurrentWalledId();
  const nameId = balanceWalletId >= 0 ? balanceWalletId : currentWalletId;
  const name = useWallets()?.find((w) => w.id === nameId)?.name;
  const label = name ? `${name} balance` : "Balance";

  return (
    // A refresh, after an account switch for example, dims the figures in place.
    <div className={classes.cards} data-loading={loading || undefined}>
      <div className={classes.total}>
        <Tooltip label={hidden ? "Show amounts" : "Hide amounts"} position="left">
          <button
            type="button"
            className={classes.eye}
            aria-label="Hide amounts"
            aria-pressed={hidden}
            onClick={() => setHidden(!hidden)}
          >
            {hidden ? <IconEyeOff size={18} /> : <IconEye size={18} />}
          </button>
        </Tooltip>
        <span className={classes.totalLabel} title={label}>
          {name ? (
            <>
              <span className={classes.accountName}>{name}</span>&nbsp;balance
            </>
          ) : (
            label
          )}
        </span>
        <span className={classes.figure}>
          <CrossFade value={total}>
            <Amount value={total} unit />
          </CrossFade>
        </span>
      </div>
      <dl className={`panel ${classes.parts}`}>
        <Part lead label="Available" value={available} />
        <Part
          label="Awaiting confirmation"
          value={awaiting}
          hint="Coins coming back to you from a transaction that is not confirmed yet, such as change. They become available when it confirms."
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
