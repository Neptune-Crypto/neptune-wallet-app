import { setCurrentWallet } from "@/commands/wallet";
import { useSending } from "@/store/execution/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { querySyncBlockStatus } from "@/store/sync/sync-slice";
import { Wallet } from "@/store/types";
import { useCurrentWalledId, useWallets } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { openConfirm } from "@/utils/confirm";
import { describeError } from "@/utils/error-text";
import { notify } from "@/utils/notify";
import { Text } from "@mantine/core";

// A send belongs to the account that started it, so the active account must
// not change, by a switch or by adding an account, until that send is out.
export function useSwitchAccount() {
  const dispatch = useAppDispatch();
  const { serverUrl } = useSettingActionData();
  const wallets = useWallets();
  const currentWalletID = useCurrentWalledId();
  const sending = useSending();

  /**
   * True, with a notice on screen, while a send is being created. `then` names
   * what the user can do afterwards, as in `Switch to "Savings"`.
   */
  function heldBySend(then: string): boolean {
    if (!sending) return false;
    const sender = wallets.find((w) => w.id === sending.walletId)?.name;
    openConfirm({
      title: "A transaction is being created",
      children: (
        <Text>
          {sender ? `"${sender}"` : "The active account"} is creating a transaction. {then} once it
          has been sent.
        </Text>
      ),
      labels: { confirm: "OK", cancel: "Cancel" },
      cancelProps: { display: "none" },
    });
    return true;
  }

  async function switchAccount(wallet: Wallet) {
    if (currentWalletID === wallet.id) return;
    if (heldBySend(`Switch to "${wallet.name}"`)) return;
    const id = notify.loading("Switching account", `Switching to "${wallet.name}"…`);
    try {
      await setCurrentWallet(wallet.id);
    } catch (error) {
      notify.failed(id, "Couldn't switch account", describeError(error, "Please try again."));
      return;
    }
    setTimeout(() => {
      dispatch(querySyncBlockStatus({ serverUrl }));
      dispatch(queryWallets());
      dispatch(queryWalletBalance({ serverUrl }));
    }, 200);
    notify.done(id, "Account switched", `Switched to "${wallet.name}".`);
  }

  return { switchAccount, heldBySend };
}
