import { get_server_url, snapshot_dir } from "@/commands/app";
import {
  FiatSetting,
  get_auto_lock_minutes,
  get_disk_cache,
  get_fiat_setting,
  get_list_cache,
  get_network,
  get_rest_url,
  npt_price,
} from "@/commands/config";
import { get_log_level } from "@/commands/log";
import { get_platform, os_info } from "@/commands/os";
import { get_send_password_required } from "@/commands/password";
import { LinkHandler, paymentLinkHandler } from "@/commands/payment-link";
import { AUTO_LOCK_NEVER } from "@/constant";
import { NptPrice } from "@/utils/fiat";
import { handleServiceUrl } from "@/utils/url";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { BlockCacheFile, Info, SettingActionData, SettingsState } from "../types";

const initialState: SettingsState = {
  acctionData: {
    serverUrl: "",
    network: "",
    logLevel: "",
    remoteUrl: "",
    password: "",
    system: {
      os_type: "",
      version: "",
      edition: "",
      codename: "",
      bitness: "",
      architecture: "",
    },
  },
  loadingSettings: false,
  platform: "",
  cacheFiles: [],
  // Until the stored value is read back, treat the wallet as never
  // auto-locking, so a slow query can't lock a wallet the user set to "Never".
  autoLockMinutes: AUTO_LOCK_NEVER,
  diskCache: null,
  sendPassword: null,
  dataDir: "",
  fiatCurrency: null,
  fiatChoices: [],
  nptPrice: undefined,
  linkHandler: null,
};

