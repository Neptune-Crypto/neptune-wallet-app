import { ExecutionHistory } from "@/database/types/localhistory";
import { DayHistory, MerageHistory } from "@/store/types";
import { HistoryData, NeptuneKeyType, ReceivedOn, SendInputItem } from "@/utils/api/types";
import { bigNumberPlusToString } from "@/utils/common";
import { amount_to_positive_fixed } from "@/utils/math-util";
import { format, startOfDay, subDays } from "date-fns";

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

function matches(entry: MerageHistory, { address, own }: PaymentFilter) {
  const receivedOn = entry.receivedOn?.some(
    (key) => key.key_type === own?.keyType && key.key_index === own.keyIndex
  );
  return receivedOn || pays(entry.batchOutput, address);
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

// The days the activity chart covers, today included. Wallet activity is often
// sparse, so a generous window keeps the chart useful.
const CHART_WINDOW_DAYS = 30;

/**
 * Received and sent totals for each day of the chart, oldest first. Days
 * without entries stay in, so the axis is a continuous timeline; empty when no
 * day has any.
 */
export function dailyTotals(entries: MerageHistory[], now: number = Date.now()): DayHistory[] {
  const days = new Map<number, DayHistory>();
  for (let ago = CHART_WINDOW_DAYS - 1; ago >= 0; ago--) {
    const day = startOfDay(subDays(now, ago));
    days.set(day.getTime(), {
      Received: 0,
      Sent: 0,
      timestamp: day.getTime(),
      data: ago === 0 ? "Today" : format(day, "d MMM"),
    });
  }

  let any = false;
  for (const { timestamp, changeAmount } of entries) {
    const day = days.get(startOfDay(timestamp).getTime());
    if (!day) continue;
    any = true;
    day[changeAmount.startsWith("-") ? "Sent" : "Received"] += Number(changeAmount.substring(2));
  }
  return any ? [...days.values()] : [];
}
