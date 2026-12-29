import Amount from "@/components/amount";
import DialogFooter from "@/components/dialog-footer";
import PaymentSteps from "@/components/payment-steps";
import RemoveExpired from "@/components/remove-expired";
import Tag from "@/components/tag";
import { useIncomingPayments } from "@/store/incoming/hooks";
import { useAtTip, useChainTip } from "@/store/sync/hooks";
import { IncomingPayment } from "@/utils/api/types";
import { formatExact } from "@/utils/format";
import {
  confirmationsText,
  incomingState,
  IncomingState,
  incomingSteps,
  incomingTitle,
  isExpired,
} from "@/utils/incoming";
import { useNow } from "@/utils/use-now";
import { Button, Flex, FocusTrap, Modal, Text } from "@mantine/core";
import { IconAlertTriangle, IconCheck, IconClock, IconInfoCircle } from "@tabler/icons-react";
import { ReactNode, useRef } from "react";

const TAGS: Record<IncomingState, ReactNode> = {
  awaiting: (
    <Tag tone="warning" icon={<IconClock size={13} />}>
      Awaiting confirmation
    </Tag>
  ),
  dropped: (
    <Tag tone="negative" icon={<IconAlertTriangle size={13} />}>
      Didn't go through
    </Tag>
  ),
  confirmed: (
    <Tag tone="positive" icon={<IconCheck size={13} />}>
      Confirmed
    </Tag>
  ),
};

/** Details of an incoming payment, which follow it into a block while open. */
export default function IncomingModal({
  paymentId,
  opened,
  onClose,
}: {
  paymentId: string | null;
  opened: boolean;
  onClose: () => void;
}) {
  const tip = useChainTip();
  const atTip = useAtTip();
  const now = useNow(30_000);
  // Kept, since a payment can leave the list while its details are open.
  const last = useRef<IncomingPayment | undefined>(undefined);
  const payment =
    useIncomingPayments().find((item) => item.id === paymentId) ??
    (last.current?.id === paymentId ? last.current : undefined);
  last.current = payment;
  const state = payment && incomingState(payment);
  // A block that was not scanned yet can still have it.
  const expired = !!payment && atTip && isExpired(payment, now);

  return (
    <Modal
      opened={opened && !!payment}
      size="lg"
      onClose={onClose}
      title={payment ? incomingTitle(payment) : ""}
    >
      <FocusTrap.InitialFocus />
      {payment && state && (
        <>
          <Text fz={26} fw={650} mb={4}>
            <Amount value={payment.amount} signed unit incoming={state === "confirmed"} />
          </Text>
          <Flex align="center" gap={10} wrap="wrap">
            {TAGS[state]}
            <Text c="var(--ink-2)">
              {payment.block
                ? [
                    formatExact(payment.block.timestamp),
                    `block ${payment.block.height.toLocaleString("en-US")}`,
                    confirmationsText(payment.block.height, tip),
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : `Detected ${formatExact(payment.detected_at)}`}
            </Text>
          </Flex>
          <PaymentSteps steps={incomingSteps(payment, tip)} />
          {state === "awaiting" && (
            <div className="note" style={{ marginTop: 16 }}>
              <IconInfoCircle size={18} />
              <span>
                Blocks come about every 10 minutes. Don't hand anything over for this payment until
                one has it.
              </span>
            </div>
          )}
          {state === "dropped" && (
            <div className="note" data-tone="warning" style={{ marginTop: 16 }}>
              <IconAlertTriangle size={18} />
              <span>
                {expired
                  ? "No block took this payment in three days, so it can no longer arrive."
                  : "No block took this payment within 10 hours, so it will most likely not arrive."}{" "}
                Ask the sender to send it again.
              </span>
            </div>
          )}
          <DialogFooter>
            {expired && <RemoveExpired id={payment.id} onRemoved={onClose} />}
            <Button onClick={onClose}>OK</Button>
          </DialogFooter>
        </>
      )}
    </Modal>
  );
}
