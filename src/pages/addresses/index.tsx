import {
  addressBalances,
  generateNewAddress,
  knownAddresses,
  setAddressLabel,
} from "@/commands/wallet";
import Amount from "@/components/amount";
import DialogFooter from "@/components/dialog-footer";
import EmptyTable from "@/components/empty-table";
import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import ListEnd from "@/components/list-end";
import MonoText from "@/components/mono-text";
import NameButton from "@/components/name-button";
import Tag from "@/components/tag";
import { useSyncedBlock } from "@/store/sync/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { PaymentFilter } from "@/utils/activity";
import { addressNumber } from "@/utils/address-name";
import {
  AddressRow,
  NO_BALANCES,
  mergeAddressRows,
  neverReceived,
  settleAddressFetch,
} from "@/utils/address-rows";
import { AddressBalances, AddressRecord, NeptuneKeyType } from "@/utils/api/types";
import { formatDay, formatExact } from "@/utils/format";
import { useHideAmounts } from "@/utils/hide-amounts";
import { notify } from "@/utils/notify";
import { reportError } from "@/utils/report-error";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Flex,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Table,
  Tabs,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  VisuallyHidden,
} from "@mantine/core";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import { IconAlertTriangle, IconPlus, IconQrcode, IconShieldCheck } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import AddressQr from "./component/address-qr";

const generation_tab = "generation";
const viewing_tab = "viewing";
const ec_hybrid_tab = "echybrid";

const unused = (
  <Text span fz={13} c="var(--ink-3)">
    Unused
  </Text>
);

