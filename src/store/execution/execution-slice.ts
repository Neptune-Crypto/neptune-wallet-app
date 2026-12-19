import { ExecutionHistory } from "@/database/types/localhistory";
import { requestPendingTransactions, sendTransactionRequest } from "@/utils/api/apis";
import {
  PendingTransaction,
  SendInputItem,
  SendTransactionParam,
  SendTransactionResponse,
} from "@/utils/api/types";
import { describeError, rawErrorText } from "@/utils/error-text";
import { addExecutionHistory, deleteExecutionHistory, getExecutionHistory } from "@/utils/storage";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { ExecutionState } from "../types";
const initialState: ExecutionState = {
  loadingExecution: false,
  executionData: [],
  executionAddressId: -1,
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
    builder.addCase(addExecutionTransactionHistory.fulfilled, (state, action) => {
      state.executionData = action.payload.data;
      state.executionAddressId = action.meta.arg.addressId;
    });

    builder.addCase(queryExecutionHistorys.pending, (state) => {
      state.loadingExecution = true;
    });
    builder.addCase(queryExecutionHistorys.rejected, (state) => {
      state.loadingExecution = false;
    });
    builder.addCase(queryExecutionHistorys.fulfilled, (state, action) => {
      state.loadingExecution = false;
      state.executionData = action.payload.data;
      state.executionAddressId = action.meta.arg.addressId;
    });
    builder.addCase(removeExecutionTransactionHistory.fulfilled, (state, action) => {
      state.executionData = action.payload.data;
      state.executionAddressId = action.meta.arg.addressId;
    });
    builder.addCase(requestSedExecutionTransaction.pending, (state, action) => {
      state.executionPending = true;
      state.sending = {
        requestId: action.meta.requestId,
        startedAt: Date.now(),
        walletId: action.meta.arg.currentWalletID,
        recipients: action.meta.arg.sendInputs,
        fee: action.meta.arg.param.fee,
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
      state.executionData = action.payload.newLocalHistory;
      state.executionAddressId = action.meta.arg.currentWalletID;
      state.send_state = "";
      state.executionPending = false;
      state.sending = null;
    });
  },
});

export const queryExecutionHistorys = createAsyncThunk<
  { data: ExecutionHistory[] },
  { addressId: number; serverUrl: string }
>("/api/execution/queryExecutionHistorys", async ({ addressId, serverUrl }) => {
  const res = await queryPendingTransactions(addressId, serverUrl);
  return {
    data: res,
  };
});

async function queryPendingTransactions(addressId: number, serverUrl: string) {
  let newLocalHistory = [] as ExecutionHistory[];
  let localHistory = [] as ExecutionHistory[];
  let pendingHistory = [] as PendingTransaction[];
  try {
    localHistory = await getExecutionHistory({ addressId });
    let req = await requestPendingTransactions({ serverUrl });
    pendingHistory = req.data;
    if (pendingHistory && pendingHistory.length > 0) {
      if (localHistory && localHistory.length > 0) {
        pendingHistory.forEach((item) => {
          let tx_id = item.tx_id;
          let findLocalHistory = localHistory.find((history) => history.txid === tx_id);
          if (findLocalHistory) {
            newLocalHistory.push({
              ...findLocalHistory,
              outputs: findLocalHistory.status ? JSON.parse(findLocalHistory.status) : [],
              status: item.status,
            });
          }
        });
      } else {
        pendingHistory.forEach((item) => {
          let tx_id = item.tx_id;
          let status = item.status;
          newLocalHistory.push({
            txid: tx_id,
            timestamp: 0,
            height: 0,
            addressId: addressId,
            address: "",
            fee: "",
            priorityFee: "",
            status,
            outputs: [],
            batchOutput: [],
          });
        });
      }
    }
  } catch (error: any) {
    console.log(error);
  }
  return newLocalHistory;
}

export const addExecutionTransactionHistory = createAsyncThunk<
  { data: ExecutionHistory[] },
  { history: ExecutionHistory; serverUrl: string; addressId: number }
>("/api/execution/addExecutionTransactionHistory", async ({ addressId, history, serverUrl }) => {
  let newLocalHistory = [] as ExecutionHistory[];
  try {
    await addExecutionHistory({ localHistory: history });
    newLocalHistory = await queryPendingTransactions(addressId, serverUrl);
  } catch (error) {}
  return {
    data: newLocalHistory,
  };
});

export const removeExecutionTransactionHistory = createAsyncThunk<
  { data: ExecutionHistory[] },
  { txid: string; addressId: number; serverUrl: string }
>("/api/execution/removeExecutionTransactionHistory", async ({ txid, addressId, serverUrl }) => {
  await deleteExecutionHistory({ txid });
  const res = await queryPendingTransactions(addressId, serverUrl);
  return {
    data: res,
  };
});

export const requestSedExecutionTransaction = createAsyncThunk<
  { data: any; newLocalHistory: ExecutionHistory[] },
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
    let newLocalHistory = [] as ExecutionHistory[];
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
        try {
          await addExecutionHistory({ localHistory: history });
          newLocalHistory = await queryPendingTransactions(currentWalletID, serverUrl);
        } catch (error) {}
      } else {
        // Shown as the body under the "Couldn't send transaction" toast title,
        // so it carries the next step, not a restatement of the failure.
        message = "Please try again.";
      }
    } catch (error: any) {
      // The backend's reason in readable words, or failing that a next step.
      reason = rawErrorText(error);
      message = describeError(error, "Please try again.");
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
      },
      newLocalHistory,
    };
  }
);

export const { updateSendState, sendStopped } = executionSlice.actions;

export default executionSlice.reducer;
