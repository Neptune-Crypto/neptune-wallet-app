import Amount from "@/components/amount";
import CrossFade from "@/components/cross-fade";
import Fiat from "@/components/fiat";
import IncomingModal from "@/components/incoming-modal";
import InfoHint from "@/components/info-hint";
import { useAllContacts } from "@/store/contact/hooks";
import { usePendingSends } from "@/store/execution/hooks";
import { useIncomingPayments, useMempoolShown } from "@/store/incoming/hooks";
import {
  useBalanceData,
  useBalanceWalletId,
  useCurrentWalledId,
  useLoadingBalance,
  useWallets,
} from "@/store/wallet/hooks";
import { balanceParts } from "@/utils/balance";
import { useHideAmounts } from "@/utils/hide-amounts";
import { awaitedPayments, paymentSum } from "@/utils/incoming";
import { heldHint } from "@/utils/sent";
import { Tooltip } from "@mantine/core";
import {
  IconArrowDownLeft,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconEye,
  IconEyeOff,
  IconLock,
} from "@tabler/icons-react";
import BigNumber from "bignumber.js";
import { ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import classes from "./balanceCard.module.css";

interface PartProps {
  label: string;
  value: string;
  icon: ReactNode;
  hint?: string;
  /** The part a user acts on, set apart from the rest. */
  lead?: boolean;
  /** Its icon is orange, as for a payment in progress, unless it is zero. */
  inProgress?: boolean;
}

function Part({ label, value, icon, hint, lead, inProgress }: PartProps) {
  const zero = new BigNumber(value).isZero();
  const [hidden] = useHideAmounts();
  // While amounts are hidden, a zero looks like any other figure.
  const none = zero && !lead && !hidden;
  return (
    <div className={classes.part} data-lead={lead || undefined} data-zero={none || undefined}>
      <dt className={classes.name}>
        <span
          className={`icon-disc wide-only ${classes.disc}`}
          data-tone={inProgress && !zero ? "pending" : undefined}
          aria-hidden="true"
        >
          {icon}
        </span>
        <span className={classes.label}>{label}</span>
        {hint && <InfoHint topic={label} hint={hint} />}
      </dt>
      <dd className={classes.value}>
        <CrossFade value={value}>{none ? "None" : <Amount value={value} unit />}</CrossFade>
      </dd>
    </div>
  );
}

// What is on its way to the account. Opens the payment's details, or History
// when there are several.
function Incoming() {
  const awaited = awaitedPayments(useIncomingPayments());
  const shown = useMempoolShown();
  const [hidden] = useHideAmounts();
  const navigate = useNavigate();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const some = awaited.length > 0;
  // Without a look in the mempool, a zero would be a guess.
  const sum = some || shown ? paymentSum(awaited) : null;
  const none = !some && !hidden;

  function open() {
    if (awaited.length > 1) return navigate("/history");
    setPaymentId(awaited[0].id);
    setOpened(true);
  }

  const line = (
    <>
      <span className={classes.name}>
        <span
          className={`icon-disc wide-only ${classes.disc}`}
          data-tone={some ? "pending" : undefined}
          aria-hidden="true"
        >
          <IconArrowDownLeft size={14} />
        </span>
        <span className={classes.label}>Incoming</span>
        {some && <IconChevronRight size={14} aria-hidden="true" />}
        {shown === false && (
          <InfoHint
            topic="Incoming"
            hint="Your node doesn't show payments before a block has them."
          />
        )}
      </span>
      <span className={classes.value}>
        <CrossFade value={sum ?? ""}>
          {sum === null ? "–" : none ? "None" : <Amount value={sum} signed unit />}
        </CrossFade>
      </span>
    </>
  );

  return (
    <div className={classes.incoming}>
      {some ? (
        <button type="button" className={classes.part} onClick={open}>
          {line}
        </button>
      ) : (
        <div className={classes.part} data-zero={none || undefined}>
          {line}
        </div>
      )}
      <IncomingModal paymentId={paymentId} opened={opened} onClose={() => setOpened(false)} />
    </div>
  );
}

// The active account's total, and beside it the parts that add up to it, with
// what is incoming set apart below them.
// Available is the figure the Send page offers to spend.
export default function BalanceCard() {
  const loading = useLoadingBalance();
  const { total, available, held, locked } = balanceParts(useBalanceData());
  const [hidden, setHidden] = useHideAmounts();
  const holds = heldHint(usePendingSends(), held, useAllContacts());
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
        <Fiat value={total} />
      </div>
      <div className={`panel ${classes.side}`}>
        <dl className={classes.parts}>
          <Part lead label="Available" value={available} icon={<IconCheck size={14} />} />
          <Part
            inProgress
            label="Held by payments"
            value={held}
            icon={<IconClock size={14} />}
            hint={holds}
          />
          <Part
            label="Locked"
            value={locked}
            icon={<IconLock size={14} />}
            hint="Time-locked coins. They are yours, and become available at a set date."
          />
        </dl>
        <Incoming />
      </div>
    </div>
  );
}
