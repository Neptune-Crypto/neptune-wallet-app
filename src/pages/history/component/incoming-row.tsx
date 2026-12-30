import Amount from "@/components/amount";
import Tag from "@/components/tag";
import { IncomingPayment } from "@/utils/api/types";
import { formatAgo, formatTimeInGroup } from "@/utils/format";
import { incomingState, incomingTitle, isExpired } from "@/utils/incoming";
import { Box, Text } from "@mantine/core";
import { IconAlertTriangle, IconArrowDownLeft, IconChevronRight } from "@tabler/icons-react";

/** A payment on its way to this account, or one that no block took. */
export default function IncomingRow({
  payment,
  now,
  onOpen,
}: {
  payment: IncomingPayment;
  now: number;
  onOpen: (id: string) => void;
}) {
  const dropped = incomingState(payment) === "dropped";
  // A dropped one stands under the day or month it was detected.
  const detected = dropped
    ? formatTimeInGroup(payment.detected_at, now)
    : formatAgo((now - payment.detected_at) / 1000);

  return (
    <button type="button" className="list-row" onClick={() => onOpen(payment.id)}>
      <div className="icon-disc" data-tone={dropped ? "negative" : "pending"}>
        {dropped ? <IconAlertTriangle size={17} /> : <IconArrowDownLeft size={17} />}
      </div>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text fw={560} truncate>
          {incomingTitle(payment)}
        </Text>
        <Text fz={13} c="var(--ink-2)">
          {/* In narrow windows the tag is hidden, and this says it instead. */}
          {dropped && (
            <Text span inherit className="narrow-only" c="var(--color-negative)">
              Didn't go through
            </Text>
          )}
          <span className={dropped ? "wide-only" : undefined}>Detected {detected}</span>
          {" · "}
          {isExpired(payment, now)
            ? "no block took it"
            : dropped
              ? "ask the sender to send it again"
              : "not in your balance yet"}
        </Text>
      </Box>
      <span className="wide-only">
        {dropped ? (
          <Tag tone="negative">Didn't go through</Tag>
        ) : (
          <Tag tone="warning">Awaiting confirmation</Tag>
        )}
      </span>
      <Amount value={payment.amount} signed unit fw={620} />
      <IconChevronRight size={16} color="var(--ink-3)" />
    </button>
  );
}
