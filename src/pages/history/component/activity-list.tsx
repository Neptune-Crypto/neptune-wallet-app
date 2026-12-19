import Amount from "@/components/amount";
import EmptyTable from "@/components/empty-table";
import { queryAllContacts } from "@/store/contact/contact-slice";
import { useAllContacts } from "@/store/contact/hooks";
import { queryExecutionHistorys } from "@/store/execution/execution-slice";
import { useExecutionAddressId, useExecutionDatas } from "@/store/execution/hooks";
import { activityKey, queryActivityHistory } from "@/store/history/history-slice";
import {
  useActivityFor,
  useActivityTransactions,
  useLoadingActivityTx,
} from "@/store/history/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { MerageHistory } from "@/store/types";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { receivedTitle } from "@/utils/address-name";
import { describeRecipients } from "@/utils/contact-name";
import { formatDayHeading, formatTime } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { useNow } from "@/utils/use-now";
import { Box, Flex, LoadingOverlay, Text } from "@mantine/core";
import { IconArrowDownLeft, IconArrowUpRight, IconChevronRight } from "@tabler/icons-react";
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import DetailModal, { ActivityDetail } from "./datail-modal";
import PendingRow from "./pending-row";

const EMPTY_MESSAGE: Record<string, string> = {
  All: "No transactions yet",
  Received: "Nothing received yet",
  Sent: "Nothing sent yet",
};

// One confirmed entry per block; an entry whose amount changes counts as new.
function entryId(history: MerageHistory) {
  return `${history.height}:${history.changeAmount}`;
}

/**
 * The Activity tab: a toolbar with the entry count and `controls`, then
 * `children` (the chart), then the list.
 */
export default function ActivityList({
  historyType,
  controls,
  children,
}: {
  historyType: string;
  controls: ReactNode;
  children?: ReactNode;
}) {
  const loading = useLoadingActivityTx();
  const activityFor = useActivityFor();
  const historyList = useActivityTransactions();
  const pendingList = useExecutionDatas();
  const pendingAddressId = useExecutionAddressId();
  const contacts = useAllContacts();
  const { serverUrl } = useSettingActionData();
  const addressId = useCurrentWalledId();
  const dispatch = useAppDispatch();
  const latestBlock = useLatestBlock();
  const syncedBlock = useSyncedBlock();
  const now = useNow(30_000);
  const amountText = useAmountText();
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [showDetail, setShowDetail] = useState(false);

  // Entries that arrive while the list is open are tinted for a moment. The
  // first list for an account and filter only sets what counts as seen.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const seen = useRef<{ key: string; ids: Set<string> } | null>(null);
  const listKey = activityKey({ addressId, historyType });
  // Before paint, so a new row is tinted from its first frame.
  useLayoutEffect(() => {
    if (activityFor !== listKey || !historyList) return;
    const ids = new Set(historyList.map(entryId));
    const before = seen.current?.key === listKey ? seen.current.ids : null;
    seen.current = { key: listKey, ids };
    const arrived = before ? [...ids].filter((id) => !before.has(id)) : [];
    setFresh((last) => (arrived.length === 0 && last.size === 0 ? last : new Set(arrived)));
  }, [historyList, activityFor, listKey]);

  useEffect(() => {
    if (latestBlock && syncedBlock && latestBlock <= syncedBlock) {
      dispatch(queryActivityHistory({ serverUrl, addressId, historyType }));
      dispatch(queryExecutionHistorys({ addressId, serverUrl }));
    }
  }, [latestBlock, syncedBlock, addressId, historyType]);

  useEffect(() => {
    dispatch(queryActivityHistory({ serverUrl, addressId, historyType }));
    dispatch(queryExecutionHistorys({ addressId, serverUrl }));
    dispatch(queryAllContacts());
  }, [dispatch, addressId, serverUrl, historyType]);

  function recipientsOf(history: MerageHistory) {
    const addresses = (history.batchOutput ?? []).map((output) => output.toAddress);
    return addresses.length > 0 ? describeRecipients(contacts, addresses) : undefined;
  }

  function open(next: ActivityDetail) {
    setDetail(next);
    setShowDetail(true);
  }

  // The stored pending list can still belong to the account that was active a
  // moment ago; never show it under another account.
  const pending =
    historyType !== "Received" && pendingAddressId === addressId ? (pendingList ?? []) : [];
  const confirmed = historyList ?? [];

  const rows: ReactNode[] = [];
  if (pending.length > 0) {
    rows.push(
      <div key="pending-heading" className="list-heading section-label">
        Pending
      </div>
    );
    pending.forEach((item) => {
      rows.push(<PendingRow key={`pending-${item.txid}`} item={item} showStatus onOpen={open} />);
    });
  }

  let lastHeading = "";
  confirmed.forEach((history, index) => {
    const heading = formatDayHeading(history.timestamp, now);
    if (heading !== lastHeading) {
      lastHeading = heading;
      rows.push(
        <div key={`day-${index}`} className="list-heading section-label">
          {heading}
        </div>
      );
    }
    const incoming = !history.changeAmount.startsWith("-");
    const recipients = recipientsOf(history);
    const title = incoming
      ? receivedTitle(history.receivedOn)
      : recipients
        ? `Sent to ${recipients}`
        : "Sent";
    const facts = [
      formatTime(history.timestamp),
      `block ${history.height.toLocaleString("en-US")}`,
      history.fee ? `fee ${amountText(history.fee)}` : "",
      incoming && history.utxos.length > 1 ? `${history.utxos.length} coins` : "",
    ].filter(Boolean);
    rows.push(
      <button
        type="button"
        key={`${history.height}-${index}`}
        className={fresh.has(entryId(history)) ? "list-row row-fresh" : "list-row"}
        onClick={() => open({ history, title, pending: false })}
      >
        <div className="icon-disc" data-tone={incoming ? "incoming" : undefined}>
          {incoming ? <IconArrowDownLeft size={17} /> : <IconArrowUpRight size={17} />}
        </div>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text fw={560} truncate>
            {title}
          </Text>
          <Text fz={13} c="var(--ink-2)">
            {facts.join(" · ")}
          </Text>
        </Box>
        <Amount value={history.changeAmount} signed unit incoming={incoming} fw={620} />
        <IconChevronRight size={16} color="var(--ink-3)" />
      </button>
    );
  });

  // Counted only once the list shown is the one asked for.
  const count = activityFor === listKey ? pending.length + confirmed.length : 0;

  return (
    <Flex direction="column" gap={12}>
      <DetailModal detail={detail} opened={showDetail} onClose={() => setShowDetail(false)} />
      <Flex justify="space-between" align="center" mih={36} gap={16}>
        <Text c="var(--ink-2)">
          {count > 0 &&
            `${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`}
        </Text>
        <Flex align="center" gap={12}>
          {controls}
        </Flex>
      </Flex>
      {children}
      <Box pos="relative" className="panel panel-clip" mih={120}>
        {/* A refresh of the same list keeps its rows; another account's or
            filter's rows stay hidden until the new list arrives. */}
        <LoadingOverlay
          visible={loading && (rows.length === 0 || activityFor !== listKey)}
          zIndex={10}
          overlayProps={{ radius: 14, blur: 2 }}
        />
        {rows.length > 0
          ? rows
          : !loading && <EmptyTable message={EMPTY_MESSAGE[historyType] ?? EMPTY_MESSAGE.All} />}
      </Box>
    </Flex>
  );
}
