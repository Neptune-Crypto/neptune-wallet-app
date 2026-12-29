import Amount from "@/components/amount";
import ContactAvatar from "@/components/contact-avatar";
import DialogFooter from "@/components/dialog-footer";
import Disclosure from "@/components/disclosure";
import MonoText from "@/components/mono-text";
import PaymentSteps from "@/components/payment-steps";
import RemoveExpired from "@/components/remove-expired";
import Tag from "@/components/tag";
import TxOutputs from "@/components/tx-outputs";
import { useAllContacts } from "@/store/contact/hooks";
import { usePendingSends, useSending } from "@/store/execution/hooks";
import { useActivityTransactions } from "@/store/history/hooks";
import { useChainTip } from "@/store/sync/hooks";
import { MerageHistory, PendingSend } from "@/store/types";
import { bigNumberPlusToString } from "@/utils/common";
import { contactDisplayName, describeRecipients } from "@/utils/contact-name";
import { formatExact } from "@/utils/format";
import { confirmationsText, incomingSteps } from "@/utils/incoming";
import {
  canSendAgain,
  confirmedSteps,
  pendingDetail,
  sentAdvice,
  sentState,
  SentState,
  sentSteps,
  sentTitle,
} from "@/utils/sent";
import { buildOutputGroups } from "@/utils/tx-output";
import { useFreeCoins } from "@/utils/use-free-coins";
import { useNow } from "@/utils/use-now";
import { useSendAgain } from "@/utils/use-send-again";
import { Box, Button, Flex, FocusTrap, Modal, ScrollArea, Text } from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconClockX,
  IconInfoCircle,
} from "@tabler/icons-react";
import { ReactNode } from "react";
import HistoryUtxoCard from "./history-utxo";

export interface ActivityDetail {
  history: MerageHistory;
  /** A confirmed entry's title, e.g. "Received" or "Sent to Alice". */
  title?: string;
  /** A send that no block has taken. */
  send?: PendingSend;
}

const TAGS: Record<SentState, ReactNode> = {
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
  expired: <Tag icon={<IconClockX size={13} />}>Expired</Tag>,
};

interface Props {
  detail: ActivityDetail | null;
  opened: boolean;
  onClose: () => void;
}

interface Recipient {
  address: string;
  amount?: string;
}

// Who a send went to: from what the user entered, or failing that from the
// outputs that carry an address.
function recipientsOf(history: MerageHistory): Recipient[] {
  if (history.batchOutput && history.batchOutput.length > 0) {
    return history.batchOutput.map((output) => ({
      address: output.toAddress,
      amount: output.amount,
    }));
  }
  return (buildOutputGroups(history.outputs ?? []) ?? [])
    .filter((group) => !group.isChange && group.address)
    .map((group) => ({
      address: group.address as string,
      amount: group.items.every((item) => item.amount)
        ? group.items.reduce((sum, item) => bigNumberPlusToString(sum, item.amount ?? "0"), "0")
        : undefined,
    }));
}

function counted(count: number, one: string, many: string) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/**
 * What to show for `detail` now: a send can change state, or get into a block,
 * while its details are open. `listed` tells whether it is still among the
 * sends without a block.
 */
function useCurrentDetail(detail: ActivityDetail | null) {
  const contacts = useAllContacts();
  const sends = usePendingSends();
  const activity = useActivityTransactions();
  if (!detail?.send) return { history: detail?.history, title: detail?.title, listed: false };

  const { txid } = detail.send;
  const listed = sends.find((send) => send.txid === txid);
  const confirmed = listed ? undefined : activity?.find((entry) => entry.txid === txid);
  if (confirmed) {
    const addresses = (confirmed.batchOutput ?? []).map((output) => output.toAddress);
    const to = addresses.length > 0 ? ` to ${describeRecipients(contacts, addresses)}` : "";
    return { history: confirmed, title: `Sent${to}`, listed: false };
  }
  const send = listed ?? detail.send;
  return { ...pendingDetail(send), title: sentTitle(send, contacts), listed: !!listed };
}

