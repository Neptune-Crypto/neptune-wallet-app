import { useAllContacts } from "@/store/contact/hooks";
import { queryExecutionHistorys } from "@/store/execution/execution-slice";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { PendingSend } from "@/store/types";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { forgetPendingTransaction } from "@/utils/api/apis";
import { openConfirm } from "@/utils/confirm";
import { describeError } from "@/utils/error-text";
import { formatMoment } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { notify } from "@/utils/notify";
import { canSendAgain, recipientName } from "@/utils/sent";
import { Stack, Text } from "@mantine/core";
import { useState } from "react";

/**
 * Gives the coins of a payment that didn't go through back before it expires.
 * That does not cancel the payment, and the confirmation says so.
 */
export function useFreeCoins() {
  const dispatch = useAppDispatch();
  const { serverUrl } = useSettingActionData();
  const contacts = useAllContacts();
  const amountText = useAmountText();
  const [freeing, setFreeing] = useState(false);

  async function free(txid: string, onFreed?: () => void) {
    setFreeing(true);
    try {
      await forgetPendingTransaction({ serverUrl, txid });
      notify.success("They are available again.", "Coins freed");
      onFreed?.();
    } catch (error) {
      notify.error(undefined, describeError(error, "Please try again."), "Couldn't free the coins");
    }
    // After a failure too: the payment can have changed since it was shown.
    dispatch(queryExecutionHistorys({ serverUrl }));
    dispatch(queryWalletBalance({ serverUrl }));
    dispatch(queryWallets());
    setFreeing(false);
  }

  function confirmFree(send: PendingSend, onFreed?: () => void) {
    const { coins_amount, expires_at } = send.payment;
    const name = recipientName(send, contacts);
    const they = name.startsWith("the ") ? "they" : name;
    openConfirm({
      title: "Free the coins now?",
      children: (
        <Stack gap={12}>
          <Text>
            The {amountText(coins_amount)} NPT becomes available at once, for any use. This does not
            cancel the payment: it could still go through until {formatMoment(expires_at)}, though
            that is very unlikely.
          </Text>
          <Text>
            {canSendAgain(send)
              ? `If you still want to pay ${name}, use Send again instead. With a separate payment, ${they} could end up paid twice.`
              : `If you pay ${name} with a separate payment before then, ${they} could end up paid twice.`}
          </Text>
        </Stack>
      ),
      labels: { confirm: "Free the coins", cancel: "Keep it" },
      confirmProps: { color: "red" },
      onConfirm: () => free(send.txid, onFreed),
    });
  }

  return { confirmFree, freeing };
}
