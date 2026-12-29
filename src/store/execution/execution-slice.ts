import { ExecutionHistory } from "@/database/types/localhistory";
import { requestPendingTransactions, sendTransactionRequest } from "@/utils/api/apis";
import { SendInputItem, SendTransactionParam, SendTransactionResponse } from "@/utils/api/types";
import { describeError, rawErrorText } from "@/utils/error-text";
import { reportError } from "@/utils/report-error";
import { addExecutionHistory, getExecutionHistory } from "@/utils/storage";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { ExecutionState, PendingSend } from "../types";
const initialState: ExecutionState = {
  loadingExecution: false,
  executionData: [],
  executionAddressId: -1,
  executionSeq: 0,
  send_state: "",
  executionPending: false,
  sending: null,
  requesetSendTransactionResponse: {
    transaction: null,
    message: "",
  },
};

const executionSlice = createSlice({
  name: "execution",
  initialState,
  reducers: {
    updateSendState: (state, action) => {
      state.send_state = action.payload;
    },
    sendStopped: (state) => {
      state.executionPending = false;
      state.sending = null;
      state.send_state = "";
    },
  },
  extraReducers: (builder) => {
    builder.addCase(queryExecutionHistorys.pending, (state) => {
      state.loadingExecution = true;
    });
    builder.addCase(queryExecutionHistorys.rejected, (state) => {
      state.loadingExecution = false;
    });
    builder.addCase(queryExecutionHistorys.fulfilled, (state, action) => {
      state.loadingExecution = false;
      showPending(state, action.payload);
    });
    builder.addCase(requestSedExecutionTransaction.pending, (state, action) => {
      state.executionPending = true;
      state.sending = {
        requestId: action.meta.requestId,
        startedAt: Date.now(),
        walletId: action.meta.arg.currentWalletID,
        recipients: action.meta.arg.sendInputs,
        fee: action.meta.arg.param.fee,
        replaces: action.meta.arg.param.replaces,
      };
    });
    builder.addCase(requestSedExecutionTransaction.rejected, (state, action) => {
      if (state.sending?.requestId !== action.meta.requestId) return;
      state.executionPending = false;
      state.sending = null;
    });
    builder.addCase(requestSedExecutionTransaction.fulfilled, (state, action) => {
      // A stopped send has nothing to report.
      if (state.sending?.requestId !== action.meta.requestId) return;
      state.requesetSendTransactionResponse = action.payload.data;
      const { pending } = action.payload;
      if (pending) showPending(state, pending);
      state.send_state = "";
      state.executionPending = false;
      state.sending = null;
    });
  },
});

interface PendingSends {
  data: PendingSend[];
  walletId: number;
  seq: number;
}

function showPending(state: ExecutionState, { data, walletId, seq }: PendingSends) {
  // A slow response never replaces a newer one.
  if (seq < state.executionSeq) return;
  state.executionSeq = seq;
  state.executionData = data;
  state.executionAddressId = walletId;
}

let pendingRequests = 0;

export const queryExecutionHistorys = createAsyncThunk<PendingSends, { serverUrl: string }>(
  "/api/execution/queryExecutionHistorys",
  ({ serverUrl }) => queryPendingTransactions(serverUrl)
);

async function queryPendingTransactions(serverUrl: string): Promise<PendingSends> {
  const seq = ++pendingRequests;
  const { payments, wallet_id } = (await requestPendingTransactions({ serverUrl })).data;
  const records = payments.length > 0 ? await getExecutionHistory({ addressId: wallet_id }) : [];
  const data = payments.map((payment) => {
    const record = records.find(({ txid }) => txid === payment.tx_id);
    return { ...(record ?? unknownSend(payment.tx_id, wallet_id)), payment };
  });
  return { data, walletId: wallet_id, seq };
}

// For a send this app has no record of.
function unknownSend(txid: string, addressId: number): ExecutionHistory {
  return {
    txid,
    timestamp: 0,
    height: 0,
    addressId,
    address: "",
    fee: "",
    priorityFee: "",
    outputs: [],
    batchOutput: [],
  };
}

export const requestSedExecutionTransaction = createAsyncThunk<
  { data: any; pending?: PendingSends },
  {
    serverUrl: string;
    param: SendTransactionParam;
    sendInputs: SendInputItem[];
    syncedBlock: number;
    currentWalletID: number;
    currentAddress: string;
  }
>(
  "/api/execution/requestSedExecutionTransaction",
  async ({ serverUrl, param, sendInputs, currentWalletID, currentAddress, syncedBlock }) => {
    let transaction = null;
    let message = "";
    let reason = "";
    let pending: PendingSends | undefined;
    try {
      const rep = await sendTransactionRequest({ serverUrl, param });
      if (rep.data) {
        transaction = rep.data as SendTransactionResponse;
        let history = {
          txid: transaction.txid,
          timestamp: new Date().getTime(),
          height: syncedBlock,
          addressId: currentWalletID,
          address: currentAddress,
          fee: param.fee,
          priorityFee: "",
          status: "",
          outputs: transaction.outputs,
          batchOutput: sendInputs,
        } as ExecutionHistory;
        await addExecutionHistory({ localHistory: history });
      } else {
        // Shown as the body under the "Couldn't send transaction" toast title,
        // so it carries the next step, not a restatement of the failure.
        message = "Please try again.";
      }
    } catch (error: any) {
      // The backend's reason in readable words, or failing that a next step.
      reportError("Couldn't send a payment", error);
      reason = rawErrorText(error);
      message = describeError(error, "Please try again.");
    }
    // After a failure too: another try fails when the first one went through.
    try {
      pending = await queryPendingTransactions(serverUrl);
    } catch (error) {
      reportError("Couldn't load the payments that await confirmation", error);
    }

    // The backend rejects with a "lustration" message when the chosen inputs are
    // old enough that the protocol requires publishing them (their amount and owning
    // address) to spend them. Surface it as a flag so the Send page can prompt
    // just-in-time (rather than an always-on "Accept lustrations" checkbox) and
    // retry with acceptance.
    const requiresLustration = /lustrat/i.test(reason);

    return {
      data: {
        transaction,
        message: message,
        requiresLustration,
        again: param.replaces !== undefined,
      },
      pending,
    };
  }
);

export const { updateSendState, sendStopped } = executionSlice.actions;

export default executionSlice.reducer;
