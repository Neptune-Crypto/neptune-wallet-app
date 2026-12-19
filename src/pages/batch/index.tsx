import { amountRefusal, LinkReading, readPaymentLink } from "@/commands/payment-link";
import { AddressValidation, validateAddress } from "@/commands/wallet";
import Amount from "@/components/amount";
import BottomBar from "@/components/bottom-bar";
import ContactAvatar from "@/components/contact-avatar";
import WithTitlePageHeader from "@/components/header/withTitlePageHeader.tsx";
import MonoText from "@/components/mono-text";
import TransferForm from "@/pages/batch/component/transfer-form.tsx";
import { useAllContacts } from "@/store/contact/hooks";
import {
  queryExecutionHistorys,
  requestSedExecutionTransaction,
  sendStopped,
  updateSendState,
} from "@/store/execution/execution-slice.ts";
import {
  usePendingExecution,
  useRequesetSendTransactionResponse,
  useSending,
  useSendState,
} from "@/store/execution/hooks.ts";
import { useAppDispatch } from "@/store/hooks.ts";
import { useSettingActionData } from "@/store/settings/hooks.ts";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks.ts";
import {
  useBalanceData,
  useBalanceWalletId,
  useCurrentAddress,
  useCurrentWalledId,
  useWallets,
} from "@/store/wallet/hooks.ts";
import { requiresLustrationRequest, stopSendRequest } from "@/utils/api/apis.ts";
import { Output, SendInputItem, SendTransactionParam } from "@/utils/api/types.ts";
import { openConfirm } from "@/utils/confirm";
import { contactDisplayName } from "@/utils/contact-name";
import {
  Anchor,
  Box,
  Button,
  Flex,
  List,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconAlertTriangle, IconArrowUpRight, IconInfoCircle, IconPlus } from "@tabler/icons-react";
import { Fragment, ReactNode, useEffect, useRef, useState } from "react";

import {
  queryCurrentWalletID,
  queryWalletBalance,
  queryWallets,
} from "@/store/wallet/wallet-slice.ts";
import { bigNumberMinus, bigNumberPlusToString } from "@/utils/common";
import { formatAmount } from "@/utils/format";
import { useHideAmounts } from "@/utils/hide-amounts";
import { amount_to_positive_fixed } from "@/utils/math-util";
import { notify } from "@/utils/notify";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AddContact from "./component/add-contact";
import ExecutionCard from "./component/execution-card";
import { LinkNote, LinkReviewLine, LinkStrip } from "./component/link-note";
import SendProgress from "./component/send-progress";
import classes from "./component/send.module.css";
import { setSendFilled } from "./send-filled";

const DEFAULT_FEE = "0.3";
const FEE_PRESETS = [
  { value: "0.1", label: "Low · 0.1000" },
  { value: DEFAULT_FEE, label: "Normal · 0.3000" },
  { value: "0.5", label: "High · 0.5000" },
];
const CUSTOM_FEE = "custom";

function omitRow<T>(record: Record<number, T>, row: number): Record<number, T> {
  const next = { ...record };
  delete next[row];
  return next;
}

