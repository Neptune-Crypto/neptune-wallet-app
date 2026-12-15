import { ExecutionHistory } from "@/database/types/localhistory";
import { requestActivityTransactions, requestAvailableUtxos } from "@/utils/api/apis";
import { HistoryData, ReceivedOn } from "@/utils/api/types";
import { bigNumberPlusToString } from "@/utils/common";
import { amount_to_positive_fixed } from "@/utils/math-util";
import { getExecutionHistory } from "@/utils/storage";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { format } from "date-fns";
import { DayHistory, HistoryState, HistoryUtxo, MerageHistory, UtxoItem } from "../types";

const initialState: HistoryState = {
  loadingActivityHistory: false,
  activityHistory: [],
  activityFor: null,
  perDay: [],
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
      state.perDay = action.payload.perDay;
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
export function activityKey(arg: { addressId: number; historyType?: string }) {
  return `${arg.addressId}:${arg.historyType ?? "All"}`;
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
  { data: MerageHistory[]; perDay: DayHistory[] },
  { serverUrl: string; addressId: number; historyType?: string }
>("/api/history/queryActivityHistory", async ({ serverUrl, addressId, historyType = "All" }) => {
  const res = await requestActivityTransactions({ serverUrl });
  const data = res.data as HistoryData[];
  let merageHistorys = await handleTransaction(data, addressId, historyType);
  if (merageHistorys && merageHistorys.length > 0) {
    merageHistorys.sort((a, b) => b.timestamp - a.timestamp);
  }
  let perDay = getTotalPerDay(merageHistorys);
  return {
    data: merageHistorys,
    perDay,
  };
});

// Rolling window for the activity chart, including today. 30 days is the standard
// "last 30 days" convention; wallet activity is often sparse, so a generous window
// keeps the chart useful at no extra data cost — the full history is already in
// memory; this only changes the bucketing.
const CHART_WINDOW_DAYS = 30;

function getTotalPerDay(activitys: MerageHistory[]) {
  let timestamp = new Date().getTime();
  let perDay = [] as DayHistory[];

  for (let i = 0; i < CHART_WINDOW_DAYS; i++) {
    perDay.push({
      start_height: 0,
      end_height: 0,
      Received: 0,
      Sent: 0,
      timestamp: timestamp - i * 24 * 60 * 60 * 1000,
      data: i === 0 ? "Today" : format(new Date(timestamp - i * 24 * 60 * 60 * 1000), "d MMM"),
    });
  }
  perDay.reverse();

  activitys.forEach((activity) => {
    for (let i = 0; i < perDay.length; i++) {
      if (
        new Date(activity.timestamp).toLocaleDateString() ===
        new Date(perDay[i].timestamp).toLocaleDateString()
      ) {
        if (activity.changeAmount.startsWith("-")) {
          perDay[i].Sent += Number(activity.changeAmount.substring(2));
        } else {
          perDay[i].Received += Number(activity.changeAmount.substring(2));
        }
        if (activity.height < perDay[i].start_height || perDay[i].start_height === 0) {
          perDay[i].start_height = activity.height;
        }
        if (activity.height > perDay[i].end_height) {
          perDay[i].end_height = activity.height;
        }
      }
    }
  });

  // Keep the full window (including days with no transactions) so the chart
  // x-axis stays a continuous timeline instead of collapsing gaps. But if the
  // whole window is empty, return nothing so the chart hides entirely.
  const hasActivity = perDay.some((item) => item.end_height !== 0);
  return hasActivity ? perDay : [];
}

async function handleTransaction(data: HistoryData[], addressId: number, historyType: string) {
  let merageHistorys = [] as MerageHistory[];
  let localHistory: ExecutionHistory[] = [];
  let queryHistory = data;
  try {
    localHistory = await getExecutionHistory({ addressId });
  } catch (error) {}
  let newQueryHistory = [] as HistoryData[];
  queryHistory &&
    queryHistory.length > 0 &&
    queryHistory.forEach((element) => {
      let hasHeight = newQueryHistory.find((item) => item.height === element.height);
      if (hasHeight) {
        let newAmount = bigNumberPlusToString(hasHeight.amount, element.amount);
        hasHeight.amount = newAmount;
        if (element.txid) {
          hasHeight.txid = element.txid;
        }
      } else {
        newQueryHistory.push({ ...element });
      }
    });
  newQueryHistory &&
    newQueryHistory.forEach((element) => {
      let hasTxId = element.txid && element.txid != "";
      let history = {} as MerageHistory;
      if (hasTxId) {
        let findHistoryByID =
          localHistory &&
          localHistory.length > 0 &&
          localHistory.find((item) => item.txid === element.txid);
        if (findHistoryByID) {
          history.fee = findHistoryByID.fee;
          history.priorityFee = findHistoryByID.priorityFee;
          history.form = findHistoryByID.address;
          history.outputs = findHistoryByID.outputs;
          history.batchOutput = findHistoryByID.batchOutput;
        }
        history.txid = element.txid;
      }
      let amount = amount_to_positive_fixed(element.amount);
      let isPositive = !(element.amount && element.amount.startsWith("-"));
      if (isPositive) {
        history.message = "Received " + amount;
      } else {
        history.message = "Sent " + amount;
      }
      history.changeAmount = isPositive ? "+ " + amount : "- " + amount;
      history.timestamp = element.timestamp;
      history.height = element.height;
      history.index = element.index;
      history.release_date = element.release_date;
      history.utxos = findUtxoHistoryByHeight(data, element.height);
      history.receivedOn = receivedOnAt(data, element.height);
      if (historyType == "Sent") {
        if (!isPositive) {
          merageHistorys.push(history);
        }
      } else if (historyType == "Received") {
        if (isPositive) {
          merageHistorys.push(history);
        }
      } else {
        merageHistorys.push(history);
      }
    });
  return merageHistorys;
}

function findUtxoHistoryByHeight(data: HistoryData[], height: number) {
  let utxoHistorys = [] as HistoryUtxo[];
  let newList = data.filter((item) => item.height === height);
  newList &&
    newList.forEach((element) => {
      utxoHistorys.push({
        id: element.index,
        amount: element.amount,
      });
    });
  return utxoHistorys;
}

function receivedOnAt(data: HistoryData[], height: number) {
  const keys: ReceivedOn[] = [];
  data.forEach(({ height: at, received_on: key }) => {
    if (at !== height || !key) return;
    const known = keys.some((k) => k.key_type === key.key_type && k.key_index === key.key_index);
    if (!known) keys.push(key);
  });
  return keys;
}

export const {} = historySlice.actions;

export default historySlice.reducer;
