import { requestLatestBlock, requestStartScanBlockStatus } from "@/utils/api/apis";
import { RestoreNotice, RestoreProgress } from "@/utils/restore";
import { createAsyncThunk, createSlice, PayloadAction } from "@reduxjs/toolkit";
import { SyncState } from "../types";

const initialState: SyncState = {
  latestBlock: 0,
  syncing: false,
  syncedBlock: 0,
  syncPercentage: 0,
  syncingData: {
    height: 0,
    syncing: false,
    updated_to_tip: false,
  },
  restore: null,
  restoreNotice: null,
};

const syncSlice = createSlice({
  name: "sync",
  initialState,
  reducers: {
    updateSyncedBlock: (state, action) => {
      state.syncedBlock = action.payload;
    },
    raiseLatestBlock: (state, action) => {
      // Max, not assign: the payload is the block the wallet is about to process,
      // which during a catch up trails the node's tip and would drag it backwards.
      state.latestBlock = Math.max(state.latestBlock, action.payload);
    },
    syncFinishBlock: (state, action) => {
      state.syncedBlock = action.payload;
      state.latestBlock = action.payload;
    },
    updateRestore: (state, action: PayloadAction<RestoreProgress | null>) => {
      state.restore = action.payload;
    },
    updateRestoreNotice: (state, action: PayloadAction<RestoreNotice | null>) => {
      state.restoreNotice = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(queryLatestBlock.fulfilled, (state, action) => {
      state.latestBlock = action.payload.data;
    });
    builder.addCase(querySyncBlockStatus.fulfilled, (state, action) => {
      state.syncingData = action.payload.data;
      state.syncedBlock = action.payload.syncedBlock;
      // A window opened after the events were sent gets these here.
      state.restore = action.payload.data.restore ?? null;
      state.restoreNotice = action.payload.data.restore_notice ?? null;
    });
    builder.addCase(handleFinishBlockStatus.fulfilled, (state, action) => {
      // syncedBlock comes from the event's cursor, never the node tip, so it
      // cannot report blocks that were not scanned. The per block events are
      // throttled and a fast catch up drops its last one; this heartbeat repeats
      // every 60s and repairs that.
      state.latestBlock = action.payload.data;
      state.syncedBlock = action.payload.syncedBlock;
    });
  },
});
export const queryLatestBlock = createAsyncThunk<{ data: number }, { serverUrl: string }>(
  "/api/sync/queryLatestBlock",
  async ({ serverUrl }) => {
    const req = await requestLatestBlock({ serverUrl });
    let latestBlock = req.data;
    return {
      data: latestBlock,
    };
  }
);

export const querySyncBlockStatus = createAsyncThunk<
  { data: any; syncedBlock: number },
  { serverUrl: string }
>("/api/sync/querySyncBlockStatus", async ({ serverUrl }) => {
  const req = await requestStartScanBlockStatus({ serverUrl });
  let data = req.data;
  // The backend's `height` is a cursor to the NEXT block it will fetch (after
  // processing block N it stores N+1), so the last synced block is height - 1.
  // The live sync events already emit the processed height directly; without
  // this the X/Y counter briefly shows tip+1/tip after an account switch.
  let syncedBlock = Math.max(0, (data.height ?? 0) - 1);
  return {
    data,
    syncedBlock,
  };
});
export const handleFinishBlockStatus = createAsyncThunk<
  { data: any; syncedBlock: number },
  { serverUrl: string; syncCursor: number }
>("/api/sync/handleFinishBlockStatus", async ({ serverUrl, syncCursor }) => {
  const req = await requestLatestBlock({ serverUrl });
  let latestBlock = req.data;
  // Cursor is the NEXT height to fetch, as in querySyncBlockStatus.
  return {
    data: latestBlock,
    syncedBlock: Math.max(0, syncCursor - 1),
  };
});

export const {
  updateSyncedBlock,
  syncFinishBlock,
  raiseLatestBlock,
  updateRestore,
  updateRestoreNotice,
} = syncSlice.actions;

export default syncSlice.reducer;
