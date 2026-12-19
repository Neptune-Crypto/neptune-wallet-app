import Tag from "@/components/tag";
import { ExecutionHistory } from "@/database/types/localhistory";
import DetailModal, { ActivityDetail } from "@/pages/history/component/datail-modal";
import PendingRow from "@/pages/history/component/pending-row";
import { useAllContacts } from "@/store/contact/hooks";
import {
  useExecutionAddressId,
  useExecutionDatas,
  useRequesetSendTransactionResponse,
} from "@/store/execution/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { describeRecipients } from "@/utils/contact-name";
import { formatDuration } from "@/utils/format";
import { useNow } from "@/utils/use-now";
import { Collapse, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconChevronDown, IconClock } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import classes from "./send.module.css";

// Sends that have left this wallet and wait for a block, one row each. A row
// opens the same details dialog as on History, which holds Forget.
export default function ExecutionCard() {
  const [opened, { toggle }] = useDisclosure(false);
  const executions = useExecutionDatas();
  const executionAddressId = useExecutionAddressId();
  const walletId = useCurrentWalledId();
  const contacts = useAllContacts();
  const requesTransactionResponse = useRequesetSendTransactionResponse();
  const now = useNow(15_000);
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [showDetail, setShowDetail] = useState(false);

  useEffect(() => {
    if (requesTransactionResponse.transaction && executions && executions.length > 0 && !opened) {
      toggle();
    }
  }, [requesTransactionResponse]);

  // A transaction the node reports but this app did not send has no local
  // record: no recipients and a timestamp of 0.
  function describe(item: ExecutionHistory) {
    const addresses = (item.batchOutput ?? []).map((output) => output.toAddress);
    const to =
      addresses.length > 0 ? `Sending to ${describeRecipients(contacts, addresses)}` : "Sending";
    if (!item.timestamp) return to;
    return `${to}, started ${formatDuration((now - item.timestamp) / 1000)} ago`;
  }

  // Only show the section when there is something in progress — and only when
  // the stored list actually belongs to the active account: after an account
  // switch the previous account's pending list would otherwise flash here
  // until the refetch for the new account lands.
  if (!executions || executions.length === 0 || executionAddressId !== walletId) {
    return null;
  }

  const newest = executions.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  const summary = executions.length === 1 ? describe(newest) : `Newest: ${describe(newest)}`;

  return (
    <div className="panel panel-clip">
      <DetailModal detail={detail} opened={showDetail} onClose={() => setShowDetail(false)} />
      {/* The whole header is the disclosure trigger (a real button, so it is
          keyboard-focusable); the chevron is just the state indicator. */}
      <UnstyledButton className={classes.pendingHeader} onClick={toggle} aria-expanded={opened}>
        <Tag tone="warning" icon={<IconClock size={13} />}>
          {executions.length} pending
        </Tag>
        {/* Hidden while open: the rows below say the same. */}
        <Text c="var(--ink-2)" truncate style={{ flex: 1 }}>
          {opened ? null : summary}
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
        {executions.map((item) => (
          <PendingRow
            key={item.txid}
            item={item}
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
