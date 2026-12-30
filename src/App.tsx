import { notify } from "@/utils/notify";
import { RestoreNotice, RestoreProgress, restoreNoticeText } from "@/utils/restore";
import { useAutoLock } from "@/utils/use-auto-lock";
import { useNptPriceUpdates } from "@/utils/use-fiat";
import "@mantine/charts/styles.css";
import "@mantine/core/styles.css";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import "./app.css";
import { ViewPort } from "./components/base/ViewPort";
import { UpdateProvider } from "./components/update/update-context";
import { UpdateHandler } from "./components/UpdateHandler"; // Path to the new component
import WindowTitlebarCard from "./components/windowTitlebarCard";
import {
  RESTORE_NOTICE_EVENT,
  RESTORE_PROGRESS_EVENT,
  SYNC_FINISH_EVENT,
  SYNC_HEIGHT_EVENT,
  SYNC_NEW_BLOCK_EVENT,
  SYNC_SENT_STATUS_EVENT,
} from "./constant";
import type { AppDispatch } from "./store";
import { queryAboutInfo } from "./store/about/about-slice";
import { checkAuthPassword, startRunRpcServer } from "./store/auth/auth-slice";
import { useAuth, useStartRpcServer } from "./store/auth/hooks";
import { queryAllContacts } from "./store/contact/contact-slice";
import { queryExecutionHistorys, updateSendState } from "./store/execution/execution-slice";
import { usePendingSends, useRequesetSendTransactionResponse } from "./store/execution/hooks";
import { useAppDispatch } from "./store/hooks";
import { queryIncomingPayments } from "./store/incoming/incoming-slice";
import { useCurrentPlatform, useSettingActionData } from "./store/settings/hooks";
import {
  queryAutoLockMinutes,
  queryCurrentPlatform,
  queryDataDir,
  queryDiskCache,
  queryFiatSetting,
  querySendPassword,
  querySettingActionData,
} from "./store/settings/settings-slice";
import { useAtTip, useRestoreNotice } from "./store/sync/hooks";
import {
  handleFinishBlockStatus,
  queryLatestBlock,
  querySyncBlockStatus,
  raiseLatestBlock,
  updateRestore,
  updateRestoreNotice,
  updateSyncedBlock,
} from "./store/sync/sync-slice";
import { useCurrentWalledId } from "./store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "./store/wallet/wallet-slice";
import { noteKey } from "./utils/sent";

// How often to look in the node's mempool for the account's payments.
const LOOK_INTERVAL_MS = 30_000;

