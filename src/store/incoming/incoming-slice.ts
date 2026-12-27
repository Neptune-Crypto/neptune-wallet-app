import { requestIncomingPayments } from "@/utils/api/apis";
import { IncomingPayments } from "@/utils/api/types";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { IncomingPaymentsState } from "../types";

const initialState: IncomingPaymentsState = {
  payments: [],
  walletId: -1,
  mempoolShown: null,
};

const incomingSlice = createSlice({
  name: "incoming",
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder.addCase(queryIncomingPayments.fulfilled, (state, action) => {
      state.payments = action.payload.payments;
      state.walletId = action.payload.wallet_id;
      state.mempoolShown = action.payload.mempool_shown;
    });
  },
});

/** `look` has the wallet look in the node's mempool first. */
export const queryIncomingPayments = createAsyncThunk<
  IncomingPayments,
  { serverUrl: string; look?: boolean }
>("/api/incoming/queryIncomingPayments", async (arg) => {
  const res = await requestIncomingPayments(arg);
  return res.data;
});

export default incomingSlice.reducer;
