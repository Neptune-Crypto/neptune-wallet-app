import { ExecutionHistory } from "@/database/types/localhistory";
import { PaymentFilter, activityEntries } from "@/utils/activity";
import { requestActivityTransactions, requestAvailableUtxos } from "@/utils/api/apis";
import { HistoryData } from "@/utils/api/types";
import { reportError } from "@/utils/report-error";
import { getExecutionHistory } from "@/utils/storage";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { HistoryState, MerageHistory, UtxoItem } from "../types";

const initialState: HistoryState = {
  loadingActivityHistory: false,
  activityHistory: [],
  activityFor: null,
  inExecutionTx: null,
  loadingAvailableUtxos: false,
  availableUtxos: [],
  utxosFor: null,
};

const historySlice = createSlice({
  name: "history",
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder.addCase(queryActivityHistory.pending, (state) => {
      state.loadingActivityHistory = true;
    });
    builder.addCase(queryActivityHistory.rejected, (state) => {
      state.loadingActivityHistory = false;
    });
    builder.addCase(queryActivityHistory.fulfilled, (state, action) => {
      state.loadingActivityHistory = false;
      state.activityHistory = action.payload.data;
      state.activityFor = activityKey(action.meta.arg);
    });

    builder.addCase(queryAvailableUtxosList.pending, (state) => {
      state.loadingAvailableUtxos = true;
    });
    builder.addCase(queryAvailableUtxosList.rejected, (state) => {
      state.loadingAvailableUtxos = false;
    });
    builder.addCase(queryAvailableUtxosList.fulfilled, (state, action) => {
      state.loadingAvailableUtxos = false;
      state.availableUtxos = action.payload.data;
      state.utxosFor = utxosKey(action.meta.arg);
    });
  },
});
/** Which list a request asks for, to tell a refresh from a different list. */
export function activityKey(arg: {
  addressId: number;
  historyType?: string;
  filter?: PaymentFilter | null;
}) {
  return `${arg.addressId}:${arg.historyType ?? "All"}:${arg.filter?.address ?? ""}`;
}
export function utxosKey(arg: { addressId: number; sortType?: string; containLocked?: boolean }) {
  return `${arg.addressId}:${arg.sortType ?? "Amount"}:${!!arg.containLocked}`;
}

export const queryAvailableUtxosList = createAsyncThunk<
  { data: UtxoItem[] },
  { serverUrl: string; addressId: number; sortType?: string; containLocked?: boolean }
>(
  "/api/history/queryAvailableUtxosList",
  async ({ serverUrl, sortType = "Amount", containLocked = false }) => {
    let newList = [] as UtxoItem[];
    const res = await requestAvailableUtxos({ serverUrl });
    const data = res.data as UtxoItem[];
    if (sortType === "Amount") {
      data.sort((a, b) => Number(b.amount) - Number(a.amount));
    } else if (sortType === "Date") {
      data.sort((a, b) => b.confirm_height - a.confirm_height);
    }
    newList = data;
    if (!containLocked) {
      newList = data.filter((item) => !item.locked);
    }
    return {
      data: newList,
    };
  }
);

export const queryActivityHistory = createAsyncThunk<
  { data: MerageHistory[] },
  { serverUrl: string; addressId: number; historyType?: string; filter?: PaymentFilter | null }
>(
  "/api/history/queryActivityHistory",
  async ({ serverUrl, addressId, historyType = "All", filter }) => {
    const res = await requestActivityTransactions({ serverUrl });
    // If the send records cannot be read, the entries only lack fees and recipients.
    const sends = await getExecutionHistory({ addressId }).catch((error): ExecutionHistory[] => {
      reportError("Couldn't load the records of sent payments", error);
      return [];
    });
    const data = activityEntries((res.data as HistoryData[]) ?? [], sends, historyType, filter);
    return { data };
  }
);

export const {} = historySlice.actions;

export default historySlice.reducer;
