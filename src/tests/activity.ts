import { ExecutionHistory } from "@/database/types/localhistory";
import { MerageHistory } from "@/store/types";
import { PaymentFilter, activityEntries, arrivedOn, chartTotals } from "@/utils/activity";
import { HistoryData, NeptuneKeyType } from "@/utils/api/types";
import assert from "node:assert";
import test from "node:test";

const coin = (height: number, amount: string, more: Partial<HistoryData> = {}): HistoryData => ({
  amount,
  height,
  timestamp: height * 1000,
  index: height,
  release_date: null,
  txid: "",
  ...more,
});

const send = (txid: string, fee: string) =>
  ({
    txid,
    fee,
    priorityFee: "0",
    address: "a",
    outputs: [],
    batchOutput: [],
  }) as unknown as ExecutionHistory;

test("Coins of one block become one entry with the net amount", () => {
  const entries = activityEntries(
    [
      coin(10, "-25.0000000000000000000000000000000000", { index: 1, txid: "t1" }),
      coin(11, "3.5", { index: 2 }),
      coin(10, "5.25", { index: 3, txid: "t1" }),
    ],
    [send("t0", "9"), send("t1", "0.05"), send("t1", "0.07")],
    "All"
  );
  assert.deepStrictEqual(
    entries.map((e) => [e.height, e.changeAmount, e.message, e.txid, e.fee]),
    [
      [11, "+ 3.5000", "Received 3.5000", undefined, undefined],
      [10, "- 19.7500", "Sent 19.7500", "t1", "0.05"],
    ]
  );
  assert.deepStrictEqual(entries[1].utxos, [
    { id: 1, amount: "-25.0000000000000000000000000000000000" },
    { id: 3, amount: "5.25" },
  ]);
});

test("A filter keeps entries by the sign of the net amount", () => {
  const coins = [coin(1, "-5"), coin(1, "7"), coin(2, "-5"), coin(2, "1")];
  const heights = (type: string) => activityEntries(coins, [], type).map((e) => e.height);
  assert.deepStrictEqual(heights("All"), [2, 1]);
  assert.deepStrictEqual(heights("Received"), [1]);
  assert.deepStrictEqual(heights("Sent"), [2]);
  assert.deepStrictEqual(activityEntries([], [], "All"), []);
});

test("An entry knows when its payment was detected, unless it holds several", () => {
  const entries = activityEntries(
    [
      coin(3, "1", { detected_at: 2500 }),
      coin(2, "1", { detected_at: 1500 }),
      coin(2, "2", { index: 9, detected_at: 1600 }),
      coin(1, "1", { detected_at: null }),
    ],
    [],
    "All"
  );
  assert.deepStrictEqual(
    entries.map((e) => e.detectedAt),
    [2500, undefined, undefined]
  );
});

test("An entry names each receiving address of its block once", () => {
  const on = (key_index: number) => ({
    received_on: { key_type: "Generation" as const, key_index },
  });
  const [entry] = activityEntries(
    [coin(1, "1", on(4)), coin(1, "1", on(2)), coin(1, "1", on(4)), coin(2, "1", on(9))],
    [],
    "All"
  ).slice(1);
  assert.deepStrictEqual(
    entry.receivedOn?.map((key) => key.key_index),
    [4, 2]
  );
});

test("A payment filter keeps the sends to an address and the payments on it", () => {
  const paying = (txid: string, ...addresses: string[]) => ({
    ...send(txid, "0"),
    batchOutput: addresses.map((toAddress, index) => ({ index, toAddress, amount: "1" })),
  });
  const on = (key_index: number, key_type: NeptuneKeyType = "Generation") => ({
    received_on: { key_type, key_index },
  });
  const coins = [
    coin(1, "-5", { txid: "t1" }),
    coin(2, "-5", { txid: "t2" }),
    coin(3, "-5", { txid: "unrecorded" }),
    coin(4, "1", on(3)),
    coin(4, "1", on(7)),
    coin(5, "1", on(3, "EcHybrid")),
    coin(6, "1"),
  ];
  const sends = [paying("t1", "bob", " alice "), paying("t2", "bob")];
  const heights = (filter: PaymentFilter) =>
    activityEntries(coins, sends, "All", filter).map((e) => e.height);
  const own = (keyIndex: number) => ({ accountId: 1, keyType: "Generation" as const, keyIndex });

  assert.deepStrictEqual(heights({ name: "Alice", address: "alice" }), [1]);
  assert.deepStrictEqual(heights({ name: "Bob", address: "bob" }), [2, 1]);
  assert.deepStrictEqual(heights({ name: "Carol", address: "carol" }), []);
  assert.deepStrictEqual(heights({ name: "Shop", address: "shop", own: own(3) }), [4]);
  // A send to the account's own address counts too.
  assert.deepStrictEqual(heights({ name: "Shop", address: "alice", own: own(3) }), [4, 1]);
});

