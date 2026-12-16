import { removeExecutionTransactionHistory } from "@/store/execution/execution-slice";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { forgetPendingTransaction } from "@/utils/api/apis";
import { openConfirm } from "@/utils/confirm";
import { describeError } from "@/utils/error-text";
import { notify } from "@/utils/notify";
import { List, Stack, Text } from "@mantine/core";
import { useState } from "react";

/**
 * Forgetting a pending send only deletes this app's records of it (the entry
 * and its coins' pending-spent markers); it does not recall it from the
 * network. The confirmation says so, since "Forget" reads like "cancel".
 */
export function useForgetPending() {
  const dispatch = useAppDispatch();
  const { serverUrl } = useSettingActionData();
  const walletId = useCurrentWalledId();
  const [forgetting, setForgetting] = useState(false);

  async function forget(txid: string, onForgotten?: () => void) {
    const id = notify.loading("Forgetting transaction", "Releasing its coins…");
    setForgetting(true);
    try {
      await forgetPendingTransaction({ serverUrl, txid });
      dispatch(removeExecutionTransactionHistory({ txid, addressId: walletId, serverUrl }));
      // Forgetting frees the pending coins, so refetch what shows them.
      dispatch(queryWalletBalance({ serverUrl }));
      dispatch(queryWallets());
      notify.done(id, "Transaction forgotten", "Its coins are available again.");
      onForgotten?.();
    } catch (error) {
      notify.failed(id, "Couldn't forget transaction", describeError(error, "Please try again."));
    }
    setForgetting(false);
  }

  function confirmForget(txid: string, onForgotten?: () => void) {
    openConfirm({
      title: "Forget this pending transaction?",
      children: (
        <Stack gap={12}>
          <Text>
            Forgetting removes the transaction from this app's pending list. It does not cancel it:
            if it already reached the network, it can still confirm.
          </Text>
          <List size="sm" spacing={8}>
            <List.Item>
              <b>Coins are freed:</b> the coins it uses become available to spend again in this app.
            </List.Item>
            <List.Item>
              <b>If it still confirms:</b> those coins are spent after all, and any new transaction
              that reused them will fail.
            </List.Item>
          </List>
          <Text>
            Only forget a transaction you believe is permanently stuck or was never broadcast.
          </Text>
        </Stack>
      ),
      labels: { confirm: "Forget", cancel: "Cancel" },
      confirmProps: { color: "red" },
      onConfirm: () => forget(txid, onForgotten),
    });
  }

  return { confirmForget, forgetting };
}
