import Amount from "@/components/amount";
import EmptyTable from "@/components/empty-table";
import { Contact } from "@/database/types/contact";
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
import { MerageHistory } from "@/store/types";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { PaymentFilter, pays } from "@/utils/activity";
import { receivedTitle } from "@/utils/address-name";
import { describeRecipients } from "@/utils/contact-name";
import { formatDayHeading, formatTime } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { useListRefresh } from "@/utils/use-list-refresh";
import { useNow } from "@/utils/use-now";
import { useRowsShown } from "@/utils/use-rows-shown";
import { Box, Flex, LoadingOverlay, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { IconArrowDownLeft, IconArrowUpRight, IconChevronRight, IconX } from "@tabler/icons-react";
import { ReactNode, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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

interface ActivityRowProps {
  history: MerageHistory;
  contacts: Contact[];
  fresh: boolean;
  onOpen: (detail: ActivityDetail) => void;
}

// Memoized, so the list's clock does not draw every row again.
const ActivityRow = memo(function ActivityRow({
  history,
  contacts,
  fresh,
  onOpen,
}: ActivityRowProps) {
  const amountText = useAmountText();
  const incoming = !history.changeAmount.startsWith("-");
  const addresses = (history.batchOutput ?? []).map((output) => output.toAddress);
  const recipients = addresses.length > 0 ? describeRecipients(contacts, addresses) : undefined;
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
  return (
    <button
      type="button"
      className={fresh ? "list-row row-fresh" : "list-row"}
      onClick={() => onOpen({ history, title, pending: false })}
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

/**
 * The Activity tab: a toolbar with the entry count, the `filter` and
 * `controls`, then `children` (the chart), then the list.
 */
export default function ActivityList({
  historyType,
  filter,
  onClearFilter,
  controls,
  children,
}: {
  historyType: string;
  filter: PaymentFilter | null;
  onClearFilter: () => void;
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
  const now = useNow(30_000);
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [showDetail, setShowDetail] = useState(false);

  // Entries that arrive while the list is open are tinted for a moment. The
  // first list for an account and filter only sets what counts as seen.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const seen = useRef<{ key: string; ids: Set<string> } | null>(null);
  const listKey = activityKey({ addressId, historyType, filter });
  // Before paint, so a new row is tinted from its first frame.
  useLayoutEffect(() => {
    if (activityFor !== listKey || !historyList) return;
    const ids = new Set(historyList.map(entryId));
    const before = seen.current?.key === listKey ? seen.current.ids : null;
    seen.current = { key: listKey, ids };
    const arrived = before ? [...ids].filter((id) => !before.has(id)) : [];
    setFresh((last) => (arrived.length === 0 && last.size === 0 ? last : new Set(arrived)));
  }, [historyList, activityFor, listKey]);

  useListRefresh(`${serverUrl} ${listKey}`, () => {
    dispatch(queryActivityHistory({ serverUrl, addressId, historyType, filter }));
    dispatch(queryExecutionHistorys({ addressId, serverUrl }));
  });

  useEffect(() => {
    dispatch(queryAllContacts());
  }, [dispatch]);

  const open = useCallback((next: ActivityDetail) => {
    setDetail(next);
    setShowDetail(true);
  }, []);

  // The stored pending list can still belong to the account that was active a
  // moment ago; never show it under another account.
  const pending = (
    historyType !== "Received" && pendingAddressId === addressId ? (pendingList ?? []) : []
  ).filter((item) => !filter || pays(item.batchOutput, filter.address));
  const confirmed = historyList ?? [];
  const { shown, more } = useRowsShown(listKey, confirmed.length);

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
  confirmed.slice(0, shown).forEach((history) => {
    const heading = formatDayHeading(history.timestamp, now);
    if (heading !== lastHeading) {
      lastHeading = heading;
      rows.push(
        <div key={`day-${heading}`} className="list-heading section-label">
          {heading}
        </div>
      );
    }
    rows.push(
      <ActivityRow
        key={history.height}
        history={history}
        contacts={contacts}
        fresh={fresh.has(entryId(history))}
        onOpen={open}
      />
    );
  });

  // Counted only once the list shown is the one asked for.
  const count = activityFor === listKey ? pending.length + confirmed.length : 0;
  const counted = `${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`;
  // The recipients are known only for sends made with this app on this computer.
  const emptyMessage = !filter
    ? (EMPTY_MESSAGE[historyType] ?? EMPTY_MESSAGE.All)
    : filter.own
      ? "No payments on this address"
      : "No record of a payment to this contact";

  return (
    <Flex direction="column" gap={12}>
      <DetailModal detail={detail} opened={showDetail} onClose={() => setShowDetail(false)} />
      <Flex justify="space-between" align="center" mih={36} gap={16}>
        {filter ? (
          <Flex align="center" gap={10} miw={0}>
            <Text c="var(--ink-2)" style={{ whiteSpace: "nowrap" }}>
              {count > 0 ? counted : "Transactions"} {filter.own ? "on" : "with"}
            </Text>
            <Tooltip label="Show all transactions">
              <UnstyledButton
                className="tag filter-chip"
                data-tone="accent"
                aria-label={`${filter.name}, show all transactions`}
                onClick={onClearFilter}
              >
                <span>{filter.name}</span>
                <IconX size={14} aria-hidden />
              </UnstyledButton>
            </Tooltip>
          </Flex>
        ) : (
          <Text c="var(--ink-2)">{count > 0 && counted}</Text>
        )}
        <Flex align="center" gap={12}>
          {controls}
        </Flex>
      </Flex>
      {children}
      <Box pos="relative" className="panel panel-clip" mih={rows.length > 0 ? 0 : 120}>
        {/* A refresh of the same list keeps its rows; another account's or
            filter's rows stay hidden until the new list arrives. */}
        <LoadingOverlay
          visible={loading && (rows.length === 0 || activityFor !== listKey)}
          zIndex={10}
          overlayProps={{ radius: 14, blur: 2 }}
        />
        {rows.length > 0 ? rows : !loading && <EmptyTable message={emptyMessage} />}
        {more}
      </Box>
    </Flex>
  );
}
