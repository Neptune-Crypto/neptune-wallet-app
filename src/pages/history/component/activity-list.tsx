import Amount from "@/components/amount";
import EmptyTable from "@/components/empty-table";
import IncomingModal from "@/components/incoming-modal";
import { Contact } from "@/database/types/contact";
import { queryAllContacts } from "@/store/contact/contact-slice";
import { useAllContacts } from "@/store/contact/hooks";
import { queryExecutionHistorys } from "@/store/execution/execution-slice";
import { usePendingSends } from "@/store/execution/hooks";
import { activityKey, queryActivityHistory } from "@/store/history/history-slice";
import {
  useActivityFor,
  useActivityTransactions,
  useLoadingActivityTx,
} from "@/store/history/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useIncomingPayments } from "@/store/incoming/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { MerageHistory, PendingSend } from "@/store/types";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { PaymentFilter, arrivedOn, pays } from "@/utils/activity";
import { receivedTitle } from "@/utils/address-name";
import { IncomingPayment } from "@/utils/api/types";
import { describeRecipients } from "@/utils/contact-name";
import { formatGroupHeading, formatTimeInGroup } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { awaitedPayments, incomingState } from "@/utils/incoming";
import { sentState } from "@/utils/sent";
import { useListRefresh } from "@/utils/use-list-refresh";
import { useNow } from "@/utils/use-now";
import { useRowsShown } from "@/utils/use-rows-shown";
import { Box, Flex, LoadingOverlay, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { IconArrowDownLeft, IconArrowUpRight, IconChevronRight, IconX } from "@tabler/icons-react";
import { ReactNode, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import DetailModal, { ActivityDetail } from "./datail-modal";
import IncomingRow from "./incoming-row";
import ListFrame from "./list-frame";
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

type DatedEntry = MerageHistory | IncomingPayment | PendingSend;

function timeOf(entry: DatedEntry) {
  if ("payment" in entry) {
    // An expired one gave its coins back at that time.
    if (sentState(entry) === "expired") return entry.payment.expires_at;
    return entry.timestamp || entry.payment.drops_at;
  }
  return "detected_at" in entry ? entry.detected_at : entry.timestamp;
}

interface ActivityRowProps {
  history: MerageHistory;
  time: string;
  contacts: Contact[];
  fresh: boolean;
  onOpen: (detail: ActivityDetail) => void;
}

// Memoized, so the list's clock does not draw every row again.
const ActivityRow = memo(function ActivityRow({
  history,
  time,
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
    time,
    `block ${history.height.toLocaleString("en-US")}`,
    history.fee ? `fee ${amountText(history.fee)}` : "",
    incoming && history.utxos.length > 1 ? `${history.utxos.length} coins` : "",
  ].filter(Boolean);
  return (
    <button
      type="button"
      className={fresh ? "list-row row-fresh" : "list-row"}
      onClick={() => onOpen({ history, title })}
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
 * `controls`, then the frame with `children` (the chart) and the list.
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
  const pendingList = usePendingSends();
  const contacts = useAllContacts();
  const { serverUrl } = useSettingActionData();
  const addressId = useCurrentWalledId();
  const dispatch = useAppDispatch();
  const now = useNow(30_000);
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const payments = useIncomingPayments();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [showPayment, setShowPayment] = useState(false);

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
    dispatch(queryExecutionHistorys({ serverUrl }));
  });

  useEffect(() => {
    dispatch(queryAllContacts());
  }, [dispatch]);

  const open = useCallback((next: ActivityDetail) => {
    setDetail(next);
    setShowDetail(true);
  }, []);

  const sends =
    historyType === "Received"
      ? []
      : pendingList.filter((send) => !filter || pays(send.batchOutput, filter.address));
  const pending = sends.filter((send) => sentState(send) === "awaiting");
  const incoming =
    historyType === "Sent"
      ? []
      : payments.filter(
          (payment) =>
            incomingState(payment) !== "confirmed" &&
            (!filter || arrivedOn([payment.received_on], filter))
        );
  const waiting = awaitedPayments(incoming);
  // Those that no block took stand among the confirmed entries, by date.
  const failed = [
    ...incoming.filter((payment) => !waiting.includes(payment)),
    ...sends.filter((send) => !pending.includes(send)),
  ];
  const dated: DatedEntry[] = [...(historyList ?? []), ...failed];
  if (failed.length > 0) dated.sort((a, b) => timeOf(b) - timeOf(a));
  const { shown, more } = useRowsShown(listKey, dated.length);

  function openPayment(id: string) {
    setPaymentId(id);
    setShowPayment(true);
  }

  const rows: ReactNode[] = [];
  if (waiting.length + pending.length > 0) {
    rows.push(
      <div key="pending-heading" className="list-heading section-label">
        Pending
      </div>
    );
    waiting.forEach((payment) => {
      rows.push(<IncomingRow key={payment.id} payment={payment} now={now} onOpen={openPayment} />);
    });
    pending.forEach((item) => {
      rows.push(<PendingRow key={`pending-${item.txid}`} item={item} showStatus onOpen={open} />);
    });
  }

  let lastHeading = "";
  dated.slice(0, shown).forEach((entry) => {
    const heading = formatGroupHeading(timeOf(entry), now);
    if (heading !== lastHeading) {
      lastHeading = heading;
      rows.push(
        <div key={`group-${heading}`} className="list-heading section-label">
          {heading}
        </div>
      );
    }
    rows.push(
      "payment" in entry ? (
        <PendingRow key={entry.txid} item={entry} showStatus onOpen={open} />
      ) : "detected_at" in entry ? (
        <IncomingRow key={entry.id} payment={entry} now={now} onOpen={openPayment} />
      ) : (
        <ActivityRow
          key={entry.height}
          history={entry}
          time={formatTimeInGroup(entry.timestamp, now)}
          contacts={contacts}
          fresh={fresh.has(entryId(entry))}
          onOpen={open}
        />
      )
    );
  });

  // Counted only once the list shown is the one asked for.
  const count = activityFor === listKey ? waiting.length + pending.length + dated.length : 0;
  const counted = `${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`;
  // The recipients are known only for sends made with this app on this computer.
  const emptyMessage = !filter
    ? (EMPTY_MESSAGE[historyType] ?? EMPTY_MESSAGE.All)
    : filter.own
      ? "No payments on this address"
      : "No record of a payment to this contact";

  return (
    <Flex direction="column" gap={12} flex={1} mih={0}>
      <DetailModal detail={detail} opened={showDetail} onClose={() => setShowDetail(false)} />
      <IncomingModal
        paymentId={paymentId}
        opened={showPayment}
        onClose={() => setShowPayment(false)}
      />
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
      <ListFrame list={listKey} top={children}>
        <Box pos="relative" mih={rows.length > 0 ? 0 : 120}>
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
      </ListFrame>
    </Flex>
  );
}
