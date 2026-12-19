import { getCurrentWallet, getWalletAddress, getWallets } from "@/commands/wallet";
import { requestWalletBalance } from "@/utils/api/apis";
import { WalletBalanceData, WalletBalanceResponse } from "@/utils/api/types";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { Wallet, WalletState } from "../types";

const initialState: WalletState = {
  currentAddress: "",
  currentWalledId: -1,
  wallets: [],
  loadingWallets: false,

  loadingBalance: false,
  balanceData: {
    spendable_balance: "0",
    pending_change: "0",
    total_balance: "0",
  },
  balanceWalletId: -1,
  balanceSeq: 0,
  mnemonic: "",
  oneTimeWalletName: "",
  oneTimePassword: "",
};

const walletSlice = createSlice({
  name: "wallet",
  initialState,
  reducers: {
    setMnemonic: (state, action) => {
      state.mnemonic = action.payload;
    },
    setOneTimeWalletName: (state, action) => {
      state.oneTimeWalletName = action.payload;
    },
    setOneTimePassword: (state, action) => {
      state.oneTimePassword = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(queryWallets.pending, (state) => {
      state.loadingWallets = true;
    });
    builder.addCase(queryWallets.rejected, (state) => {
      state.loadingWallets = false;
    });
    builder.addCase(queryWallets.fulfilled, (state, action) => {
      state.loadingWallets = false;
      state.wallets = action.payload.data;
      state.currentAddress = action.payload.currentAddress;
      state.currentWalledId = action.payload.walletId;
    });
    builder.addCase(queryCurrentWalletID.fulfilled, (state, action) => {
      state.currentWalledId = action.payload.data;
    });
    builder.addCase(queryCurrentWallet.fulfilled, (state, action) => {
      state.currentAddress = action.payload.currentAddress;
    });

    // Quiet refreshes run every few seconds during a sync, and must not dim the
    // figures each time.
    builder.addCase(queryWalletBalance.pending, (state, action) => {
      if (!action.meta.arg.quiet) state.loadingBalance = true;
    });
    builder.addCase(queryWalletBalance.rejected, (state, action) => {
      if (!action.meta.arg.quiet) state.loadingBalance = false;
    });
    builder.addCase(queryWalletBalance.fulfilled, (state, action) => {
      if (!action.meta.arg.quiet) state.loadingBalance = false;
      // A slow response never replaces a newer one.
      if (action.payload.seq < state.balanceSeq) return;
      state.balanceSeq = action.payload.seq;
      state.balanceData = action.payload.data;
      state.balanceWalletId = action.payload.walletId;
    });
  },
});

export const queryWallets = createAsyncThunk<{
  data: Wallet[];
  currentAddress: string;
  walletId: number;
}>("/api/wallet/queryWallets", async () => {
  const res = await getWallets();
  const currentAddress = await getWalletAddress(0);
  const walletId = await getCurrentWallet();
  return {
    data: res as Wallet[],
    currentAddress,
    walletId,
  };
});
export const queryCurrentWalletID = createAsyncThunk<{ data: number }>(
  "/api/wallet/queryCurrentWalletID",
  async () => {
    const req = await getCurrentWallet();
    return {
      data: req,
    };
  }
);

let balanceRequests = 0;

export const queryWalletBalance = createAsyncThunk<
  { data: WalletBalanceData; walletId: number; seq: number },
  { serverUrl: string; quiet?: boolean }
>("/api/balance/queryWalletBalance", async ({ serverUrl }) => {
  const seq = ++balanceRequests;
  const req = await requestWalletBalance({ serverUrl });
  const balanceData = req.data as WalletBalanceResponse;
  return {
    data: {
      spendable_balance: amount_to_fixed(balanceData.spendable_balance),
      pending_change: amount_to_fixed(balanceData.pending_change),
      total_balance: amount_to_fixed(balanceData.total_balance),
    },
    walletId: balanceData.wallet_id,
    seq,
  };
});

function amount_to_fixed(amount: string) {
  if (!amount) return "0";
  let len = amount.length;
  return amount.substring(0, len - 30);
}

export const queryCurrentWallet = createAsyncThunk<{ currentAddress: string }>(
  "/api/wallet/queryCurrentWallet",
  async () => {
    const currentAddress = await getWalletAddress(0);
    return {
      currentAddress,
    };
  }
);

export const { setMnemonic, setOneTimeWalletName, setOneTimePassword } = walletSlice.actions;

export default walletSlice.reducer;
