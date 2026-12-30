import { useSettingActionData } from "@/store/settings/hooks.ts";
import { useBalanceData, useBalanceWalletId, useCurrentWalledId } from "@/store/wallet/hooks.ts";
import { coinsNeededRequest } from "@/utils/api/apis.ts";
import { CoinsNeeded } from "@/utils/api/types.ts";
import { amountWithinLimit, exceedsCoinLimit } from "@/utils/coin-limit";
import { formatAmount } from "@/utils/format";
import { useHideAmounts } from "@/utils/hide-amounts";
import { reportError } from "@/utils/report-error";
import { Button, Text } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useEffect, useState } from "react";

interface Props {
  /** Amounts plus fee. */
  total: string;
  fee: string;
  /** How many coins the send has to spend, whatever its total. */
  selectedCoins: number;
  /** Whether those are the coins of an earlier try, not a selection by hand. */
  again: boolean;
  /** Whether there is one recipient, whose amount the button can replace. */
  single: boolean;
  onUse: (amount: string) => void;
}

/** Warns when a send takes more coins than it should. */
export default function CoinNote({ total, fee, selectedCoins, again, single, onUse }: Props) {
  const { serverUrl } = useSettingActionData();
  const [amountsHidden] = useHideAmounts();
  const walletId = useCurrentWalledId();
  const balanceWalletId = useBalanceWalletId();
  const spendable = useBalanceData()?.spendable_balance;
  const [needed, setNeeded] = useState<CoinsNeeded>();
  const [settledTotal] = useDebouncedValue(total, 350);

  useEffect(() => setNeeded(undefined), [walletId]);

  // The balance is a dependency because the coins change with it. Until it is
  // this account's, the backend may still be on the previous account.
  useEffect(() => {
    if (!serverUrl || balanceWalletId !== walletId) return;
    let cancelled = false;
    coinsNeededRequest({ serverUrl, total: settledTotal })
      .then((response) => {
        if (!cancelled) setNeeded(response.data);
      })
      .catch((error) => {
        reportError("Couldn't count the coins for the send", error);
        if (!cancelled) setNeeded(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [serverUrl, settledTotal, walletId, balanceWalletId, spendable]);

  if (!needed) return null;
  const selected = selectedCoins > 0;
  if (selected ? selectedCoins <= needed.limit : !exceedsCoinLimit(needed, total)) return null;

  const fits = selected ? undefined : amountWithinLimit(needed, fee);
  let advice = "";
  if (selected) advice = again ? "" : "Select fewer coins.";
  else if (fits && (single || amountsHidden)) advice = "Send part now, the rest after.";
  else if (fits) advice = `Up to ${formatAmount(fits)} NPT fits in one send.`;

  return (
    <div className="note" data-tone="warning" style={{ alignItems: "center" }}>
      <IconAlertTriangle size={18} />
      <span style={{ flex: 1 }}>
        <Text span inherit fw={620}>
          {selected
            ? `${again ? "Your first try spends" : "You selected"} ${selectedCoins} coins.`
            : `This send needs ${needed.coins} coins.`}
        </Text>{" "}
        Above {needed.limit}, {selected ? "the send" : "it"} may take very long, use a lot of memory
        and never confirm. {advice}
      </span>
      {fits && single && (
        <Button size="compact-sm" variant="default" onClick={() => onUse(fits)}>
          {amountsHidden ? "Use what fits" : `Use ${formatAmount(fits)}`}
        </Button>
      )}
    </div>
  );
}
