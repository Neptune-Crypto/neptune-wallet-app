import { ExecutionHistory } from "@/database/types/localhistory";
import { MerageHistory } from "@/store/types";
import { HistoryData, NeptuneKeyType, ReceivedOn, SendInputItem } from "@/utils/api/types";
import { bigNumberPlusToString } from "@/utils/common";
import { amount_to_positive_fixed } from "@/utils/math-util";
import { format, startOfDay, startOfMonth, subDays, subMonths } from "date-fns";

/** Limits the list to the payments to a contact, or to an own address. */
export interface PaymentFilter {
  name: string;
  address: string;
  /** Set for an own address, which belongs to one account. */
  own?: { accountId: number; keyType: NeptuneKeyType; keyIndex: number };
}

export function pays(outputs: SendInputItem[] | undefined, address: string) {
  return !!outputs?.some((output) => output.toAddress.trim() === address);
}

/** Whether one of `keys` is the filter's own address. A filter for a contact has none. */
export function arrivedOn(keys: (ReceivedOn | null)[], { own }: PaymentFilter) {
  return (
    !!own && keys.some((key) => key?.key_type === own.keyType && key.key_index === own.keyIndex)
  );
}

function matches(entry: MerageHistory, filter: PaymentFilter) {
  return arrivedOn(entry.receivedOn ?? [], filter) || pays(entry.batchOutput, filter.address);
}

/**
 * The account's coins as one entry per block, newest first, with the net amount
 * and the details of a send made in this app. `historyType` is "All",
 * "Received" or "Sent".
 */
export function activityEntries(
  coins: HistoryData[],
  sends: ExecutionHistory[],
  historyType: string,
  filter?: PaymentFilter | null
): MerageHistory[] {
  const blocks = new Map<number, HistoryData[]>();
  for (const coin of coins) {
    const block = blocks.get(coin.height);
    if (block) block.push(coin);
    else blocks.set(coin.height, [coin]);
  }
  const sendsById = new Map<string, ExecutionHistory>();
  for (const send of sends) {
    if (!sendsById.has(send.txid)) sendsById.set(send.txid, send);
  }

  const entries: MerageHistory[] = [];
  for (const block of blocks.values()) {
    const net = block.map((coin) => coin.amount).reduce(bigNumberPlusToString);
    const incoming = !net.startsWith("-");
    if (historyType === "Sent" ? incoming : historyType === "Received" && !incoming) continue;

    const entry = {} as MerageHistory;
    const txid = block.reduce((last, coin) => coin.txid || last, "");
    if (txid) {
      entry.txid = txid;
      const send = sendsById.get(txid);
      if (send) {
        entry.fee = send.fee;
        entry.priorityFee = send.priorityFee;
        entry.form = send.address;
        entry.outputs = send.outputs;
        entry.batchOutput = send.batchOutput;
        entry.sentAt = send.timestamp;
      }
    }
    const amount = amount_to_positive_fixed(net);
    entry.message = `${incoming ? "Received" : "Sent"} ${amount}`;
    entry.changeAmount = `${incoming ? "+" : "-"} ${amount}`;
    entry.timestamp = block[0].timestamp;
    entry.height = block[0].height;
    entry.index = block[0].index;
    entry.release_date = block[0].release_date;
    entry.utxos = block.map((coin) => ({ id: coin.index, amount: coin.amount }));
    entry.receivedOn = receivingKeys(block);
    // With several payments in the block, no single time holds for the entry.
    if (block.length === 1) entry.detectedAt = block[0].detected_at ?? undefined;
    if (filter && !matches(entry, filter)) continue;
    entries.push(entry);
  }
  return entries.sort((a, b) => b.timestamp - a.timestamp);
}

function receivingKeys(coins: HistoryData[]) {
  const keys: ReceivedOn[] = [];
  coins.forEach(({ received_on: key }) => {
    if (!key) return;
    const known = keys.some((k) => k.key_type === key.key_type && k.key_index === key.key_index);
    if (!known) keys.push(key);
  });
  return keys;
}

/** The last 30 days, or the last 12 months. */
export type ChartPeriod = "days" | "months";

export interface ChartBar {
  /** "28 Nov" or "Today", and "November 2026" for a month. */
  label: string;
  Received: number;
  Sent: number;
}

/**
 * Received and sent totals for each day or month of the chart, oldest first,
 * today or this month included. Those without entries stay in, so the axis is a
 * continuous timeline; empty when none has any.
 */
export function chartTotals(
  entries: MerageHistory[],
  period: ChartPeriod,
  now: number = Date.now()
): ChartBar[] {
  const monthly = period === "months";
  const startOf = monthly ? startOfMonth : startOfDay;
  const bars = new Map<number, ChartBar>();
  for (let ago = monthly ? 11 : 29; ago >= 0; ago--) {
    const start = startOf(monthly ? subMonths(now, ago) : subDays(now, ago));
    const dayLabel = ago === 0 ? "Today" : format(start, "d MMM");
    bars.set(start.getTime(), {
      label: monthly ? format(start, "MMMM yyyy") : dayLabel,
      Received: 0,
      Sent: 0,
    });
  }

  let any = false;
  for (const { timestamp, changeAmount } of entries) {
    const bar = bars.get(startOf(timestamp).getTime());
    if (!bar) continue;
    any = true;
    bar[changeAmount.startsWith("-") ? "Sent" : "Received"] += Number(changeAmount.substring(2));
  }
  return any ? [...bars.values()] : [];
}
