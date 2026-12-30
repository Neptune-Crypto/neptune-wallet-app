import { requestActivityTransactions } from "@/utils/api/apis";
import service from "@/utils/api/service";
import assert from "node:assert/strict";
import test from "node:test";

test("a request waits for the address of the local API", async () => {
  const sent: (string | undefined)[] = [];
  service.defaults.adapter = async (config) => {
    sent.push(config.url);
    return { data: [], status: 200, statusText: "OK", headers: {}, config };
  };
  await assert.rejects(requestActivityTransactions({ serverUrl: "" }), { code: "ERR_NETWORK" });
  assert.deepEqual(sent, []);
  await requestActivityTransactions({ serverUrl: "http://token@127.0.0.1:16430" });
  assert.deepEqual(sent, ["http://127.0.0.1:16430/rpc/wallet/history"]);
});