const entry = (at: Date, changeAmount: string) =>
  ({ timestamp: at.getTime(), changeAmount }) as MerageHistory;

test("Only the filter for an own address finds what arrived on it", () => {
  const contact = { name: "Alice", address: "a" };
  const own = {
    name: "Donations",
    address: "b",
    own: { accountId: 1, keyType: "Generation" as const, keyIndex: 0 },
  };
  const donations = { key_type: "Generation" as const, key_index: 0 };
  assert.ok(arrivedOn([null, donations], own));
  assert.ok(!arrivedOn([{ ...donations, key_index: 1 }], own));
  assert.ok(!arrivedOn([{ ...donations, key_type: "EcHybrid" }], own));
  assert.ok(!arrivedOn([null], own));
  assert.ok(!arrivedOn([donations], contact));
  assert.ok(!arrivedOn([null], contact));
});

test("The chart by day covers 30 calendar days up to today", () => {
  const now = new Date(2026, 11, 27, 0, 30).getTime();
  const days = chartTotals(
    [
      entry(new Date(2026, 11, 27, 0, 10), "+ 2.5000"),
      entry(new Date(2026, 11, 26, 23, 59), "- 1.0000"),
      entry(new Date(2026, 11, 26, 0, 0), "+ 4.0000"),
      entry(new Date(2026, 11, 26, 12, 0), "+ 0.5000"),
      entry(new Date(2026, 10, 28, 0, 0), "+ 8.0000"),
      entry(new Date(2026, 10, 27, 23, 59), "+ 16.0000"),
    ],
    "days",
    now
  );
  assert.strictEqual(days.length, 30);
  assert.deepStrictEqual(
    days
      .filter((day) => day.Received || day.Sent)
      .map((day) => [day.label, day.Received, day.Sent]),
    [
      ["28 Nov", 8, 0],
      ["26 Dec", 4.5, 1],
      ["Today", 2.5, 0],
    ]
  );
  assert.deepStrictEqual(chartTotals([entry(new Date(2026, 9, 1), "+ 1.0000")], "days", now), []);
});

test("The chart by month covers 12 calendar months up to this one", () => {
  // The 31st, which not every month has.
  const now = new Date(2026, 11, 31, 12).getTime();
  const months = chartTotals(
    [
      entry(new Date(2026, 11, 31, 11), "+ 2.5000"),
      entry(new Date(2026, 11, 1, 0, 0), "- 1.0000"),
      entry(new Date(2026, 10, 30, 23, 59), "+ 4.0000"),
      entry(new Date(2026, 1, 28), "+ 0.5000"),
      entry(new Date(2026, 1, 1), "+ 0.2500"),
      entry(new Date(2026, 0, 1, 0, 0), "- 8.0000"),
      entry(new Date(2025, 11, 31, 23, 59), "+ 16.0000"),
    ],
    "months",
    now
  );
  assert.strictEqual(new Set(months.map((month) => month.label)).size, 12);
  assert.deepStrictEqual(
    months.filter((m) => m.Received || m.Sent).map((m) => [m.label, m.Received, m.Sent]),
    [
      ["January 2026", 0, 8],
      ["February 2026", 0.75, 0],
      ["November 2026", 4, 0],
      ["December 2026", 2.5, 1],
    ]
  );
  assert.deepStrictEqual(chartTotals([entry(new Date(2025, 9, 1), "+ 1.0000")], "months", now), []);
});

test("The chart by day counts each day once when the clocks change", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Amsterdam";
  try {
    // 25 October 2026 has 25 hours.
    const days = chartTotals(
      [entry(new Date(2026, 9, 25, 12), "+ 3.0000")],
      "days",
      new Date(2026, 9, 26, 23, 30).getTime()
    );
    assert.strictEqual(new Set(days.map((day) => day.label)).size, 30);
    assert.strictEqual(
      days.reduce((sum, day) => sum + day.Received, 0),
      3
    );
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
