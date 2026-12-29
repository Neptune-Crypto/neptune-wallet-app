import {
  LATEST_BLOCKHEIGHT,
  MEMPOOL_INCOMING,
  SCAN_BLOCK_STATE,
  WALLET_ACTIVITY_HISTORY,
  WALLET_AVAILABLE_UTXOS,
  WALLET_BALANCE,
  WALLET_COINS_NEEDED,
  WALLET_FORGET_TX,
  WALLET_INCOMING,
  WALLET_PENDING_HISTORY,
  WALLET_REMOVE_EXPIRED,
  WALLET_REQUIRES_LUSTRATION,
  WALLET_SEND_TRANSACTION,
  WALLET_STOP_SEND,
} from "@/constant";
import service, { url } from "@/utils/api/service";
import { handleServiceUrl } from "../url";
import { CoinsNeeded, IncomingPayments, SendTransactionParam, SentPayments } from "./types";

export const requestLatestBlock = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${LATEST_BLOCKHEIGHT}`),
    method: "GET",
  });
};

export const requestStartScanBlockStatus = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${SCAN_BLOCK_STATE}`),
    method: "GET",
  });
};

export const requestWalletBalance = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_BALANCE}`),
    method: "GET",
  });
};

export const requestActivityTransactions = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_ACTIVITY_HISTORY}`),
    method: "GET",
  });
};

/** `look` has the wallet look in the node's mempool first. */
export const requestIncomingPayments = ({
  serverUrl,
  look = false,
}: {
  serverUrl: string;
  look?: boolean;
}) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service<IncomingPayments>({
    url: url(`${rpc}${look ? MEMPOOL_INCOMING : WALLET_INCOMING}`),
    method: "GET",
  });
};

export const requestPendingTransactions = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service<SentPayments>({
    url: url(`${rpc}${WALLET_PENDING_HISTORY}`),
    method: "GET",
  });
};

export const forgetPendingTransaction = ({
  serverUrl,
  txid,
}: {
  serverUrl: string;
  txid: string;
}) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_FORGET_TX}${txid}`),
    method: "GET",
  });
};

/** For a sent payment, `id` is its transaction ID. */
export const removeExpiredPayment = ({ serverUrl, id }: { serverUrl: string; id: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_REMOVE_EXPIRED}${id}`),
    method: "GET",
  });
};

export const sendTransactionRequest = ({
  serverUrl,
  param,
}: {
  serverUrl: string;
  param: SendTransactionParam;
}) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_SEND_TRANSACTION}`),
    method: "POST",
    data: { ...param },
  });
};

// Answers "stopped", "broadcasting" (too late) or "no_send".
export const stopSendRequest = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_STOP_SEND}`),
    method: "POST",
  });
};

// Cheap pre-check: reports whether a send with these params requires lustration,
// without running the (minutes-long) proving step. Response body is
// { requires_lustration, input_ids } — the flag plus the ids of the inputs to pin.
export const requiresLustrationRequest = ({
  serverUrl,
  param,
}: {
  serverUrl: string;
  param: SendTransactionParam;
}) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_REQUIRES_LUSTRATION}`),
    method: "POST",
    data: { ...param },
  });
};

/** `total` is the amounts plus the fee, in NPT. */
export const coinsNeededRequest = ({ serverUrl, total }: { serverUrl: string; total: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service<CoinsNeeded>({
    url: url(`${rpc}${WALLET_COINS_NEEDED}`),
    method: "POST",
    data: { total },
  });
};

export const requestAvailableUtxos = ({ serverUrl }: { serverUrl: string }) => {
  let { rpc } = handleServiceUrl(serverUrl);
  return service({
    url: url(`${rpc}${WALLET_AVAILABLE_UTXOS}`),
    method: "GET",
  });
};
