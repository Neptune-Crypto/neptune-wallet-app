import {
  addressBalances,
  generateNewAddress,
  knownAddresses,
  setAddressLabel,
} from "@/commands/wallet";
import Amount from "@/components/amount";
import CopyedIcon from "@/components/copyed-icon";
import DialogFooter from "@/components/dialog-footer";
import EmptyTable from "@/components/empty-table";
import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { useSyncedBlock } from "@/store/sync/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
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
import { notify } from "@/utils/notify";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  CopyButton,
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
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  IconAlertTriangle,
  IconCheck,
  IconCopy,
  IconPencil,
  IconPlus,
  IconQrcode,
  IconShieldCheck,
} from "@tabler/icons-react";
import { QRCodeSVG } from "qrcode.react";
import { SyntheticEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

const generation_tab = "generation";
const viewing_tab = "viewing";
const ec_hybrid_tab = "echybrid";
const uri_scheme_prefix = "NPT";

const unused = (
  <Text span fz={13} c="var(--ink-3)">
    Unused
  </Text>
);

// A label edits on click, its pencil saying so; "Add label" when there is none.
// The tooltip shows a label in full when its column cuts it short.
function LabelButton({ label, onEdit }: { label?: string | null; onEdit: () => void }) {
  const [cut, setCut] = useState(false);
  const measure = (event: SyntheticEvent<HTMLElement>) => {
    const text = event.currentTarget.firstElementChild;
    setCut(!!text && text.scrollWidth > text.clientWidth);
  };
  return (
    <Tooltip
      label={label}
      disabled={!label || !cut}
      position="top-start"
      events={{ hover: true, focus: true, touch: false }}
    >
      <UnstyledButton
        className="label-edit"
        aria-label={label ? `${label}, edit label` : undefined}
        onClick={onEdit}
        onMouseEnter={measure}
        onFocus={measure}
      >
        <Text
          fw={560}
          fz={label ? undefined : 13}
          c={label ? undefined : "var(--accent)"}
          truncate="end"
        >
          {label || "Add label"}
        </Text>
        {label && <IconPencil size={14} aria-hidden />}
      </UnstyledButton>
    </Tooltip>
  );
}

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
  const [selectedAddress, setSelectedAddress] = useState("");
  const [qrTitle, setQrTitle] = useState("");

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

  // Fine print for the QR modal: each key type's sharing consequence, worded
  // for the person about to hand the address out. The tab description says
  // the same, but the modal is the moment of sharing.
  const QR_FOOTNOTES: Record<string, string> = {
    [generation_tab]:
      "Generation addresses make a very dense code. Scan from close up with a steady camera; if it will not read, copy the address, or consider sharing an EC hybrid address instead.",
    [ec_hybrid_tab]:
      "Best given to a single person. If shared more widely, a future quantum attacker could reveal, but never spend, the funds sent to it.",
    [viewing_tab]:
      "Anyone holding this address can watch every payment it ever receives, though they can never spend the funds. Share it only with someone you trust to see that activity.",
  };

  const getQrPayload = (address: string) => `${uri_scheme_prefix}:${address.toUpperCase()}`;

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
        console.error("Failed to fetch addresses from backend:", settled.addressesError.error);
      }
      if (settled.balancesError) {
        console.error("Failed to fetch address balances:", settled.balancesError.error);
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
      .catch((error) => console.error("Failed to fetch address balances:", error))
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

  // Handler for the generate button
  const handleGenerate = async () => {
    if (!activeTab) return;
    setIsGenerating(true);
    try {
      const keyType = keyTypeFromTab(activeTab);
      const newAddress = await generateNewAddress(keyType);

      // Append the new address to the existing list without needing a full refetch
      setAddresses((prev) => [...prev, newAddress]);
      setFreshIndex(newAddress.key_index);
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't create address");
    } finally {
      setIsGenerating(false);
    }
  };

  const qrPayload = selectedAddress ? getQrPayload(selectedAddress) : "";
  // Past the alphanumeric capacity of the largest QR version at this error
  // level, the encoder throws instead of rendering.
  const qrTooLong = qrPayload.length > 4296;
  // Every code renders at the same size, the largest the fixed app window
  // height allows, so the modal has identical dimensions for every key type.
  // Generation addresses need all of it for their dense module grid; the
  // short types simply get large, easily scanned modules.
  const qrDense = qrPayload.length > 1000;
  const qrSize = 540;
  const qrFootnote = activeTab ? QR_FOOTNOTES[activeTab] : "";

  const qr_button = (item: AddressRecord) => {
    return (
      <Tooltip label="Show QR code" position="top">
        <ActionIcon
          size={22}
          aria-label="Show QR code"
          onClick={() => {
            setSelectedAddress(item.address);
            const number = addressNumber(keyTypeFromTab(activeTab), item.key_index);
            setQrTitle(
              item.label ? `${item.label}, ${number}` : number[0].toUpperCase() + number.slice(1)
            );
            openQrModal();
          }}
        >
          <IconQrcode size={16} />
        </ActionIcon>
      </Tooltip>
    );
  };

  // Shared by the side-panel layout and the too-long fallback.
  const copy_button = (
    <CopyButton value={selectedAddress} timeout={2000}>
      {({ copied, copy }) => (
        <Button
          leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
          onClick={copy}
        >
          {copied ? "Copied" : "Copy address"}
        </Button>
      )}
    </CopyButton>
  );

  const qr_modal = (
    <Modal
      opened={qrModalOpened}
      onClose={closeQrModal}
      title={qrTitle}
      size="auto"
      // Mantine's default vertical clearance caps the modal height just below
      // what the code needs in the fixed app window, forcing a scrollbar.
      yOffset={8}
    >
      <Box
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          padding: "0 10px",
        }}
      >
        {selectedAddress && qrTooLong && (
          <>
            <Text c="var(--ink-2)" maw={360} ta="center">
              This address is too long to fit in a QR code. Copy it instead, or share an EC hybrid
              address.
            </Text>
            <Box mt="md">{copy_button}</Box>
          </>
        )}
        {selectedAddress && !qrTooLong && (
          // One layout for every key type; only the column's content varies.
          <Group align="center" gap="lg" wrap="nowrap">
            {/* Lowest error-correction level: generation payloads barely fit
                as is, and redundancy would push them over capacity. The
                margin is the spec's quiet zone; the modal background can be
                dark, so the SVG must carry its own. */}
            <QRCodeSVG
              value={qrPayload}
              level="L"
              size={qrSize}
              marginSize={4}
              bgColor="#ffffff"
              fgColor="#000000"
            />
            <Flex direction="column" gap="md" maw={240}>
              <Box>
                <Text fw={620}>Address</Text>
                <Box mt={4}>
                  {/* Full text for the short types; a head/tail abbreviation
                      for generation, whose full text would dwarf the column.
                      Both keep first/last characters checkable against the
                      code being shared. Shorter than the table's abbreviation
                      so the no-wrap line stays inside the column. */}
                  <MonoText
                    value={selectedAddress}
                    chars={12}
                    copy={false}
                    full={!qrDense}
                    c="var(--ink-2)"
                  />
                </Box>
              </Box>
              {copy_button}
              {qrFootnote && (
                <Text fz={13} c="var(--ink-2)">
                  {qrFootnote}
                </Text>
              )}
            </Flex>
          </Group>
        )}
      </Box>
    </Modal>
  );

  const label_modal = (
    <Modal
      opened={labelModalOpened}
      onClose={closeLabelModal}
      title={
        activeTab && labelKeyIndex !== null
          ? `Label for ${addressNumber(keyTypeFromTab(activeTab), labelKeyIndex)}`
          : "Label"
      }
    >
      <TextInput
        label="Label"
        description="Only stored in this wallet. Leave blank to remove it."
        value={labelInput}
        maxLength={64}
        data-autofocus
        onChange={(e) => setLabelInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSaveLabel();
        }}
      />
      <DialogFooter>
        <Button variant="default" onClick={closeLabelModal}>
          Cancel
        </Button>
        <Button onClick={handleSaveLabel} loading={isSavingLabel}>
          Save
        </Button>
      </DialogFooter>
    </Modal>
  );

  return (
    <WithTitlePageHeader
      title="Receive"
      buttons={
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={handleGenerate}
          loading={isGenerating}
        >
          {activeTab ? BUTTON_LABELS[activeTab] : "New address"}
        </Button>
      }
    >
      {qr_modal}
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
                    {/* Narrower where the table's padding is (app.css), leaving the labels room. */}
                    <Table.Th w={{ base: 36, md: 52 }}>#</Table.Th>
                    <Table.Th>Address</Table.Th>
                    <Table.Th w={{ base: 124, md: 140 }} ta="right">
                      Received (NPT)
                    </Table.Th>
                    <Table.Th w={138} ta="right">
                      Last received
                    </Table.Th>
                    <Table.Th w={84} />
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
                          <LabelButton label={item.label} onEdit={() => editLabel(item)} />
                          {item.key_index === 0 && rows.length > 1 && (
                            <span className="wide-only" style={{ flex: "none", marginBlock: -1 }}>
                              <Tag>Main</Tag>
                            </span>
                          )}
                        </Flex>
                        {/* Abbreviated on every tab; the QR and copy actions
                            carry the full address, hence copy={false}. */}
                        <MonoText value={item.address} copy={false} c="var(--ink-2)" />
                      </Table.Td>
                      <Table.Td ta="right">
                        {neverReceived(item) ? unused : <Amount value={item.received} fw={620} />}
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
                        <Group gap={4} justify="flex-end" wrap="nowrap">
                          {qr_button(item)}
                          <CopyedIcon size={16} value={item.address} tooltipLable="Copy address" />
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>
          )}
        </Tabs.Panel>
      </Tabs>
    </WithTitlePageHeader>
  );
}
