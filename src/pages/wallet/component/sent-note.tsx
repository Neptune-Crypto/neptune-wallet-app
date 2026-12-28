import DetailModal, { ActivityDetail } from "@/pages/history/component/datail-modal";
import { useAllContacts } from "@/store/contact/hooks";
import { usePendingSends, useSending } from "@/store/execution/hooks";
import { canSendAgain, notedPayment, noteKey, paymentName, pendingDetail } from "@/utils/sent";
import { useSendAgain } from "@/utils/use-send-again";
import { ActionIcon, Button, Text } from "@mantine/core";
import { useLocalStorage } from "@mantine/hooks";
import { IconAlertTriangle, IconInfoCircle, IconX } from "@tabler/icons-react";
import { useState } from "react";

/**
 * Tells about a payment that didn't go through or that expired, until the user
 * closes the note. One at a time.
 */
export default function SentNote() {
  const sends = usePendingSends();
  const contacts = useAllContacts();
  const sending = useSending();
  const sendAgain = useSendAgain();
  const [closed, setClosed] = useLocalStorage<string[]>({
    key: "closed-payment-notes",
    defaultValue: [],
    getInitialValueInEffect: false,
  });
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const send = notedPayment(sends, closed);

  return (
    <>
      <DetailModal detail={detail} opened={showDetail} onClose={() => setShowDetail(false)} />
      {send && (
        <div
          className="note"
          data-tone={send.payment.status === "Dropped" ? "warning" : undefined}
          style={{ alignItems: "center", marginTop: 16 }}
        >
          {send.payment.status === "Dropped" ? (
            <IconAlertTriangle size={18} />
          ) : (
            <IconInfoCircle size={18} />
          )}
          <span style={{ flex: 1 }}>
            <Text span inherit fw={620}>
              Your {paymentName(send, contacts)}{" "}
              {send.payment.status === "Dropped" ? "didn't go through." : "expired."}
            </Text>{" "}
            {send.payment.status === "Expired"
              ? "No block took it in three days, so its coins are available again."
              : `The money is still yours.${canSendAgain(send) ? " You can send it again." : ""}`}
          </span>
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              setDetail(pendingDetail(send));
              setShowDetail(true);
            }}
          >
            Details
          </Button>
          {canSendAgain(send) && (
            <Button
              size="xs"
              variant="default"
              disabled={!!sending}
              onClick={() => sendAgain(send)}
            >
              Send again
            </Button>
          )}
          <ActionIcon
            aria-label="Dismiss"
            c="inherit"
            onClick={() => setClosed((keys) => [...keys, noteKey(send)])}
          >
            <IconX size={18} />
          </ActionIcon>
        </div>
      )}
    </>
  );
}
