import Tag from "@/components/tag";
import DetailModal, { ActivityDetail } from "@/pages/history/component/datail-modal";
import PendingRow from "@/pages/history/component/pending-row";
import { useAllContacts } from "@/store/contact/hooks";
import { usePendingSends, useRequesetSendTransactionResponse } from "@/store/execution/hooks";
import { PendingSend } from "@/store/types";
import { formatDuration } from "@/utils/format";
import { openPayments, sentState, sentTitle } from "@/utils/sent";
import { useNow } from "@/utils/use-now";
import { Collapse, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconAlertTriangle, IconChevronDown, IconClock } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import classes from "./send.module.css";

// The sends that still hold coins, one row each. A row opens the same details
// dialog as on History.
export default function ExecutionCard() {
  const [opened, { toggle }] = useDisclosure(false);
  const sends = openPayments(usePendingSends());
  const contacts = useAllContacts();
  const requesTransactionResponse = useRequesetSendTransactionResponse();
  const now = useNow(15_000);
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [showDetail, setShowDetail] = useState(false);

  useEffect(() => {
    if (requesTransactionResponse.transaction && sends.length > 0 && !opened) {
      toggle();
    }
  }, [requesTransactionResponse]);

  // A send this app has no record of comes without recipients and with a
  // timestamp of 0.
  function describe(send: PendingSend) {
    const title = sentTitle(send, contacts);
    if (!send.timestamp) return title;
    const begun = send.payment.sent_again ? "sent again" : "started";
    return `${title}, ${begun} ${formatDuration((now - send.timestamp) / 1000)} ago`;
  }

  if (sends.length === 0) return null;

  const dropped = sends.filter((send) => sentState(send) === "dropped").length;
  const waiting = sends.length - dropped;
  const newest = sends.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  const summary = sends.length === 1 ? describe(newest) : `Newest: ${describe(newest)}`;

  return (
    <div className="panel panel-clip">
      <DetailModal detail={detail} opened={showDetail} onClose={() => setShowDetail(false)} />
      {/* The whole header is the disclosure trigger (a real button, so it is
          keyboard-focusable); the chevron is just the state indicator. */}
      <UnstyledButton className={classes.pendingHeader} onClick={toggle} aria-expanded={opened}>
        {waiting > 0 && (
          <Tag tone="warning" icon={<IconClock size={13} />}>
            {waiting} awaiting confirmation
          </Tag>
        )}
        {dropped > 0 && (
          <Tag tone="negative" icon={<IconAlertTriangle size={13} />}>
            {dropped} didn't go through
          </Tag>
        )}
        {/* Hidden while open, as the rows below say the same, and beside two
            tags, which leave it no room. */}
        <Text c="var(--ink-2)" truncate style={{ flex: 1 }}>
          {opened || (waiting > 0 && dropped > 0) ? null : summary}
        </Text>
        <IconChevronDown
          size={16}
          color="var(--ink-3)"
          style={{
            transform: opened ? "rotate(-180deg)" : "none",
            transition: "transform 0.2s ease",
          }}
        />
      </UnstyledButton>
      <Collapse in={opened}>
        {sends.map((send) => (
          <PendingRow
            key={send.txid}
            item={send}
            onOpen={(next) => {
              setDetail(next);
              setShowDetail(true);
            }}
          />
        ))}
      </Collapse>
    </div>
  );
}
