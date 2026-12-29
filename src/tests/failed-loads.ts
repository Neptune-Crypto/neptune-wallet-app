import * as about from "@/store/about/about-slice";
import * as auth from "@/store/auth/auth-slice";
import * as contact from "@/store/contact/contact-slice";
import * as execution from "@/store/execution/execution-slice";
import { LOADS, logFailedLoads } from "@/store/failed-loads";
import * as history from "@/store/history/history-slice";
import * as incoming from "@/store/incoming/incoming-slice";
import * as log from "@/store/log/log-slice";
import * as settings from "@/store/settings/settings-slice";
import * as sync from "@/store/sync/sync-slice";
import * as wallet from "@/store/wallet/wallet-slice";
import { configureStore, createAsyncThunk } from "@reduxjs/toolkit";
import assert from "node:assert/strict";
import test from "node:test";

const WALLETS = "/api/wallet/queryWallets";

function watched() {
  const lines: string[] = [];
  const report = (what: string, error: any, level?: string) =>
    lines.push(`${level} ${what}: ${error.message}`);
  const store = configureStore({
    reducer: () => 0,
    middleware: (defaults) => defaults().concat(logFailedLoads(report as any)),
  });
  const load = async (outcome?: unknown, type = WALLETS) => {
    const thunk = createAsyncThunk(type, async () => {
      if (outcome !== undefined) throw outcome;
    });
    await store.dispatch(thunk());
  };
  return { lines, load };
}

test("a failure is logged once, and again after a success", async () => {
  const { lines, load } = watched();
  await load("database is locked");
  await load("database is locked");
  assert.deepEqual(lines, ["error Couldn't load the accounts list: database is locked"]);

  await load("disk full");
  assert.equal(lines.length, 2);

  await load();
  await load("disk full");
  assert.equal(lines.length, 3);
});

test("each load has its own last failure", async () => {
  const { lines, load } = watched();
  await load("database is locked");
  await load("database is locked", "/api/contact/queryAllContacts");
  assert.equal(lines.length, 2);
});

test("what the local API answered is left to the backend", async () => {
  const { lines, load } = watched();
  await load(Object.assign(new Error("500"), { code: "ERR_BAD_RESPONSE" }));
  await load(Object.assign(new Error("404"), { code: "ERR_BAD_REQUEST" }));
  assert.deepEqual(lines, []);

  await load(Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" }));
  assert.deepEqual(lines, ["debug Couldn't load the accounts list: Network Error"]);
});

test("every thunk that can fail is known", () => {
  const slices = [about, auth, contact, execution, history, incoming, log, settings, sync, wallet];
  const types = slices
    .flatMap((slice) => Object.values(slice) as any[])
    .map((value) => value?.typePrefix)
    .filter(Boolean);
  // These catch their failures, or leave them to whoever dispatches them.
  const others = [
    auth.checkAuthPassword,
    auth.lockWallet,
    auth.startRunRpcServer,
    execution.requestSedExecutionTransaction,
    settings.querySettingActionData,
  ].map((thunk) => thunk.typePrefix);
  assert.deepEqual([...Object.keys(LOADS), ...others].sort(), types.sort());
});