function App() {
  const platform = useCurrentPlatform();
  if (platform == "android" || platform == "ios") {
    document.documentElement.style.setProperty("--body-radius", "0");
  }
  return (
    // UpdateProvider owns the single update check; UpdateHandler (startup prompt),
    // the About view, and the sidebar badge all read from it.
    <UpdateProvider>
      <UpdateHandler />
      <NotificationCard />
      <InitApp />
      <PaymentWatcher />
      <AutoLockWatcher />
      <NptPriceWatcher />
      <ViewPort />
      {/* After the page, so Tab reaches the window buttons last. */}
      <WindowTitlebarCard />
    </UpdateProvider>
  );
}
const InitApp = (): null => {
  const dispatch = useAppDispatch();
  const { hasAuth } = useAuth();
  const startedRpcServer = useStartRpcServer();
  const { serverUrl } = useSettingActionData();
  const currentWalletID = useCurrentWalledId();
  // The backend re-emits sync_finish every ~60s while idle at tip; only refetch
  // balances when the height actually advanced, or the Wallet page's loading
  // states flash on a once-a-minute heartbeat.
  const lastSyncedHeight = useRef<number | null>(null);
  const lastLiveBalance = useRef(0);
  const listening = useRef(false);
  useEffect(() => {
    // Same chain height, different account: the post-switch sync must refetch,
    // so the guard resets whenever the active account changes.
    lastSyncedHeight.current = null;
  }, [currentWalletID]);
  // A notice arrives as an event and again with each status request. It is
  // shown once.
  const restoreNotice = useRestoreNotice();
  const shownNotice = useRef("");
  useEffect(() => {
    const key = restoreNotice ? JSON.stringify(restoreNotice) : "";
    if (restoreNotice && key !== shownNotice.current) {
      const { title, message } = restoreNoticeText(restoreNotice);
      // Sticky: it can come long after the scan was started.
      notify.info(message, title, { sticky: true });
    }
    shownNotice.current = key;
  }, [restoreNotice]);
  useEffect(() => {
    dispatch(queryCurrentPlatform());
    dispatch(checkAuthPassword());
    // Plain config values that need no RPC server: read at start-up, so
    // Settings shows them from its first frame.
    dispatch(queryAutoLockMinutes());
    dispatch(queryDiskCache());
    dispatch(querySendPassword());
    dispatch(queryDataDir());
    dispatch(queryFiatSetting());
  }, [dispatch]);

  useEffect(() => {
    if (hasAuth) {
      dispatch(queryAboutInfo());
      dispatch(startRunRpcServer());
    }
  }, [hasAuth]);
  useEffect(() => {
    dispatch(querySettingActionData());
  }, [startedRpcServer]);

  useEffect(() => {
    if (serverUrl) {
      dispatch(queryLatestBlock({ serverUrl }));
      dispatch(querySyncBlockStatus({ serverUrl }));
      // Once, not after each unlock: the listeners stay while the wallet is
      // locked, as the lock screen shows the synced block.
      if (!listening.current) {
        listening.current = true;
        initEvent();
      }
    }
  }, [serverUrl]);

  function initEvent() {
    listen<number>(SYNC_HEIGHT_EVENT, (event) => {
      dispatch(updateSyncedBlock(event.payload));
      // The balance shows coins as the scan finds them, a few seconds late at
      // most.
      const now = Date.now();
      if (now - lastLiveBalance.current >= 3000) {
        lastLiveBalance.current = now;
        dispatch(queryWalletBalance({ serverUrl, quiet: true }));
      }
    });
    listen<number>(SYNC_NEW_BLOCK_EVENT, (event) => {
      // Fired as the wallet picks up a block, before it takes the spend lock to
      // process it, so this tip update survives a long proving run.
      dispatch(raiseLatestBlock(event.payload));
    });
    listen<number>(SYNC_FINISH_EVENT, (event) => {
      console.log("sync finish");
      // The payload is the wallet's cursor, so it reports real scanned progress.
      dispatch(handleFinishBlockStatus({ serverUrl, syncCursor: event.payload }));
      if (event.payload === lastSyncedHeight.current) return;
      const first = lastSyncedHeight.current === null;
      lastSyncedHeight.current = event.payload;
      // A processed block can confirm pending transactions and mint change;
      // refetch so available/pending figures update on whatever page is open.
      dispatch(queryWalletBalance({ serverUrl }));
      // Along with the balance, so that a payment moves from one to the other.
      dispatch(queryIncomingPayments({ serverUrl }));
      dispatch(queryExecutionHistorys({ serverUrl }));
      // The wallet skips a look that comes before the account's first round of
      // the sync, as the one right after a switch does.
      if (first) dispatch(lookForPayments(serverUrl));
      // The accounts table shows the cached per-account total, which the
      // backend rewrites just before emitting this event — refetch the list so
      // the table picks it up (e.g. an incoming tx found while syncing).
      dispatch(queryWallets());
    });
    listen<number>(SYNC_SENT_STATUS_EVENT, (event) => {
      dispatch(updateSendState(event.payload));
    });
    listen<RestoreProgress | null>(RESTORE_PROGRESS_EVENT, (event) => {
      dispatch(updateRestore(event.payload));
    });
    // Null withdraws the last notice, so that the same one can show again.
    listen<RestoreNotice | null>(RESTORE_NOTICE_EVENT, (event) => {
      dispatch(updateRestoreNotice(event.payload));
    });
  }
  return null;
};
// Looks in the node's mempool for payments to the account, and then at what
// became of those it sent.
const lookForPayments = (serverUrl: string) => async (dispatch: AppDispatch) => {
  await dispatch(queryIncomingPayments({ serverUrl, look: true }));
  dispatch(queryExecutionHistorys({ serverUrl }));
};
// Once the account is at the tip, and then at intervals and after each block,
// looks for payments on their way to it and for sent ones that the node no
// longer has.
const PaymentWatcher = (): null => {
  const dispatch = useAppDispatch();
  const { hasAuth } = useAuth();
  const { serverUrl } = useSettingActionData();
  const walletId = useCurrentWalledId();
  const atTip = useAtTip();
  const sent = usePendingSends().map(noteKey).join();
  useEffect(() => {
    if (!hasAuth || !serverUrl) return;
    dispatch(queryAllContacts());
    dispatch(queryExecutionHistorys({ serverUrl }));
  }, [dispatch, hasAuth, serverUrl, walletId]);
  // A payment's coins count again once it is dropped.
  useEffect(() => {
    if (!hasAuth || !serverUrl) return;
    dispatch(queryWalletBalance({ serverUrl, quiet: true }));
    dispatch(queryWallets());
  }, [dispatch, hasAuth, serverUrl, sent]);
  useEffect(() => {
    if (!hasAuth || !serverUrl || !atTip) return;
    const look = () => dispatch(lookForPayments(serverUrl));
    look();
    const timer = setInterval(look, LOOK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [dispatch, hasAuth, serverUrl, walletId, atTip]);
  return null;
};
// Mounted above ViewPort so the idle timer spans every page, and outside it so
// switching pages doesn't remount the watcher and restart the countdown.
const AutoLockWatcher = (): null => {
  useAutoLock();
  return null;
};
const NptPriceWatcher = (): null => {
  useNptPriceUpdates();
  return null;
};
const NotificationCard = (): null => {
  const requesTransactionResponse = useRequesetSendTransactionResponse();
  useEffect(() => {
    handleRequesTransactionResponse();
  }, [requesTransactionResponse]);
  function handleRequesTransactionResponse() {
    if (requesTransactionResponse.transaction) {
      // Same vocabulary as the send checklist's final step and the
      // "Transactions awaiting network confirmation" section the tx lands in.
      notify.success(
        "Now awaiting network confirmation.",
        requesTransactionResponse.again ? "Payment sent again" : "Transaction sent"
      );
    } else if (
      !requesTransactionResponse.transaction &&
      requesTransactionResponse.message &&
      // The Send page prompts just-in-time and retries for this case; don't also
      // surface it as a raw error toast.
      !requesTransactionResponse.requiresLustration
    ) {
      // Sticky: this lands after minutes of proving — the user has likely
      // tabbed away, and "did my money send?" must not expire unseen.
      notify.error(undefined, requesTransactionResponse.message, "Couldn't send transaction", {
        sticky: true,
      });
    }
  }
  return null;
};
export default App;