export default function DetailModal({ detail, opened, onClose }: Props) {
  const contacts = useAllContacts();
  const tip = useChainTip();
  const now = useNow(30_000);
  const sending = useSending();
  const sendAgain = useSendAgain();
  const { confirmFree, freeing } = useFreeCoins();
  const current = useCurrentDetail(detail);
  const { history, listed } = current;
  const send = "send" in current ? current.send : undefined;
  const state = send && sentState(send);
  const incoming = !!history && !history.changeAmount.startsWith("-");
  const outputCount = history
    ? Math.max(history.outputs?.length ?? 0, history.batchOutput?.length ?? 0)
    : 0;
  const recipients = history && !incoming ? recipientsOf(history) : [];
  const technical = history
    ? [
        outputCount > 0 ? counted(outputCount, "output", "outputs") : "",
        history.utxos.length > 0 ? counted(history.utxos.length, "coin", "coins") : "",
      ].filter(Boolean)
    : [];

  return (
    <Modal
      opened={opened}
      size="lg"
      onClose={onClose}
      title={current.title ?? "Activity details"}
      scrollAreaComponent={ScrollArea.Autosize}
    >
      <FocusTrap.InitialFocus />
      {history && (
        <>
          {/* Not known for a send this app has no record of. */}
          {(!send || send.batchOutput.length > 0) && (
            <Text fz={26} fw={650} mb={4}>
              <Amount
                value={history.changeAmount}
                signed
                unit
                incoming={incoming}
                gone={state === "expired"}
              />
            </Text>
          )}
          <Flex align="center" gap={10} wrap="wrap">
            {state ? (
              TAGS[state]
            ) : history.height ? (
              <Tag tone="positive" icon={<IconCheck size={13} />}>
                Confirmed
              </Tag>
            ) : null}
            <Text c="var(--ink-2)">
              {[
                send && state === "expired"
                  ? formatExact(send.payment.expires_at)
                  : history.timestamp
                    ? `${send ? `${send.payment.sent_again ? "Sent again" : "Started"} ` : ""}${formatExact(history.timestamp)}`
                    : "",
                history.height ? `block ${history.height.toLocaleString("en-US")}` : "",
                confirmationsText(history.height, tip),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Flex>
          {history.detectedAt && (
            <PaymentSteps
              steps={incomingSteps(
                {
                  detected_at: history.detectedAt,
                  dropped: false,
                  block: { height: history.height, timestamp: history.timestamp },
                },
                tip
              )}
            />
          )}
          {!incoming && history.sentAt && history.height > 0 && (
            <PaymentSteps
              steps={confirmedSteps(
                {
                  sentAt: history.sentAt,
                  height: history.height,
                  timestamp: history.timestamp,
                },
                tip
              )}
            />
          )}
          {send && (
            <>
              <PaymentSteps steps={sentSteps(send)} />
              <div
                className="note"
                data-tone={state === "dropped" ? "warning" : undefined}
                style={{ marginTop: 16 }}
              >
                {state === "dropped" ? (
                  <IconAlertTriangle size={18} />
                ) : (
                  <IconInfoCircle size={18} />
                )}
                <span>{sentAdvice(send, contacts, now)}</span>
              </div>
            </>
          )}
          {recipients.length > 0 && (
            <Box mt={14}>
              <Text fw={620}>To</Text>
              {recipients.map((recipient, index) => {
                const name = contactDisplayName(contacts, recipient.address);
                return (
                  <Flex key={index} direction="row" align="center" gap={12} py={8}>
                    <ContactAvatar name={name} />
                    <Box style={{ flex: 1, minWidth: 0 }}>
                      <Text fw={560} c={name ? undefined : "var(--ink-2)"}>
                        {name ?? "Not in your contacts"}
                      </Text>
                      <MonoText
                        value={recipient.address}
                        copyLabel="Copy address"
                        c="var(--ink-2)"
                      />
                    </Box>
                    {recipient.amount && <Amount value={recipient.amount} fw={620} />}
                  </Flex>
                );
              })}
            </Box>
          )}
          <div style={{ marginTop: 10, borderTop: "1px solid var(--line-2)", paddingTop: 6 }}>
            {history.fee ? (
              <div className="kv">
                <Text c="var(--ink-2)">Network fee</Text>
                <Amount value={history.fee} unit />
              </div>
            ) : null}
            {history.priorityFee ? (
              <div className="kv">
                <Text c="var(--ink-2)">Priority fee</Text>
                <Amount value={history.priorityFee} unit />
              </div>
            ) : null}
            {history.txid ? (
              <div className="kv">
                <Text c="var(--ink-2)">Transaction ID</Text>
                <MonoText value={history.txid} copyLabel="Copy transaction ID" />
              </div>
            ) : null}
          </div>
          {technical.length > 0 && (
            <Box mt={8}>
              <Disclosure label="Technical details" summary={technical.join(" · ")}>
                {outputCount > 0 && (
                  <>
                    <Text fw={620} mt={10} mb={8}>
                      Outputs
                    </Text>
                    <TxOutputs outputs={history.outputs ?? []} batchOutput={history.batchOutput} />
                  </>
                )}
                {history.utxos.length > 0 && (
                  <>
                    <Text fw={620} mt={16} mb={4}>
                      Coins
                    </Text>
                    <HistoryUtxoCard datas={history.utxos} incoming={incoming} />
                  </>
                )}
              </Disclosure>
            </Box>
          )}
          <DialogFooter>
            {send && listed && send.payment.can_free && (
              <Button
                variant="subtle"
                color="red"
                mr="auto"
                // Minus its padding and border, so its text lines up with the content.
                ml={-19}
                disabled={freeing || !!sending}
                onClick={() => confirmFree(send, onClose)}
              >
                Free the coins
              </Button>
            )}
            {send && listed && state === "expired" && (
              <RemoveExpired id={send.txid} onRemoved={onClose} />
            )}
            {send && listed && canSendAgain(send) ? (
              <>
                <Button variant="default" onClick={onClose}>
                  Not now
                </Button>
                <Button
                  disabled={!!sending}
                  onClick={() => {
                    onClose();
                    sendAgain(send);
                  }}
                >
                  Send again
                </Button>
              </>
            ) : (
              <Button onClick={onClose}>OK</Button>
            )}
          </DialogFooter>
        </>
      )}
    </Modal>
  );
}
