import Amount from "@/components/amount";
import Tag from "@/components/tag";
import { useAllContacts } from "@/store/contact/hooks";
import { PendingSend } from "@/store/types";
import { formatDuration, formatTimeInGroup } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { pendingDetail, sentState, SentState, sentTitle } from "@/utils/sent";
import { useNow } from "@/utils/use-now";
import { Box, Text } from "@mantine/core";
import { IconAlertTriangle, IconChevronRight, IconClock, IconClockX } from "@tabler/icons-react";
import { ReactNode } from "react";
import { ActivityDetail } from "./datail-modal";

const ICONS: Record<SentState, ReactNode> = {
  awaiting: <IconClock size={17} />,
  dropped: <IconAlertTriangle size={17} />,
  expired: <IconClockX size={17} />,
};
const TONES: Record<SentState, string | undefined> = {
  awaiting: "pending",
  dropped: "negative",
  expired: undefined,
};

/**
 * A send that no block has taken as one row, on History and on Send; a click
 * opens its details. `showStatus` adds a tag with its state, for lists that mix
 * these and confirmed entries.
 */
export default function PendingRow({
  item,
  showStatus = false,
  onOpen,
}: {
  item: PendingSend;
  showStatus?: boolean;
  onOpen: (detail: ActivityDetail) => void;
}) {
  const contacts = useAllContacts();
  const now = useNow(30_000);
  const amountText = useAmountText();
  const state = sentState(item);
  const detail = pendingDetail(item);
  // On History, a dropped one stands under the day or month it was sent.
  const age =
    showStatus && state === "dropped"
      ? formatTimeInGroup(item.timestamp, now)
      : `${formatDuration((now - item.timestamp) / 1000)} ago`;
  const begun = item.payment.sent_again ? "Sent again" : "Started";
  const facts = [item.timestamp && `${begun} ${age}`, item.fee && `fee ${amountText(item.fee)}`]
    .filter(Boolean)
    .join(" · ");

  let text: ReactNode = facts;
  if (state === "expired") {
    const expired = formatTimeInGroup(item.payment.expires_at, now);
    text = `${expired} · no block took it · its coins are available again`;
  }
  if (state === "dropped") {
    text = (
      <>
        {showStatus && <span className="wide-only">{facts}</span>}
        <span className={showStatus ? "narrow-only" : undefined}>
          <Text span inherit c="var(--color-negative)">
            Didn't go through
          </Text>
          {item.timestamp > 0 && ` · ${begun.toLowerCase()} ${age}`}
        </span>
      </>
    );
  }

  return (
    <button type="button" className="list-row" onClick={() => onOpen(detail)}>
      <div className="icon-disc" data-tone={TONES[state]}>
        {ICONS[state]}
      </div>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text fw={560} truncate>
          {sentTitle(item, contacts)}
        </Text>
        {text && (
          <Text fz={13} c="var(--ink-2)">
            {text}
          </Text>
        )}
      </Box>
      {/* In narrow windows the Pending heading above or the line under the name
          says it alone. */}
      {showStatus && state !== "expired" && (
        <span className="wide-only">
          {state === "dropped" ? (
            <Tag tone="negative">Didn't go through</Tag>
          ) : (
            <Tag tone="warning">Awaiting confirmation</Tag>
          )}
        </span>
      )}
      {item.batchOutput.length > 0 && (
        <Amount
          value={detail.history.changeAmount}
          signed
          unit
          fw={620}
          gone={state === "expired"}
        />
      )}
      <IconChevronRight size={16} color="var(--ink-3)" />
    </button>
  );
}