export default function AddressesPage() {
  const [activeTab, setActiveTab] = useState<string | null>(generation_tab);
  // Refetch when the active account changes (e.g. via the sidebar switcher):
  // addresses are account-scoped, so a switch must not show the old account's list.
  const currentWalletID = useCurrentWalledId();
  // Read when a response arrives: results requested for another account are dropped.
  const walletIdRef = useRef(currentWalletID);
  walletIdRef.current = currentWalletID;
  // Advances as the account syncs; balances are refetched on each new block.
  const syncedBlock = useSyncedBlock();
  const [addresses, setAddresses] = useState<AddressRecord[]>([]);
  const [balances, setBalances] = useState<AddressBalances>(NO_BALANCES);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  // Tracks whether the first fetch has completed, so the loading spinner only
  // shows on the initial load, not on every tab switch.
  const hasLoadedOnce = useRef(false);

  // State for managing the QR modal
  const [qrModalOpened, { open: openQrModal, close: closeQrModal }] = useDisclosure(false);
  const [qrRecord, setQrRecord] = useState<AddressRecord | null>(null);

  // State for the label editor
  const [labelModalOpened, { open: openLabelModal, close: closeLabelModal }] = useDisclosure(false);
  const [labelKeyIndex, setLabelKeyIndex] = useState<number | null>(null);
  const [labelInput, setLabelInput] = useState("");
  const [isSavingLabel, setIsSavingLabel] = useState(false);

  const BUTTON_LABELS: Record<string, string> = {
    [generation_tab]: "New generation address",
    [ec_hybrid_tab]: "New EC hybrid address",
    [viewing_tab]: "New viewing address",
  };

  // When to use each type, and what sharing it exposes. Every payment carries a
  // fixed identifier of its address, so payments to one address can be linked.
  const ADDRESS_GUIDES: Record<string, { text: string; caution?: boolean }> = {
    [generation_tab]: {
      text: "Use for most payments: quantum-safe, but long. For the most privacy, give each payer their own address.",
    },
    [ec_hybrid_tab]: {
      caution: true,
      text: "Short and easy to share. Give each one to a single payer: with a future quantum computer, anyone who has it could see the payments it receives, though never spend them.",
    },
    [viewing_tab]: {
      caution: true,
      text: "For someone who should see what this address receives, such as an auditor. Anyone who has it can see every payment it receives, though never spend them.",
    },
  };
  const guide = ADDRESS_GUIDES[activeTab || generation_tab];

  const keyTypeFromTab = (tab: string | null): NeptuneKeyType => {
    if (tab === ec_hybrid_tab) return "EcHybrid";
    if (tab === viewing_tab) return "ViewingAddress";
    return "Generation";
  };

  // Like walletIdRef, for the tab: rows fetched for another key type are dropped,
  // so the table (and the label editor) never pairs them with the wrong one.
  const tabRef = useRef(activeTab);
  tabRef.current = activeTab;

  // Balances come from both the full fetch and the per-block refresh; a response
  // only applies if no later-started request has applied already.
  const balancesSeq = useRef(0);
  const appliedBalancesSeq = useRef(0);
  const applyBalances = useCallback((seq: number, totals: AddressBalances) => {
    if (seq < appliedBalancesSeq.current) return;
    appliedBalancesSeq.current = seq;
    setBalances(totals);
  }, []);

  const fetchAddresses = useCallback(async () => {
    if (!activeTab) return;
    setIsLoading(true);
    const walletId = currentWalletID;
    const tab = activeTab;
    const isCurrent = () => walletIdRef.current === walletId && tabRef.current === tab;
    const seq = ++balancesSeq.current;
    try {
      const keyType = keyTypeFromTab(tab);
      const [data, totals] = await Promise.allSettled([knownAddresses(keyType), addressBalances()]);
      if (!isCurrent()) return;
      const settled = settleAddressFetch(data, totals);
      if (settled.addresses) setAddresses(settled.addresses);
      applyBalances(seq, settled.balances);
      if (settled.addressesError) {
        reportError("Couldn't load addresses", settled.addressesError.error);
      }
      if (settled.balancesError) {
        // A fixed id replaces the previous toast, so repeated failures show one.
        notify.error(
          settled.balancesError.error,
          "Received amounts are not shown. Please try again.",
          "Couldn't load received amounts",
          { id: "address-balances-error" }
        );
      }
    } finally {
      // A dropped response must not end the newer request's loading state.
      if (isCurrent()) {
        setIsLoading(false);
        hasLoadedOnce.current = true;
      }
    }
  }, [activeTab, currentWalletID, applyBalances]);

  // Clear the previous account's rows as soon as the account switches, so stale
  // addresses never linger while the refetch below is in flight.
  useEffect(() => {
    setAddresses([]);
    setBalances(NO_BALANCES);
  }, [currentWalletID]);

  useEffect(() => {
    fetchAddresses();
  }, [fetchAddresses]);

  // On each newly synced block, refresh only the balances. During catch-up sync
  // blocks arrive faster than a scan finishes: at most one scan runs, and blocks
  // seen meanwhile trigger a single follow-up scan.
  const lastSyncedBlock = useRef(syncedBlock);
  const balancesInFlight = useRef(false);
  const balancesStale = useRef(false);
  const refreshBalances = useCallback(() => {
    if (balancesInFlight.current) {
      balancesStale.current = true;
      return;
    }
    balancesInFlight.current = true;
    balancesStale.current = false;
    const walletId = walletIdRef.current;
    const seq = ++balancesSeq.current;
    addressBalances()
      .then((totals) => {
        if (walletIdRef.current === walletId) applyBalances(seq, totals);
      })
      .catch((error) => reportError("Couldn't refresh received amounts", error))
      .finally(() => {
        balancesInFlight.current = false;
        if (balancesStale.current) refreshBalances();
      });
  }, [applyBalances]);
  useEffect(() => {
    if (lastSyncedBlock.current === syncedBlock) return;
    lastSyncedBlock.current = syncedBlock;
    refreshBalances();
  }, [syncedBlock, refreshBalances]);

  // Oldest first: address 0, the main one, leads and every row keeps its place.
  const rows: AddressRow[] = useMemo(
    () =>
      mergeAddressRows(addresses, balances, keyTypeFromTab(activeTab)).sort(
        (a, b) => a.key_index - b.key_index
      ),
    [addresses, balances, activeTab]
  );

  // A new address joins the end of the list, which may be out of sight, so
  // its row is scrolled into view and tinted for a moment.
  const [freshIndex, setFreshIndex] = useState<number | null>(null);
  const showFreshRow = useCallback((row: HTMLTableRowElement | null) => {
    row?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => setFreshIndex(null), [activeTab, currentWalletID]);

  const navigate = useNavigate();
  const [amountsHidden] = useHideAmounts();
  const seePayments = ({ label, address, key_index }: AddressRow) => {
    const keyType = keyTypeFromTab(activeTab);
    const filter: PaymentFilter = {
      name: label || addressNumber(keyType, key_index),
      address,
      own: { accountId: currentWalletID, keyType, keyIndex: key_index },
    };
    navigate("/history", { state: filter });
  };

  // The label dialog also names a new address, before it is made.
  const newAddress = () => {
    setLabelKeyIndex(null);
    setLabelInput("");
    openLabelModal();
  };
  const naming = labelKeyIndex === null;

  const editLabel = (item: AddressRow) => {
    setLabelKeyIndex(item.key_index);
    setLabelInput(item.label ?? "");
    openLabelModal();
  };

  const handleSaveLabel = async () => {
    if (!activeTab || labelKeyIndex === null) return;
    setIsSavingLabel(true);
    try {
      const label = labelInput.trim();
      await setAddressLabel(keyTypeFromTab(activeTab), labelKeyIndex, label === "" ? null : label);
      closeLabelModal();
      await fetchAddresses();
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't save label");
    } finally {
      setIsSavingLabel(false);
    }
  };

  const handleGenerate = async () => {
    if (!activeTab || isGenerating) return;
    setIsGenerating(true);
    try {
      const keyType = keyTypeFromTab(activeTab);
      const label = labelInput.trim();
      let made = await generateNewAddress(keyType);
      if (label !== "") {
        try {
          await setAddressLabel(keyType, made.key_index, label);
          made = { ...made, label };
        } catch (error) {
          notify.error(
            error,
            "The address was made without it. Add it from its row.",
            "Couldn't save label"
          );
        }
      }
      closeLabelModal();
      // Append the new address to the existing list without needing a full refetch
      setAddresses((prev) => [...prev, made]);
      setFreshIndex(made.key_index);
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't create address");
    } finally {
      setIsGenerating(false);
    }
  };
  // A closing dialog still takes Enter, which must not make a second address.
  const submitLabel = () => {
    if (labelModalOpened) (naming ? handleGenerate : handleSaveLabel)();
  };

  // Narrow windows, as in app.css, show the button without its label.
  const wide = useMediaQuery("(min-width: 1080px)", true, { getInitialValueInEffect: false });
  const qr_button = (item: AddressRecord) => {
    const open = () => {
      setQrRecord(item);
      openQrModal();
    };
    return (
      <Tooltip label="Show the QR code, with an optional amount" position="top" openDelay={300}>
        {wide ? (
          <Button variant="default" size="xs" leftSection={<IconQrcode size={15} />} onClick={open}>
            Request
          </Button>
        ) : (
          <ActionIcon variant="default" size={30} aria-label="Request" onClick={open}>
            <IconQrcode size={16} />
          </ActionIcon>
        )}
      </Tooltip>
    );
  };

  const label_modal = (
    <Modal
      opened={labelModalOpened}
      onClose={closeLabelModal}
      title={
        !activeTab
          ? "Label"
          : naming
            ? BUTTON_LABELS[activeTab]
            : `Label for ${addressNumber(keyTypeFromTab(activeTab), labelKeyIndex)}`
      }
    >
      <TextInput
        label="Label"
        description={
          naming
            ? "Optional, such as who it is for. Only stored in this wallet."
            : "Only stored in this wallet. Leave blank to remove it."
        }
        value={labelInput}
        maxLength={64}
        data-autofocus
        onChange={(e) => setLabelInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) submitLabel();
        }}
      />
      <DialogFooter>
        <Button variant="default" onClick={closeLabelModal}>
          Cancel
        </Button>
        <Button onClick={submitLabel} loading={naming ? isGenerating : isSavingLabel}>
          {naming ? "Create" : "Save"}
        </Button>
      </DialogFooter>
    </Modal>
  );

  return (
    <WithTitlePageHeader
      title="Receive"
      buttons={
        <Button leftSection={<IconPlus size={16} />} onClick={newAddress}>
          {activeTab ? BUTTON_LABELS[activeTab] : "New address"}
        </Button>
      }
    >
      <AddressQr
        opened={qrModalOpened}
        onClose={closeQrModal}
        keyType={keyTypeFromTab(activeTab)}
        record={qrRecord}
      />
      {label_modal}

      <Tabs
        value={activeTab}
        onChange={(value) => {
          // Ignore repeat clicks on the already-active tab (e.g. a double-click) and
          // deactivation: otherwise we'd clear the list and enter loading without a
          // refetch (fetchAddresses is keyed on activeTab), leaving the table blank.
          if (!value || value === activeTab) return;
          // Clear rows and enter loading synchronously with the tab change, so the
          // previous tab's addresses never render for a frame under the new tab.
          setActiveTab(value);
          setAddresses([]);
          setIsLoading(true);
        }}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="generation" rightSection={<Tag tone="accent">Recommended</Tag>}>
            Generation
          </Tabs.Tab>
          <Tabs.Tab value="echybrid">EC hybrid</Tabs.Tab>
          <Tabs.Tab value="viewing">Viewing</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value={activeTab || generation_tab} className="page-tab-panel">
          <div
            className="note"
            data-tone={guide.caution ? "warning" : undefined}
            style={{ maxWidth: 720, marginBottom: 16 }}
          >
            {guide.caution ? <IconAlertTriangle size={18} /> : <IconShieldCheck size={18} />}
            <span>{guide.text}</span>
          </div>

          {isLoading && addresses.length === 0 && !hasLoadedOnce.current ? (
            <Center p="xl">
              <Loader />
            </Center>
          ) : isLoading && addresses.length === 0 ? (
            // Switching tabs: hold a stable empty area (no spinner, no message)
            // until the new tab's addresses arrive.
            <Box style={{ flex: 1, minHeight: 0 }} />
          ) : addresses.length === 0 ? (
            <div className="panel">
              <EmptyTable message="No addresses yet" />
            </div>
          ) : (
            <ScrollArea.Autosize
              className="panel panel-clip"
              mah="100%"
              type="auto"
              scrollbarSize={8}
            >
              <Table
                stickyHeader
                layout="fixed"
                w="100%"
                // Fits the smallest window without scrolling sideways.
                miw={560}
                styles={{ th: { whiteSpace: "nowrap" } }}
              >
                <Table.Thead>
                  <Table.Tr>
                    {/* Narrower in small windows, leaving the labels room. */}
                    <Table.Th w={{ base: 36, md: 52 }}>#</Table.Th>
                    <Table.Th>Address</Table.Th>
                    <Table.Th w={{ base: 124, md: 140 }} ta="right">
                      Received (NPT)
                    </Table.Th>
                    <Table.Th w={138} ta="right">
                      Last received
                    </Table.Th>
                    <Table.Th w={wide ? 140 : 56} />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((item) => (
                    <Table.Tr
                      key={item.key_index}
                      ref={item.key_index === freshIndex ? showFreshRow : undefined}
                      className={item.key_index === freshIndex ? "row-fresh" : undefined}
                      onAnimationEnd={(event) => {
                        if (event.target === event.currentTarget) setFreshIndex(null);
                      }}
                    >
                      <Table.Td>{item.key_index}</Table.Td>
                      <Table.Td>
                        <Flex align="center" gap={8}>
                          <NameButton
                            name={item.label}
                            empty="Add label"
                            editLabel="edit label"
                            onEdit={() => editLabel(item)}
                          />
                          {item.key_index === 0 && rows.length > 1 && (
                            <span className="wide-only" style={{ flex: "none", marginBlock: -1 }}>
                              <Tag>Main</Tag>
                            </span>
                          )}
                        </Flex>
                        <MonoText value={item.address} c="var(--ink-2)" />
                      </Table.Td>
                      <Table.Td ta="right">
                        {neverReceived(item) ? (
                          unused
                        ) : (
                          // A hidden amount has a tooltip of its own.
                          <Tooltip label="See payments" disabled={amountsHidden}>
                            <UnstyledButton
                              className="amount-link"
                              onClick={() => seePayments(item)}
                            >
                              <Amount value={item.received} fw={620} />
                              <VisuallyHidden>, see payments</VisuallyHidden>
                            </UnstyledButton>
                          </Tooltip>
                        )}
                      </Table.Td>
                      <Table.Td ta="right">
                        {item.last_received_height !== null && (
                          <>
                            {item.last_received_timestamp !== null && (
                              <Tooltip label={formatExact(item.last_received_timestamp)}>
                                <Text style={{ whiteSpace: "nowrap" }}>
                                  {formatDay(item.last_received_timestamp)}
                                </Text>
                              </Tooltip>
                            )}
                            <Text fz={13} c="var(--ink-2)">
                              Block {item.last_received_height.toLocaleString("en-US")}
                            </Text>
                          </>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Group justify="flex-end" wrap="nowrap">
                          {qr_button(item)}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              <ListEnd />
            </ScrollArea.Autosize>
          )}
        </Tabs.Panel>
      </Tabs>
    </WithTitlePageHeader>
  );
}
