import { reportError } from "@/utils/report-error";
import { isFulfilled, isRejected, Middleware, SerializedError } from "@reduxjs/toolkit";

/** What each thunk loads, in the words of the log. */
export const LOADS: Record<string, string> = {
  "/api/about/queryAboutInfo": "the version of the app",
  "/api/balance/queryWalletBalance": "the balance",
  "/api/contact/queryAllContacts": "contacts",
  "/api/execution/queryExecutionHistorys": "the payments that await confirmation",
  "/api/history/queryActivityHistory": "History",
  "/api/history/queryAvailableUtxosList": "the coins",
  "/api/incoming/queryIncomingPayments": "the payments on their way",
  "/api/log/queryLogMessages": "the log",
  "/api/settings/queryAutoLockMinutes": "the setting for the automatic lock",
  "/api/settings/queryCurrentPlatform": "the name of the operating system",
  "/api/settings/queryDataDir": "the data folder",
  "/api/settings/queryDiskCache": "the setting for the block cache",
  "/api/settings/queryDiskCacheFiles": "the files of the block cache",
  "/api/settings/queryFiatSetting": "the setting for fiat values",
  "/api/settings/queryLinkHandler": "which app opens payment links",
  "/api/settings/queryNptPrice": "the NPT price",
  "/api/settings/querySendPassword": "the setting for the password to send",
  "/api/sync/handleFinishBlockStatus": "the newest block",
  "/api/sync/queryLatestBlock": "the newest block",
  "/api/sync/querySyncBlockStatus": "the state of the scan",
  "/api/wallet/queryCurrentWallet": "the address of the account",
  "/api/wallet/queryCurrentWalletID": "which account is open",
  "/api/wallet/queryWallets": "the accounts list",
};

/** The level to log a failed load at, or null when the backend has logged it. */
export function failureLevel({ code }: SerializedError) {
  // The local API answered.
  if (code === "ERR_BAD_RESPONSE" || code === "ERR_BAD_REQUEST") return null;
  // It is not running, as while the wallet is locked.
  if (code === "ERR_NETWORK") return "debug";
  return "error";
}

/**
 * Logs the loads that fail, as pages only leave out what they could not load.
 * Many are repeated on a timer, so a failure that stays the same is logged once.
 */
export function logFailedLoads(report = reportError): Middleware {
  const last = new Map<string, string | undefined>();
  return () => (next) => (action) => {
    if (isFulfilled(action)) {
      last.delete(action.type.replace(/\/fulfilled$/, ""));
    } else if (isRejected(action)) {
      const type = action.type.replace(/\/rejected$/, "");
      const { error } = action;
      const level = failureLevel(error);
      if (type in LOADS && level && !(last.has(type) && last.get(type) === error.message)) {
        last.set(type, error.message);
        report(`Couldn't load ${LOADS[type]}`, error, level);
      }
    }
    return next(action);
  };
}