const settingsSlice = createSlice({
  name: "settings",
  initialState,
  reducers: {
    updateAutoLockMinutes: (state, action) => {
      state.autoLockMinutes = action.payload;
    },
    updateDiskCache: (state, action) => {
      state.diskCache = action.payload;
    },
    updateSendPassword: (state, action) => {
      state.sendPassword = action.payload;
    },
    updateFiatCurrency: (state, action) => {
      state.fiatCurrency = action.payload;
    },
    updateLinkHandler: (state, action) => {
      state.linkHandler = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(querySettingActionData.pending, (state) => {
      state.loadingSettings = true;
    });
    builder.addCase(querySettingActionData.rejected, (state) => {
      state.loadingSettings = false;
    });
    builder.addCase(querySettingActionData.fulfilled, (state, action) => {
      state.loadingSettings = false;
      state.acctionData = action.payload.data;
    });
    builder.addCase(queryCurrentPlatform.fulfilled, (state, action) => {
      state.platform = action.payload.data;
    });
    builder.addCase(queryDiskCacheFiles.fulfilled, (state, action) => {
      state.cacheFiles = action.payload.data;
    });
    builder.addCase(queryAutoLockMinutes.fulfilled, (state, action) => {
      state.autoLockMinutes = action.payload.data;
    });
    builder.addCase(queryDiskCache.fulfilled, (state, action) => {
      state.diskCache = action.payload.data;
    });
    // A failed first read shows the switch as off rather than not at all.
    builder.addCase(queryDiskCache.rejected, (state) => {
      state.diskCache ??= false;
    });
    builder.addCase(querySendPassword.fulfilled, (state, action) => {
      state.sendPassword = action.payload.data;
    });
    builder.addCase(queryDataDir.fulfilled, (state, action) => {
      state.dataDir = action.payload.data;
    });
    builder.addCase(queryFiatSetting.fulfilled, (state, action) => {
      state.fiatCurrency = action.payload.data.currency;
      state.fiatChoices = action.payload.data.choices;
    });
    builder.addCase(queryNptPrice.fulfilled, (state, action) => {
      state.nptPrice = action.payload.data;
    });
    builder.addCase(queryLinkHandler.fulfilled, (state, action) => {
      state.linkHandler = action.payload.data;
    });
    // If the first read fails, Settings leaves payment links out.
    builder.addCase(queryLinkHandler.rejected, (state) => {
      state.linkHandler ??= { holder: "unsupported", choice: null };
    });
  },
});

export const queryCurrentPlatform = createAsyncThunk<{ data: string }>(
  "/api/settings/queryCurrentPlatform",
  async () => {
    const platform = await get_platform();
    return {
      data: platform,
    };
  }
);

export const querySettingActionData = createAsyncThunk<{
  data: SettingActionData;
}>("/api/settings/querySettingActionData", async () => {
  let newData = {
    serverUrl: "",
    network: "",
    logLevel: "",
    remoteUrl: "",
    password: "",
    system: {
      os_type: "",
      version: "",
      edition: "",
      codename: "",
      bitness: "",
      architecture: "",
    },
  } as SettingActionData;
  let requestFunctions = [
    get_server_url(),
    get_network(),
    os_info(),
    get_rest_url(),
    get_log_level(),
  ];
  let results = await Promise.allSettled(requestFunctions);
  results.forEach((result, index) => {
    switch (index) {
      case 0:
        if (result.status === "fulfilled") {
          let url = result.value.toString();
          let { authorization } = handleServiceUrl(url);
          localStorage.setItem("token", authorization);
          newData.serverUrl = url;
        }
        break;
      case 1:
        if (result.status === "fulfilled") {
          newData.network = result.value.toString();
        }
        break;
      case 2:
        if (result.status === "fulfilled") {
          newData.system = result.value as Info;
        }
        break;
      case 3:
        if (result.status === "fulfilled") {
          newData.remoteUrl = result.value.toString();
        }
        break;
      case 4:
        if (result.status === "fulfilled") {
          newData.logLevel = result.value.toString();
        }
        break;
    }
  });
  return {
    data: newData,
  };
});

/**
 * Read the stored idle auto-lock timeout. Kept out of `querySettingActionData`
 * because that one waits on the RPC server, and the timeout is a plain config
 * value the idle watcher needs as soon as the wallet is unlocked.
 */
export const queryAutoLockMinutes = createAsyncThunk<{ data: number }>(
  "/api/settings/queryAutoLockMinutes",
  async () => {
    return {
      data: await get_auto_lock_minutes(),
    };
  }
);

export const queryDiskCacheFiles = createAsyncThunk<{ data: BlockCacheFile[] }>(
  "/api/settings/queryDiskCacheFiles",
  async () => {
    const req = await get_list_cache();
    return {
      data: req,
    };
  }
);

export const queryDiskCache = createAsyncThunk<{ data: boolean }>(
  "/api/settings/queryDiskCache",
  async () => {
    return {
      data: await get_disk_cache(),
    };
  }
);

export const querySendPassword = createAsyncThunk<{ data: boolean }>(
  "/api/settings/querySendPassword",
  async () => {
    return {
      data: await get_send_password_required(),
    };
  }
);

export const queryDataDir = createAsyncThunk<{ data: string }>(
  "/api/settings/queryDataDir",
  async () => {
    return {
      data: await snapshot_dir(),
    };
  }
);

export const queryFiatSetting = createAsyncThunk<{ data: FiatSetting }>(
  "/api/settings/queryFiatSetting",
  async () => {
    return {
      data: await get_fiat_setting(),
    };
  }
);

export const queryNptPrice = createAsyncThunk<{ data: NptPrice | null }>(
  "/api/settings/queryNptPrice",
  async () => {
    return {
      data: await npt_price(),
    };
  }
);

export const queryLinkHandler = createAsyncThunk<{ data: LinkHandler }>(
  "/api/settings/queryLinkHandler",
  async () => {
    try {
      return { data: await paymentLinkHandler() };
    } catch (error) {
      console.error("Failed to read the payment link handler:", error);
      throw error;
    }
  }
);

export const {
  updateAutoLockMinutes,
  updateDiskCache,
  updateFiatCurrency,
  updateLinkHandler,
  updateSendPassword,
} = settingsSlice.actions;

export default settingsSlice.reducer;
