import {
  addWatchOnlyAddress,
  knownWatchOnlyAddresses,
  removeWatchOnlyAddress,
} from "@/commands/wallet";
import Amount from "@/components/amount";
import DialogFooter from "@/components/dialog-footer";
import EmptyTable from "@/components/empty-table";
import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import MonoText from "@/components/mono-text";
import { useSyncedBlock } from "@/store/sync/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { WatchOnlyAddressRecord, WatchOnlyKeyType } from "@/utils/api/types";
import { formatExact } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { notify } from "@/utils/notify";
import { addressTypeLabel } from "@/utils/use-address-types";
import { useAddressValidation } from "@/utils/use-address-validation";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Collapse,
  Flex,
  Loader,
  Menu,
  Modal,
  ScrollArea,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { modals } from "@mantine/modals";
import {
  IconChevronRight,
  IconCircleCheck,
  IconDots,
  IconEye,
  IconInfoCircle,
  IconLock,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";

// A viewing address is imported as its plain nview… address, which the address
// parser can check; EC hybrid as its nechvk… viewing key, which only the
// import itself can check.
const EC_HYBRID_KEY_PREFIX = "nechvk";

export default function WatchOnlyPage() {
  const amountText = useAmountText();
  // Watch-only entries are account-scoped, so refetch whenever the active
  // account changes (mirrors the Receive page).
  const currentWalletID = useCurrentWalledId();
  // Advances as the account syncs; used to refresh balances live while the page
  // is open (otherwise they'd only update on remount / account switch).
  const syncedBlock = useSyncedBlock();

  const [addresses, setAddresses] = useState<WatchOnlyAddressRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const hasLoadedOnce = useRef(false);

  const [modalOpened, { open: openModal, close: closeModal }] = useDisclosure(false);
  const [addressInput, setAddressInput] = useState("");
  const [preimageInput, setPreimageInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [showPreimage, setShowPreimage] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const trimmedKey = addressInput.trim();
  const isEcHybridKey = trimmedKey.startsWith(EC_HYBRID_KEY_PREFIX);
  const parsed = useAddressValidation(isEcHybridKey ? "" : trimmedKey);
  const keyType: WatchOnlyKeyType | null = isEcHybridKey
    ? "EcHybrid"
    : parsed.keyType === "Viewing"
      ? "ViewingAddress"
      : null;
  const keyError = isEcHybridKey
    ? undefined
    : parsed.invalid
      ? "Not a viewing address or viewing key for this network."
      : parsed.keyType && parsed.keyType !== "Viewing"
        ? parsed.keyType === "EC hybrid"
          ? "This is an EC hybrid address. Paste its viewing key instead, which starts with nechvk."
          : `This is a ${parsed.keyType} address, which cannot be watched. Paste a viewing address or an EC hybrid viewing key.`
        : undefined;

  const fetchAddresses = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await knownWatchOnlyAddresses();
      setAddresses(data);
    } catch (error) {
      console.error("Failed to fetch watch-only addresses:", error);
    } finally {
      setIsLoading(false);
      hasLoadedOnce.current = true;
    }
  }, [currentWalletID]);

  // Clear the previous account's rows immediately on switch so stale entries
  // never linger while the refetch is in flight.
  useEffect(() => {
    setAddresses([]);
  }, [currentWalletID]);

  // Refetch on mount, on account switch (fetchAddresses identity), and whenever
  // a new block is synced so balances update without leaving the page.
  useEffect(() => {
    fetchAddresses();
  }, [fetchAddresses, syncedBlock]);

  const handleClose = () => {
    setAddressInput("");
    setPreimageInput("");
    setNameInput("");
    setShowPreimage(false);
    closeModal();
  };

  const handleAdd = async () => {
    const trimmedName = nameInput.trim();
    if (!keyType || !trimmedName) return;
    setIsSaving(true);
    try {
      const record = await addWatchOnlyAddress(keyType, trimmedKey, trimmedName, preimageInput);
      setAddresses((prev) => [...prev, record]);
      notify.success("Watch-only address added");
      handleClose();
    } catch (error) {
      // Backend rejects invalid / wrong-network keys and duplicates.
      notify.error(error, "Please check the viewing key.", "Couldn't add address");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async (id: number) => {
    try {
      await removeWatchOnlyAddress(id);
      setAddresses((prev) => prev.filter((a) => a.id !== id));
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't remove address");
    }
  };

  function confirmRemove(item: WatchOnlyAddressRecord) {
    modals.openConfirmModal({
      title: "Stop watching this address?",
      children: (
        <Text>
          "{item.name}" is removed from this list. The address and its funds are not affected. If
          you add it again later, earlier payments only show after a rescan.
        </Text>
      ),
      labels: { confirm: "Remove", cancel: "Cancel" },
      confirmProps: { color: "red" },
      onConfirm: () => handleRemove(item.id),
    });
  }

  const addModal = (
    <Modal opened={modalOpened} onClose={handleClose} title="Add a watch-only address" size={500}>
      <Flex direction="column" gap={14}>
        <Text c="var(--ink-2)">
          You will see what the address receives. You can never spend it from here.
        </Text>
        <TextInput
          label="Name"
          data-autofocus
          value={nameInput}
          onChange={(event) => setNameInput(event.currentTarget.value)}
          placeholder="A name to recognise this address"
        />
        <Box>
          <Textarea
            label="Viewing key or address"
            autosize
            minRows={2}
            maxRows={5}
            value={addressInput}
            onChange={(event) => setAddressInput(event.currentTarget.value)}
            placeholder="Paste an nview… viewing address or an nechvk… viewing key"
            error={keyError}
            styles={{
              input: { fontFamily: "var(--mantine-font-family-monospace)", fontSize: 14 },
            }}
          />
          {keyType && (
            <Flex align="center" gap={6} mt={6} c="var(--color-positive)">
              <IconCircleCheck size={15} />
              <Text fz={13} c="var(--ink-2)">
                {keyType === "EcHybrid"
                  ? "EC hybrid viewing key. It is checked when you add it."
                  : "Viewing address recognised"}
              </Text>
            </Flex>
          )}
        </Box>
        <Box>
          <UnstyledButton
            onClick={() => setShowPreimage((shown) => !shown)}
            aria-expanded={showPreimage}
            c="var(--accent)"
            fw={560}
            fz={13}
            style={{ display: "flex", alignItems: "center", gap: 6 }}
          >
            <IconChevronRight
              size={15}
              style={{
                transform: showPreimage ? "rotate(90deg)" : "none",
                transition: "transform 0.15s ease",
              }}
            />
            Also track spending (optional)
          </UnstyledButton>
          <Collapse in={showPreimage}>
            <TextInput
              mt={10}
              label="Receiver preimage"
              value={preimageInput}
              onChange={(event) => setPreimageInput(event.currentTarget.value)}
              placeholder="Hex digest"
              description="With the viewing key alone you see the total received. With the receiver preimage the wallet also sees spends, and can show a balance."
              inputWrapperOrder={["label", "input", "description", "error"]}
            />
          </Collapse>
        </Box>
        <div className="note">
          <IconInfoCircle size={18} />
          <span>
            Tracking starts now. To include earlier payments, rescan from Settings afterwards.
          </span>
        </div>
      </Flex>
      <DialogFooter>
        <Button variant="default" onClick={handleClose}>
          Cancel
        </Button>
        <Button loading={isSaving} disabled={!keyType || !nameInput.trim()} onClick={handleAdd}>
          Add address
        </Button>
      </DialogFooter>
    </Modal>
  );

  return (
    <WithTitlePageHeader
      title="Watch-only"
      subtitle="Follow payments to addresses you cannot spend from."
      buttons={
        <Button leftSection={<IconPlus size={16} />} onClick={openModal}>
          Add address
        </Button>
      }
    >
      {addModal}

      {isLoading && addresses.length === 0 && !hasLoadedOnce.current ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : isLoading && addresses.length === 0 ? (
        // Switching accounts: hold a stable empty area (no message) until the
        // new account's list arrives, so the empty state never flashes over an
        // account that actually has entries.
        <Box style={{ flex: 1, minHeight: 0 }} />
      ) : addresses.length === 0 ? (
        <div className="panel">
          <EmptyTable message="No watch-only addresses yet" />
        </div>
      ) : (
        <ScrollArea.Autosize className="panel panel-clip" mah="100%" type="auto" scrollbarSize={8}>
          <Table stickyHeader>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Address</Table.Th>
                <Table.Th ta="right">Received (NPT)</Table.Th>
                <Table.Th ta="right">Balance (NPT)</Table.Th>
                <Table.Th w={60} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {addresses.map((item) => {
                // Some coins are still time-locked iff the backend returned an
                // upcoming unlock date (locked coins always carry a future one).
                // Independent of tracks_balance: a coin that is still locked
                // cannot have been spent, so the lock shows.
                const hasLocked = item.next_release_date != null;
                const lockedUntil = hasLocked
                  ? `${amountText(item.locked)} NPT locked until ${formatExact(item.next_release_date!)}`
                  : "";
                const balanceTooltip = item.tracks_balance
                  ? hasLocked
                    ? `Available ${amountText(item.available)} NPT. ${lockedUntil}`
                    : "Spends are tracked with the receiver preimage"
                  : hasLocked
                    ? `${lockedUntil}. Add the receiver preimage to track spends and see a balance`
                    : "Add the receiver preimage to track spends and see a balance";
                return (
                  <Table.Tr key={item.id}>
                    <Table.Td>
                      <Flex direction="row" align="center" gap={12}>
                        <div className="icon-disc wide-only">
                          <IconEye size={17} />
                        </div>
                        <Box style={{ minWidth: 0 }}>
                          <Text fw={560}>{item.name || "Unnamed"}</Text>
                          <Text fz={13} c="var(--ink-2)" style={{ whiteSpace: "nowrap" }}>
                            {addressTypeLabel(item.key_type)}
                          </Text>
                        </Box>
                      </Flex>
                    </Table.Td>
                    <Table.Td>
                      <MonoText value={item.address} copyLabel="Copy address" c="var(--ink-2)" />
                    </Table.Td>
                    <Table.Td ta="right">
                      <Amount value={item.total_received} fw={620} />
                    </Table.Td>
                    <Table.Td ta="right">
                      <Tooltip label={balanceTooltip} withArrow position="top" multiline maw={320}>
                        <Box>
                          {item.tracks_balance ? (
                            <Amount value={item.balance} fw={620} />
                          ) : (
                            <Text fz={13} c="var(--ink-3)">
                              Not tracked
                            </Text>
                          )}
                          {hasLocked && (
                            <Flex align="center" justify="flex-end" gap={4} c="var(--ink-2)">
                              <IconLock size={12} className="wide-only" />
                              <Text fz={13} c="var(--ink-2)" style={{ whiteSpace: "nowrap" }}>
                                {amountText(item.locked)} locked
                              </Text>
                            </Flex>
                          )}
                        </Box>
                      </Tooltip>
                    </Table.Td>
                    <Table.Td>
                      <Flex justify="flex-end">
                        <Menu position="bottom-end" width={170}>
                          <Menu.Target>
                            <ActionIcon aria-label={`More actions for ${item.name}`}>
                              <IconDots size={18} />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Item
                              color="red"
                              leftSection={<IconTrash size={16} />}
                              onClick={() => confirmRemove(item)}
                            >
                              Remove
                            </Menu.Item>
                          </Menu.Dropdown>
                        </Menu>
                      </Flex>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea.Autosize>
      )}
    </WithTitlePageHeader>
  );
}