export default function BatchTranferPage() {
  const { serverUrl } = useSettingActionData();
  const [amountsHidden] = useHideAmounts();
  const loading = usePendingExecution();
  const dispatch = useAppDispatch();
  const sendStatus = useSendState();
  const sending = useSending();
  const location = useLocation();
  const navigate = useNavigate();
  const [sendInputs, setSendInputs] = useState([
    {
      index: 0,
      toAddress: "",
      amount: "",
    },
  ] as SendInputItem[]);
  const [fee, setFee] = useState<string>(DEFAULT_FEE);
  const [customFee, setCustomFee] = useState(false);
  // What pasted payment links said, and why one was refused, by recipient.
  const [linkNotes, setLinkNotes] = useState<Record<number, LinkNote>>({});
  const [linkErrors, setLinkErrors] = useState<Record<number, string>>({});
  const [contactPrefill, setContactPrefill] = useState<{
    address: string;
    aliasName: string;
  } | null>(null);

  const latestBlock = useLatestBlock();
  const currentWalletID = useCurrentWalledId();
  const wallets = useWallets();
  // A send in flight keeps the account it started from, whatever is active now.
  const currentAccountName = wallets.find(
    (w) => w.id === (sending ? sending.walletId : currentWalletID)
  )?.name;
  const currentAddress = useCurrentAddress();
  const syncedBlock = useSyncedBlock();
  const requesTransactionResponse = useRequesetSendTransactionResponse();
  const [selectedInputs, setSelectedInputs] = useState([] as number[]);
  const [selectedAmount, setSelectedAmount] = useState("");
  // True while the cheap lustration pre-check RPC is in flight (before proving).
  const [preflighting, setPreflighting] = useState(false);
  const [stopped, setStopped] = useState(false);
  const balanceData = useBalanceData();
  const balanceWalletId = useBalanceWalletId();
  // For resolving recipient addresses to contact/account names in the confirm
  // modal — a name is far easier to verify than a bech32m fragment.
  const contacts = useAllContacts();
  useEffect(() => {
    dispatch(queryCurrentWalletID());
    dispatch(queryWalletBalance({ serverUrl }));
  }, [serverUrl]);
  useEffect(() => {
    const state = location.state as { recipient?: string; paymentRequest?: LinkReading } | null;
    const recipient = state?.recipient;
    if (state?.paymentRequest) {
      // From the payment link dialog, which said it replaces the recipients.
      setSendInputs([{ index: 0, toAddress: "", amount: "" }]);
      setLinkNotes({});
      setLinkErrors({});
      setStopped(false);
      applyReading(0, state.paymentRequest);
      // So that going back to this page does not fill it in again.
      navigate(location.pathname, { replace: true, state: null });
    } else if (recipient) {
      // From a contact's Send shortcut: fills an empty form, never replaces input.
      setSendInputs((prev) =>
        prev.length === 1 && prev[0].toAddress === ""
          ? [{ ...prev[0], toAddress: recipient }]
          : prev
      );
    } else if (Array.isArray(location.state)) {
      // The selected UTXOs (id + amount) travel through navigation, so this page
      // has their values directly — no cross-page store lookup and no id
      // string/number mismatch (UtxoItem.id is a string; the input field is i64).
      const utxos = location.state as { id: string; amount: string }[];
      setSelectedInputs(utxos.map((u) => Number(u.id)));
      const total = utxos.reduce((sum, u) => bigNumberPlusToString(sum, u.amount || "0"), "0");
      const totalFixed = amount_to_positive_fixed(total);
      setSelectedAmount(totalFixed);
      // Sweep prefill: arriving from UTXO selection, the common intent is to send
      // those coins — prefill the single empty recipient with (total - fee).
      // Prefill only; never overwrite typed values.
      const sweep = bigNumberMinus(totalFixed, fee || "0");
      if (sweep > 0) {
        const sweepAmount = sweep.toFixed(4).replace(/\.?0+$/, "");
        setSendInputs((prev) =>
          prev.length === 1 && prev[0].amount === "" && prev[0].toAddress === ""
            ? [{ ...prev[0], amount: sweepAmount }]
            : prev
        );
      }
    }
  }, [location]);

  // A pinned coin selection belongs to the account it was made in; its ids
  // mean nothing to another account, so drop it when the account changes.
  const selectionAccount = useRef(currentWalletID);
  useEffect(() => {
    if (selectionAccount.current === currentWalletID) return;
    selectionAccount.current = currentWalletID;
    if (selectedInputs.length === 0) return;
    setSelectedInputs([]);
    setSelectedAmount("");
    notify.info("Coin selection cleared because you switched accounts.", "Selection cleared");
  }, [currentWalletID]);

  useEffect(() => {
    dispatch(queryExecutionHistorys({ addressId: currentWalletID, serverUrl }));
  }, [dispatch, currentWalletID, serverUrl]);

  // Refetch the pending list when a block lands (same gate the History page
  // uses), so a confirmed transaction leaves "Pending transactions" on its
  // own. The balance refresh for this case is wired app-wide via SYNC_FINISH;
  // this list is Send-page-local state.
  useEffect(() => {
    if (latestBlock && syncedBlock && latestBlock <= syncedBlock) {
      dispatch(queryExecutionHistorys({ addressId: currentWalletID, serverUrl }));
    }
  }, [latestBlock, syncedBlock, currentWalletID, serverUrl]);

  // --- Composing-time validation (feedback before the confirm modal) ---
  const spendableBalance =
    (balanceData?.spendable_balance ?? "0").toString().replace(/\.$/, "") || "0";
  const pendingChange = (balanceData?.pending_change ?? "0").toString().replace(/\.$/, "") || "0";
  const hasPendingChange = Number(pendingChange) > 0;
  const feeInvalid = fee.toString().trim() === "" || Number.isNaN(Number(fee));
  const totalOut = sendInputs.reduce(
    (sum, item) => bigNumberPlusToString(sum, item.amount || "0"),
    "0"
  );
  const totalWithFee = bigNumberPlusToString(totalOut, feeInvalid ? "0" : fee || "0");
  // Only meaningful once the user has actually entered an amount somewhere —
  // otherwise a pristine form (fee alone vs an empty balance) would already warn.
  const hasAnyAmount = sendInputs.some((item) => item.amount !== "");
  // With UTXOs selected, the backend funds the transaction ONLY from them — so
  // the selection (not the whole wallet) is the spending ceiling. Fall back to
  // the wallet balance if the selected total isn't known yet (e.g. the UTXO list
  // hasn't loaded on this page), so the form is never wrongly disabled.
  const hasSelection = selectedInputs && selectedInputs.length > 0;
  const selectionKnown = hasSelection && Number(selectedAmount) > 0;
  const spendCeiling = selectionKnown ? selectedAmount : spendableBalance;
  const overBalance = hasAnyAmount && bigNumberMinus(spendCeiling, totalWithFee) < 0;
  // Rows repeating an address already used by an earlier row.
  const duplicateIndexes = new Set<number>();
  {
    const seen = new Map<string, number>();
    sendInputs.forEach((item, i) => {
      const addr = item.toAddress.trim();
      if (!addr) return;
      if (seen.has(addr)) duplicateIndexes.add(i);
      else seen.set(addr, i);
    });
  }
  const zeroAmountIndexes = new Set(
    sendInputs
      .map((item, i) => (item.amount !== "" && Number(item.amount) === 0 ? i : -1))
      .filter((i) => i >= 0)
  );
  // Inline recipient validation, one backend check per distinct address.
  // A failed invoke deliberately leaves the verdict unknown: unknown never
  // blocks the form, since the send path re-parses authoritatively.
  const [addressChecks, setAddressChecks] = useState<Record<string, AddressValidation>>({});
  const requestedChecks = useRef(new Set<string>());
  const [debouncedInputs] = useDebouncedValue(sendInputs, 350);
  useEffect(() => {
    let cancelled = false;
    debouncedInputs.forEach((item) => {
      const addr = item.toAddress.trim();
      if (!addr || requestedChecks.current.has(addr)) return;
      requestedChecks.current.add(addr);
      validateAddress(addr)
        .then((verdict) => {
          if (!cancelled) setAddressChecks((prev) => ({ ...prev, [addr]: verdict }));
        })
        .catch(() => {
          requestedChecks.current.delete(addr);
        });
    });
    return () => {
      cancelled = true;
    };
  }, [debouncedInputs]);
  const invalidAddressIndexes = new Set<number>();
  sendInputs.forEach((item, i) => {
    const verdict = addressChecks[item.toAddress.trim()];
    if (verdict && !verdict.valid) invalidAddressIndexes.add(i);
  });

  function refuseLink(row: number, reason: string) {
    setLinkNotes((prev) => omitRow(prev, row));
    setSendInputs((prev) =>
      prev.map((item) => (item.index === row ? { ...item, toAddress: "" } : item))
    );
    setLinkErrors((prev) => ({ ...prev, [row]: reason }));
  }

  // The link itself is never kept: only what it fills in.
  async function fillFromLink(row: number, link: string) {
    setLinkErrors((prev) => omitRow(prev, row));
    try {
      applyReading(row, await readPaymentLink(link));
    } catch (error) {
      console.error("Failed to read a payment link:", error);
      refuseLink(row, "Couldn't read this link. Please try again.");
    }
  }

  function applyReading(row: number, reading: LinkReading) {
    if (reading.kind === "refused") {
      refuseLink(row, reading.reason);
      return;
    }
    const { address, amount, label, message } = reading;
    const refusal = amountRefusal(amount);
    if (refusal) {
      refuseLink(row, refusal);
      return;
    }
    setSendInputs((prev) =>
      prev.map((item) =>
        item.index === row ? { ...item, toAddress: address, amount: amount ?? item.amount } : item
      )
    );
    setLinkNotes((prev) => ({ ...prev, [row]: { address, amount, label, message } }));
  }

  useEffect(() => {
    setSendFilled(sendInputs.some((item) => item.toAddress !== "" || item.amount !== ""));
  }, [sendInputs]);
  useEffect(() => () => setSendFilled(false), []);

  // Max an individual recipient can receive: spendable minus fee and the other rows.
  function maxAmountFor(index: number) {
    let others = "0";
    sendInputs.forEach((item, i) => {
      if (i !== index) others = bigNumberPlusToString(others, item.amount || "0");
    });
    const spent = bigNumberPlusToString(others, feeInvalid ? "0" : fee || "0");
    const max = bigNumberMinus(spendCeiling, spent);
    return max > 0 ? max.toString() : "0";
  }

  function checkButtonDisabled() {
    let disabledButton = false;
    if (loading) {
      return disabledButton;
    }
    if (syncedBlock != 0 && syncedBlock < latestBlock) {
      disabledButton = true;
    }
    let findInput = sendInputs.find((item) => !item.toAddress || !item.amount);
    if (findInput) {
      disabledButton = true;
    }
    if (
      feeInvalid ||
      overBalance ||
      duplicateIndexes.size > 0 ||
      zeroAmountIndexes.size > 0 ||
      invalidAddressIndexes.size > 0
    ) {
      disabledButton = true;
    }
    return disabledButton;
  }

  function queryNextIndex() {
    let maxIndex = 0;
    sendInputs.find((item) => {
      if (item.index > maxIndex) {
        maxIndex = item.index;
      }
    });
    return maxIndex + 1;
  }

  async function handleSendButtonClick() {
    let hasEmptyInput = false;
    let findInput = sendInputs.find((item) => !item.toAddress || !item.amount);
    if (findInput) {
      hasEmptyInput = true;
    }
    if (hasEmptyInput) {
      notify.error(
        undefined,
        "Fill in an address and an amount for every recipient.",
        "Couldn't review transaction"
      );
      return;
    }

    // Require explicit confirmation before broadcasting the irreversible transaction.
    const totalOut = sendInputs.reduce(
      (sum, item) => bigNumberPlusToString(sum, item.amount.toString() || "0"),
      "0"
    );
    const grandTotal = bigNumberPlusToString(totalOut, fee.toString() || "0");

    openConfirm({
      title: "Review transaction",
      children: (
        <Box>
          <Text fz={13} c="var(--ink-2)" mb={2}>
            From {currentAccountName}
          </Text>
          {sendInputs.map((item, index) => {
            const name = contactDisplayName(contacts, item.toAddress);
            return (
              <Box key={index} py={9}>
                <Flex direction="row" align="center" gap={12}>
                  <ContactAvatar name={name} />
                  <Box style={{ flex: 1, minWidth: 0 }}>
                    <Text fw={560} c={name ? undefined : "var(--ink-2)"}>
                      {name ?? "Not in your contacts"}
                    </Text>
                    <MonoText value={item.toAddress} copyLabel="Copy address" c="var(--ink-2)" />
                  </Box>
                  <Amount value={item.amount} shown fw={620} />
                </Flex>
                {/* Under the address and the amount both, for the room the link's text needs. */}
                {linkNotes[item.index] && (
                  <Box pl={44} mt={4}>
                    <LinkReviewLine note={linkNotes[item.index]} amount={item.amount.toString()} />
                  </Box>
                )}
              </Box>
            );
          })}
          <Box style={{ borderTop: "1px solid var(--line)" }} mt={6} pt={6}>
            <div className="kv">
              <Text c="var(--ink-2)">Network fee</Text>
              <Amount value={fee} shown />
            </div>
            <div className="kv">
              <Text fw={620}>Total</Text>
              <Text fz={18} fw={650}>
                <Amount value={grandTotal} unit shown />
              </Text>
            </div>
          </Box>
          <div className="note" data-tone="warning" style={{ marginTop: 8 }}>
            <IconAlertTriangle size={18} />
            <span>A sent transaction cannot be recalled. Check each address first.</span>
          </div>
        </Box>
      ),
      labels: { confirm: `Send ${formatAmount(grandTotal)} NPT`, cancel: "Back" },
      confirmProps: { leftSection: <IconArrowUpRight size={16} /> },
      onConfirm: () => sendTransaction(),
    });
  }

  function buildOutputs() {
    const outputs = [] as Output[];
    sendInputs.forEach((item) => {
      outputs.push({ address: item.toAddress, amount: item.amount.toString() });
    });
    return outputs;
  }

  // Entry point from the confirm modal. Runs the cheap pre-check, which also PINS
  // the exact inputs the send will spend (the backend returns the ids it selected),
  // then either prompts — if those inputs require lustration — or broadcasts. Pinning
  // means a new block can't change the selection between here and the broadcast: the
  // send reuses these exact coins, so the lustration decision stays authoritative.
  async function sendTransaction() {
    const preCheckParam = {
      outputs: buildOutputs(),
      fee: fee.toString(),
      input_rule: "maximum",
      inputs: selectedInputs,
      accept_lustrations: false,
    } as SendTransactionParam;

    // Default to the user's own selection; the pre-check refines this to the exact
    // set the backend chose (auto-selected inputs included) so the send can pin it.
    let pinnedInputs = selectedInputs;
    try {
      setPreflighting(true);
      const rep = await requiresLustrationRequest({ serverUrl, param: preCheckParam });
      const preCheck = rep.data as { requires_lustration: boolean; input_ids: number[] };
      if (preCheck && Array.isArray(preCheck.input_ids)) {
        pinnedInputs = preCheck.input_ids;
      }
      if (preCheck && preCheck.requires_lustration === true) {
        promptLustration(pinnedInputs);
        return;
      }
    } catch (error) {
      // If the pre-check fails, fall back to sending with the user's selection
      // (unpinned); the backend still enforces lustration and the safety net in
      // broadcast() re-prompts if needed.
      console.log(error);
    } finally {
      setPreflighting(false);
    }

    await broadcast(pinnedInputs, false);
  }

  // Proves and broadcasts the transaction. `inputs` is passed as the must-include
  // set: the pinned selection covers the amount, so the backend spends exactly those;
  // only the pre-check-failed fallback (a partial selection) lets it auto-fill more.
  // `acceptLustrations` is true only after the user confirmed the prompt.
  async function broadcast(inputs: number[], acceptLustrations: boolean) {
    setStopped(false);
    const param = {
      outputs: buildOutputs(),
      fee: fee.toString(),
      input_rule: "maximum",
      inputs,
      accept_lustrations: acceptLustrations,
    } as SendTransactionParam;

    const action = await dispatch(
      requestSedExecutionTransaction({
        serverUrl,
        param,
        syncedBlock,
        currentWalletID,
        currentAddress,
        sendInputs,
      })
    );

    // Safety net: pinning makes the lustration outcome deterministic, so this is
    // normally unreachable. It still guards the rare case where a pinned coin became
    // unavailable (e.g. spent from another instance) and the backend re-selected a
    // below-barrier coin to cover the amount.
    const result = (action as any)?.payload?.data;
    if (!acceptLustrations && result && !result.transaction && result.requiresLustration) {
      promptLustration(inputs);
    }
  }

  async function stopSend() {
    if (!sending) return;
    const stopping = sending;
    let outcome: string;
    try {
      outcome = (await stopSendRequest({ serverUrl })).data;
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't stop the send");
      return;
    }
    if (outcome === "stopped") {
      dispatch(sendStopped());
      // Refilled from the send's own record, as leaving the page clears the form.
      setSendInputs(stopping.recipients);
      setFee(stopping.fee);
      setCustomFee(!FEE_PRESETS.some((preset) => preset.value === stopping.fee));
      setStopped(true);
    } else if (outcome === "broadcasting") {
      notify.info("It was already on its way to the network.", "Too late to stop");
    }
  }

  function promptLustration(pinnedInputs: number[]) {
    openConfirm({
      title: "Reveal older coins to spend them?",
      children: (
        <Stack gap={12}>
          <Text>
            Some coins in this transaction are old enough that the network requires them to be made
            public before you can spend them. This is a standard rule for older coins.
          </Text>
          <List size="sm" spacing={8}>
            <List.Item>
              <b>Revealed:</b> these coins' amount, and the address that holds them (one of yours),
              become public on the blockchain.
            </List.Item>
            <List.Item>
              <b>Not affected:</b> your other coins are not revealed by this transaction.
            </List.Item>
            <List.Item>
              <b>Going forward:</b> newer coins are not affected. You would only see this again if
              you later spend other old coins.
            </List.Item>
          </List>
        </Stack>
      ),
      labels: { confirm: "Reveal and send", cancel: "Cancel" },
      onConfirm: () => broadcast(pinnedInputs, true),
    });
  }

  // The last response stays in the store, so reopening the page would handle
  // it again and wipe a coin selection carried in by navigation.
  const handledResponse = useRef(requesTransactionResponse);
  useEffect(() => {
    if (handledResponse.current === requesTransactionResponse) return;
    handledResponse.current = requesTransactionResponse;
    handleRequesTransactionResponse();
  }, [requesTransactionResponse]);
  function handleRequesTransactionResponse() {
    if (requesTransactionResponse && requesTransactionResponse.transaction) {
      clearDatas();
      // The broadcast moved coins into the pending bucket; refetch so the
      // available figure and the "awaiting confirmation" hint update without
      // requiring a page switch. The wallets list carries the accounts table's
      // cached per-account total (rewritten by the backend after the send), so
      // refetch it too — otherwise the table would disagree with the cards.
      dispatch(queryWalletBalance({ serverUrl }));
      dispatch(queryWallets());
    }
  }
  function clearDatas() {
    setSendInputs([
      {
        index: 0,
        toAddress: "",
        amount: "",
      },
    ] as SendInputItem[]);
    setFee(DEFAULT_FEE);
    setCustomFee(false);
    setSelectedInputs([]);
    setSelectedAmount("");
    setLinkNotes({});
    setLinkErrors({});
    dispatch(updateSendState(""));
  }

  const behind = syncedBlock != 0 ? latestBlock - syncedBlock : 0;
  // Only within a block of the tip: before that, the scan may still find coins.
  const emptyAccount =
    syncedBlock != 0 &&
    behind <= 1 &&
    balanceWalletId === currentWalletID &&
    Number(balanceData?.total_balance ?? 0) === 0;
  const leftAfter = bigNumberMinus(spendCeiling, totalWithFee);
  // Before any amount, a total would be the fee alone and read as a send.
  const noAmount = (
    <Text span c="var(--ink-3)">
      –
    </Text>
  );
  const feeChoice =
    !customFee && FEE_PRESETS.some((preset) => preset.value === fee) ? fee : CUSTOM_FEE;
  // The limit is a balance, so the sentence leaves it out while amounts are hidden.
  const limit = (value: string) => (amountsHidden ? "" : ` (${formatAmount(value)} NPT)`);
  // Why sending is off when no field explains it. Red only for a problem
  // with what was entered.
  const sendDisabledReason: { text: ReactNode; problem?: boolean } | undefined = emptyAccount
    ? {
        text: (
          <>
            This account holds no NPT yet. Share an address from{" "}
            <Anchor component={Link} to="/addresses" fz={13}>
              Receive
            </Anchor>{" "}
            to get some.
          </>
        ),
      }
    : behind > 0
      ? {
          text:
            behind === 1
              ? "You can send once the newest block is scanned."
              : "You can send once the wallet has caught up with the network.",
        }
      : overBalance
        ? {
            problem: true,
            text: selectionKnown
              ? `Amounts plus fee exceed the value of the selected coins${limit(spendCeiling)}.`
              : `Amounts plus fee exceed what can be spent right now${limit(spendableBalance)}.` +
                (hasPendingChange
                  ? ` ${amountsHidden ? "Some coins are" : `${formatAmount(pendingChange)} NPT is`} awaiting confirmation and can be spent once your pending transaction confirms.`
                  : ""),
          }
        : undefined;
  const reasonColour = sendDisabledReason?.problem ? "var(--color-negative)" : "var(--ink-2)";

  const reviewButton = (
    <Button
      size="md"
      disabled={checkButtonDisabled() || preflighting}
      loading={preflighting}
      onClick={handleSendButtonClick}
    >
      Review and send
    </Button>
  );

  const summaryCard = (
    <div className={`panel ${classes.summary}`} data-sending={sending ? true : undefined}>
      <Text fw={620} mb={8}>
        Summary
      </Text>
      <div className="kv">
        <Text c="var(--ink-2)">From</Text>
        <Text fw={560} truncate>
          {currentAccountName}
        </Text>
      </div>
      <div className="kv">
        <Text c="var(--ink-2)">Amount</Text>
        {sending || hasAnyAmount ? (
          <Amount value={sending ? sentAmount(sending.recipients) : totalOut} shown />
        ) : (
          noAmount
        )}
      </div>
      <div className="kv">
        <Text c="var(--ink-2)">Network fee</Text>
        <Amount value={sending ? sending.fee : feeInvalid ? "0" : fee} shown />
      </div>
      <Box style={{ borderTop: "1px solid var(--line)" }} mt={6} pt={6}>
        <div className="kv">
          <Text fw={620}>Total</Text>
          <Text fz={18} fw={650} c={!sending && overBalance ? "var(--color-negative)" : undefined}>
            {sending || hasAnyAmount ? (
              <Amount
                value={
                  sending
                    ? bigNumberPlusToString(sentAmount(sending.recipients), sending.fee || "0")
                    : totalWithFee
                }
                unit
                shown
              />
            ) : (
              noAmount
            )}
          </Text>
        </div>
        {!sending && hasAnyAmount && !overBalance && (
          <div className="kv" style={{ paddingTop: 0 }}>
            <Text fz={13} c="var(--ink-2)">
              {selectionKnown ? "Left of the selected coins" : "Left to spend afterwards"}
            </Text>
            <Text fz={13} c="var(--ink-2)">
              <Amount value={leftAfter} />
            </Text>
          </div>
        )}
      </Box>
      {!sending && (
        <>
          <Stack mt={12}>{reviewButton}</Stack>
          {sendDisabledReason && (
            <Text fz={13} c={reasonColour} mt={8}>
              {sendDisabledReason.text}
            </Text>
          )}
        </>
      )}
    </div>
  );

  return (
    <WithTitlePageHeader
      title="Send"
      buttons={
        // The same figure as Available on the Wallet page.
        <Box ta="right">
          <Text c="var(--ink-2)">
            Available{" "}
            <Text span fw={620} c="var(--ink)">
              <Amount value={spendableBalance} unit />
            </Text>
          </Text>
          {hasPendingChange && (
            <Text fz={13} c="var(--ink-2)">
              <Amount value={pendingChange} /> awaiting confirmation
            </Text>
          )}
        </Box>
      }
    >
      <AddContact
        opened={contactPrefill !== null}
        close={() => setContactPrefill(null)}
        prefill={contactPrefill ?? undefined}
      />
      <ScrollArea
        type="auto"
        scrollbarSize={8}
        style={{ flex: 1, minHeight: 0, marginLeft: -24, marginRight: -24 }}
        styles={{ viewport: { paddingLeft: 24, paddingRight: 24 } }}
      >
        <div className={classes.layout}>
          <Stack gap={16} className={classes.form}>
            {sending ? (
              <SendProgress status={sendStatus} sending={sending} onStop={stopSend} />
            ) : (
              <>
                {stopped && (
                  <div className="note">
                    <IconInfoCircle size={18} />
                    <span>Stopped. Nothing was sent.</span>
                  </div>
                )}
                {hasSelection && (
                  <div className="note" style={{ alignItems: "center" }}>
                    <span style={{ flex: 1 }}>
                      Spending only from{" "}
                      <Text span fw={620}>
                        {selectedInputs.length} selected{" "}
                        {selectedInputs.length === 1 ? "coin" : "coins"}
                      </Text>
                      {selectionKnown && (
                        <>
                          , worth <Amount value={selectedAmount} unit />
                        </>
                      )}
                      .
                    </span>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => {
                        setSelectedInputs([]);
                        setSelectedAmount("");
                      }}
                    >
                      Clear
                    </Button>
                  </div>
                )}

                <div className="panel" style={{ padding: "14px 18px 10px" }}>
                  <Text fw={620}>To</Text>
                  {sendInputs.map((item, index) => (
                    <Fragment key={item.index}>
                      <TransferForm
                        showRemove={sendInputs.length > 1}
                        addressError={
                          linkErrors[item.index] ??
                          (duplicateIndexes.has(index)
                            ? "This address is already a recipient."
                            : invalidAddressIndexes.has(index)
                              ? "Not a valid address for this network."
                              : undefined)
                        }
                        addressKeyType={addressChecks[item.toAddress.trim()]?.keyType}
                        amountError={
                          zeroAmountIndexes.has(index)
                            ? "Amount must be greater than 0."
                            : undefined
                        }
                        onMax={() => {
                          const max = maxAmountFor(index);
                          setSendInputs((prev) =>
                            prev.map((item, i) => (i === index ? { ...item, amount: max } : item))
                          );
                        }}
                        onChangeAmount={(amount) => {
                          setSendInputs((prev) =>
                            prev.map((item, i) =>
                              i === index ? { ...item, amount: amount } : item
                            )
                          );
                        }}
                        onChangeToAddress={(address) => {
                          setLinkErrors((prev) => omitRow(prev, item.index));
                          setLinkNotes((prev) =>
                            prev[item.index]?.address === address ? prev : omitRow(prev, item.index)
                          );
                          setSendInputs((prev) =>
                            prev.map((item, i) =>
                              i === index ? { ...item, toAddress: address } : item
                            )
                          );
                        }}
                        onLink={(link) => fillFromLink(item.index, link)}
                        onImageProblem={(problem) =>
                          setLinkErrors((prev) => ({ ...prev, [item.index]: problem }))
                        }
                        onRemoveWallet={(removeIndex) => {
                          const newItems = sendInputs.filter(
                            (input) => input.index !== removeIndex
                          );
                          setSendInputs(newItems);
                          setLinkNotes((prev) => omitRow(prev, removeIndex));
                          setLinkErrors((prev) => omitRow(prev, removeIndex));
                        }}
                        data={item}
                      />
                      {linkNotes[item.index] && (
                        <LinkStrip
                          note={linkNotes[item.index]}
                          amount={item.amount}
                          onAddContact={
                            contactDisplayName(contacts, item.toAddress)
                              ? undefined
                              : () =>
                                  setContactPrefill({
                                    address: item.toAddress,
                                    aliasName: linkNotes[item.index].label ?? "",
                                  })
                          }
                        />
                      )}
                    </Fragment>
                  ))}
                  <Button
                    size="xs"
                    variant="subtle"
                    ml={-10}
                    leftSection={<IconPlus size={15} />}
                    onClick={() => {
                      let newSendInput = {
                        index: queryNextIndex(),
                        toAddress: "",
                        amount: "",
                      };
                      setSendInputs([...sendInputs, newSendInput]);
                    }}
                  >
                    Add recipient
                  </Button>
                </div>

                <div className="panel" style={{ padding: "14px 18px" }}>
                  <Text fw={620}>Network fee</Text>
                  <SegmentedControl
                    mt={10}
                    aria-label="Network fee"
                    data={[...FEE_PRESETS, { value: CUSTOM_FEE, label: "Custom" }]}
                    value={feeChoice}
                    onChange={(value) => {
                      if (value === CUSTOM_FEE) {
                        setCustomFee(true);
                      } else {
                        setCustomFee(false);
                        setFee(value);
                      }
                    }}
                  />
                  {feeChoice === CUSTOM_FEE && (
                    <NumberInput
                      mt={10}
                      w={200}
                      aria-label="Custom network fee"
                      value={fee}
                      onChange={(value) => setFee(value.toString())}
                      allowNegative={false}
                      decimalScale={4}
                      placeholder="0.3, for example"
                      hideControls
                      error={feeInvalid ? "Enter a fee." : undefined}
                      rightSection={
                        <Text fz={13} c="var(--ink-3)">
                          NPT
                        </Text>
                      }
                      rightSectionWidth={48}
                    />
                  )}
                  <Text fz={13} c="var(--ink-2)" mt={10}>
                    A higher fee makes miners more likely to pick the transaction up sooner.
                  </Text>
                </div>
              </>
            )}
          </Stack>
          {summaryCard}
          <div className={classes.pending}>
            <ExecutionCard />
          </div>
        </div>
      </ScrollArea>
      {/* Shown in narrow windows only, where the summary is hidden. */}
      {!sending && (
        <BottomBar className={classes.bar}>
          <div style={{ minWidth: 0 }}>
            <Flex align="baseline" gap={10}>
              <Text fw={620}>Total</Text>
              <Text fz={18} fw={650} c={overBalance ? "var(--color-negative)" : undefined}>
                {hasAnyAmount ? <Amount value={totalWithFee} unit shown /> : noAmount}
              </Text>
            </Flex>
            {sendDisabledReason ? (
              <Text fz={13} c={reasonColour}>
                {sendDisabledReason.text}
              </Text>
            ) : hasAnyAmount ? (
              <Text fz={13} c="var(--ink-2)">
                Includes the <Amount value={feeInvalid ? "0" : fee} shown /> fee
                {" · "}
                <Amount value={leftAfter} />{" "}
                {selectionKnown ? "left of the selected coins" : "left afterwards"}
              </Text>
            ) : (
              <Text fz={13} c="var(--ink-2)">
                Network fee <Amount value={feeInvalid ? "0" : fee} shown />
              </Text>
            )}
          </div>
          <Box miw={200} style={{ flex: "none", display: "grid" }}>
            {reviewButton}
          </Box>
        </BottomBar>
      )}
    </WithTitlePageHeader>
  );
}

function sentAmount(recipients: SendInputItem[]) {
  return recipients.reduce((sum, item) => bigNumberPlusToString(sum, item.amount || "0"), "0");
}
