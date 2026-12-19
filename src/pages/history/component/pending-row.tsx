import Amount from "@/components/amount";
import Tag from "@/components/tag";
import { ExecutionHistory } from "@/database/types/localhistory";
import { useAllContacts } from "@/store/contact/hooks";
import { MerageHistory } from "@/store/types";
import { bigNumberPlusToString } from "@/utils/common";
import { describeRecipients } from "@/utils/contact-name";
import { formatDuration } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { useNow } from "@/utils/use-now";
import { Box, Text } from "@mantine/core";
import { IconChevronRight, IconClock } from "@tabler/icons-react";
import { ActivityDetail } from "./datail-modal";

// A pending send in the shape of a confirmed entry, so both open the same detail.
export function pendingAsHistory(item: ExecutionHistory): MerageHistory {
  let total = (item.batchOutput ?? []).reduce(
    (sum, output) => bigNumberPlusToString(sum, output.amount || "0"),
    "0"
  );
  total = bigNumberPlusToString(total, item.fee || "0");
  total = bigNumberPlusToString(total, item.priorityFee || "0");
  return {
    txid: item.txid,
    form: item.address,
    message: "",
    changeAmount: "- " + total,
    fee: item.fee,
    priorityFee: item.priorityFee,
    timestamp: item.timestamp,
    index: 0,
    height: 0,
    release_date: null,
    outputs: item.outputs,
    batchOutput: item.batchOutput,
    utxos: [],
  };
}

/**
 * A pending send as one row, on History and on Send; a click opens its details.
 * `showStatus` adds the "Awaiting confirmation" tag, for lists that mix
 * pending and confirmed entries.
 */
export default function PendingRow({
  item,
  showStatus = false,
  onOpen,
}: {
  item: ExecutionHistory;
  showStatus?: boolean;
  onOpen: (detail: ActivityDetail) => void;
}) {
  const contacts = useAllContacts();
  const now = useNow(30_000);
  const amountText = useAmountText();
  const history = pendingAsHistory(item);
  const addresses = (item.batchOutput ?? []).map((output) => output.toAddress);
  // A send the node reports but this app did not make has no recipients.
  const known = addresses.length > 0;
  const title = known ? `Sending to ${describeRecipients(contacts, addresses)}` : "Sending";
  const facts = [
    item.timestamp ? `Started ${formatDuration((now - item.timestamp) / 1000)} ago` : "",
    item.fee ? `fee ${amountText(item.fee)}` : "",
  ].filter(Boolean);

  return (
    <button
      type="button"
      className="list-row"
      onClick={() => onOpen({ history, title, pending: true })}
    >
      <div className="icon-disc" data-tone="pending">
        <IconClock size={17} />
      </div>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text fw={560} truncate>
          {title}
        </Text>
        {facts.length > 0 && (
          <Text fz={13} c="var(--ink-2)">
            {facts.join(" · ")}
          </Text>
        )}
      </Box>
      {/* In narrow windows the Pending heading above says it alone. */}
      {showStatus && (
        <span className="wide-only">
          <Tag tone="warning">Awaiting confirmation</Tag>
        </span>
      )}
      {known && <Amount value={history.changeAmount} signed unit fw={620} />}
      <IconChevronRight size={16} color="var(--ink-3)" />
    </button>
  );
}
