import Amount from "@/components/amount";
import Tag from "@/components/tag";
import TxOutputs from "@/components/tx-outputs";
import { ExecutionHistory } from "@/database/types/localhistory";
import { useAllContacts } from "@/store/contact/hooks";
import { removeExecutionTransactionHistory } from "@/store/execution/execution-slice";
import {
  useExecutionAddressId,
  useExecutionDatas,
  useRequesetSendTransactionResponse,
} from "@/store/execution/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { forgetPendingTransaction } from "@/utils/api/apis";
import { bigNumberPlusToString } from "@/utils/common";
import { openConfirm } from "@/utils/confirm";
import { describeRecipients } from "@/utils/contact-name";
import { describeError } from "@/utils/error-text";
import { formatDuration, formatExact } from "@/utils/format";
import { notify } from "@/utils/notify";
import { useNow } from "@/utils/use-now";
import {
  Box,
  Button,
  Collapse,
  Flex,
  List,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconChevronDown, IconClock } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import classes from "./send.module.css";

// Sends that have left this wallet and wait for a block. One line while
// closed; each transaction's detail and its Forget action when opened.
export default function ExecutionCard() {
  const [opened, { toggle }] = useDisclosure(false);
  const executions = useExecutionDatas();
  const executionAddressId = useExecutionAddressId();
  const { serverUrl } = useSettingActionData();
  const walletId = useCurrentWalledId();
  const contacts = useAllContacts();
  const dispatch = useAppDispatch();
  const [loadingForget, setLoadingForget] = useState(false);
  const requesTransactionResponse = useRequesetSendTransactionResponse();
  const now = useNow(15_000);

  useEffect(() => {
    if (requesTransactionResponse.transaction && executions && executions.length > 0 && !opened) {
      toggle();
    }
  }, [requesTransactionResponse]);

  // "Forget" only deletes this app's local records (the pending entry and the
  // coins' pending-spent markers) — it does NOT recall the transaction from the
  // network. Spell that out before acting, since users will read it as "cancel".
  function confirmForget(txid: string) {
    openConfirm({
      title: "Forget this pending transaction?",
      children: (
        <Stack gap={12}>
          <Text>
            Forgetting removes the transaction from this app's pending list. It does not cancel it:
            if it already reached the network, it can still confirm.
          </Text>
          <List size="sm" spacing={8}>
            <List.Item>
              <b>Coins are freed:</b> the coins it uses become available to spend again in this app.
            </List.Item>
            <List.Item>
              <b>If it still confirms:</b> those coins are spent after all, and any new transaction
              that reused them will fail.
            </List.Item>
          </List>
          <Text>
            Only forget a transaction you believe is permanently stuck or was never broadcast.
          </Text>
        </Stack>
      ),
      labels: { confirm: "Forget", cancel: "Cancel" },
      confirmProps: { color: "red" },
      onConfirm: () => forgetTx(txid),
    });
  }

  async function forgetTx(txid: string) {
    const id = notify.loading("Forgetting transaction", "Forgetting transaction, please wait...");
    try {
      setLoadingForget(true);
      await forgetPendingTransaction({ serverUrl, txid });
      dispatch(
        removeExecutionTransactionHistory({
          txid,
          addressId: walletId,
          serverUrl,
        })
      );
      // Forgetting frees the pending coins, so refetch what shows them.
      dispatch(queryWalletBalance({ serverUrl }));
      dispatch(queryWallets());
      notify.done(id, "Transaction forgotten", "Transaction forgotten successfully");
    } catch (error: any) {
      // Title = the action, body = the reason.
      notify.failed(id, "Couldn't forget transaction", describeError(error, "Please try again."));
    }
    setLoadingForget(false);
  }

  function amountOf(item: ExecutionHistory) {
    return (item.batchOutput ?? []).reduce(
      (sum, output) => bigNumberPlusToString(sum, output.amount || "0"),
      "0"
    );
  }

  // Total value spent: outputs + fee (+ priority fee, when present).
  function totalOf(item: ExecutionHistory) {
    let total = bigNumberPlusToString(amountOf(item), item.fee || "0");
    if (item.priorityFee) {
      total = bigNumberPlusToString(total, item.priorityFee);
    }
    return total;
  }

  // A transaction the node reports but this app did not send has no local
  // record: no recipients and a timestamp of 0.
  function describe(item: ExecutionHistory) {
    const addresses = (item.batchOutput ?? []).map((output) => output.toAddress);
    const to = addresses.length > 0 ? `Sent to ${describeRecipients(contacts, addresses)}` : "Sent";
    if (!item.timestamp) return to;
    return `${to} ${formatDuration((now - item.timestamp) / 1000)} ago`;
  }

  // Only show the section when there is something in progress — and only when
  // the stored list actually belongs to the active account: after an account
  // switch the previous account's pending list would otherwise flash here
  // until the refetch for the new account lands.
  if (!executions || executions.length === 0 || executionAddressId !== walletId) {
    return null;
  }

  const newest = executions.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  const summary =
    executions.length === 1
      ? `${describe(newest)}, awaiting confirmation`
      : `Newest: ${describe(newest)}`;

  return (
    <div className="panel">
      {/* The whole header is the disclosure trigger (a real button, so it is
          keyboard-focusable); the chevron is just the state indicator. */}
      <UnstyledButton className={classes.pendingHeader} onClick={toggle} aria-expanded={opened}>
        <Tag tone="warning" icon={<IconClock size={13} />}>
          {executions.length} pending
        </Tag>
        <Text c="var(--ink-2)" truncate style={{ flex: 1 }}>
          {summary}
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
          <div key={item.txid} className={classes.pendingItem}>
            <Flex direction="row" justify="space-between" align="center" gap={12}>
              <Tooltip
                label={formatExact(item.timestamp)}
                openDelay={300}
                disabled={!item.timestamp}
              >
                <Text fw={560}>{describe(item)}</Text>
              </Tooltip>
              <Button
                variant="subtle"
                color="red"
                size="xs"
                disabled={loadingForget}
                onClick={() => confirmForget(item.txid)}
              >
                Forget
              </Button>
            </Flex>
            <Box maw={420}>
              <div className="kv">
                <Text c="var(--ink-2)">Amount</Text>
                <Amount value={amountOf(item)} />
              </div>
              <div className="kv">
                <Text c="var(--ink-2)">Network fee</Text>
                <Amount value={item.fee} />
              </div>
              {item.priorityFee && (
                <div className="kv">
                  <Text c="var(--ink-2)">Priority fee</Text>
                  <Amount value={item.priorityFee} />
                </div>
              )}
              <div className="kv">
                <Text fw={620}>Total</Text>
                <Amount value={totalOf(item)} unit fw={650} />
              </div>
            </Box>
            <Text fw={620} mt={10} mb={6}>
              Outputs
            </Text>
            <TxOutputs outputs={item.outputs} batchOutput={item.batchOutput} />
          </div>
        ))}
      </Collapse>
    </div>
  );
}
