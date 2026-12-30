import {
  addWatchOnlyAddress,
  knownWatchOnlyAddresses,
  removeWatchOnlyAddress,
  renameWatchOnlyAddress,
} from "@/commands/wallet";
import Amount from "@/components/amount";
import DialogFooter from "@/components/dialog-footer";
import Disclosure from "@/components/disclosure";
import EmptyTable from "@/components/empty-table";
import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import ListEnd from "@/components/list-end";
import ListSearch from "@/components/list-search";
import MonoText from "@/components/mono-text";
import NameButton from "@/components/name-button";
import RenameDialog from "@/components/rename-dialog";
import Tag from "@/components/tag";
import { useSyncedBlock } from "@/store/sync/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { WatchOnlyAddressRecord, WatchOnlyKeyType } from "@/utils/api/types";
import { openConfirm } from "@/utils/confirm";
import { fieldCheck } from "@/utils/field-check";
import { formatExact } from "@/utils/format";
import { useAmountText } from "@/utils/hide-amounts";
import { searchList } from "@/utils/list-search";
import { notify } from "@/utils/notify";
import { reportError } from "@/utils/report-error";
import { steadyDialog } from "@/utils/steady-dialog";
import { addressTypeName, addressTypeTag } from "@/utils/use-address-types";
import { useAddressValidation } from "@/utils/use-address-validation";
import {
  ActionIcon,
  Box,
  Button,
  Center,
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
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  IconDots,
  IconEye,
  IconInfoCircle,
  IconLock,
  IconPencil,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";

// A viewing address is imported as its plain nview… address, which the address
// parser can check; EC hybrid and generation as their viewing keys, which only
// the import itself can check.
const VIEWING_KEY_PREFIXES: [string, WatchOnlyKeyType][] = [
  ["nechvk", "EcHybrid"],
  ["nolgavk", "Generation"],
];

const KEY_TAGS: Record<WatchOnlyKeyType, string> = {
  ViewingAddress: "Viewing address",
  EcHybrid: "EC hybrid viewing key",
  Generation: "Generation viewing key",
};

export default function WatchOnlyPage() {
  const amountText = useAmountText();
  // Watch-only entries are account-scoped, so refetch whenever the active
  // account changes (mirrors the Receive page).
  const currentWalletID = useCurrentWalledId();
  // Advances as the account syncs; used to refresh balances live while the page
  // is open (otherwise they'd only update on remount / account switch).
  const syncedBlock = useSyncedBlock();

  const [addresses, setAddresses] = useState<WatchOnlyAddressRecord[]>([]);
  const [query, setQuery] = useState("");
  const shown = searchList(addresses, (item) => item.name, query);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const hasLoadedOnce = useRef(false);

  const [modalOpened, { open: openModal, close: closeModal }] = useDisclosure(false);
  const [addressInput, setAddressInput] = useState("");
  const [preimageInput, setPreimageInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const [renaming, setRenaming] = useState<WatchOnlyAddressRecord | null>(null);

  const trimmedKey = addressInput.trim();
  const viewingKeyType = VIEWING_KEY_PREFIXES.find(([prefix]) =>
    trimmedKey.startsWith(prefix)
  )?.[1];
  const parsed = useAddressValidation(viewingKeyType ? "" : trimmedKey);
  const keyType: WatchOnlyKeyType | null =
    viewingKeyType ?? (parsed.keyType === "Viewing" ? "ViewingAddress" : null);
  const keyError = viewingKeyType
    ? undefined
    : parsed.invalid
      ? "Not a viewing address or viewing key for this network."
      : parsed.keyType && parsed.keyType !== "Viewing"
        ? parsed.keyType === "EC hybrid"
          ? "This is an EC hybrid address. Paste its viewing key instead, which starts with nechvk."
          : parsed.keyType === "Generation"
            ? "This is a generation address. Paste its viewing key instead, which starts with nolgavk."
            : `This is ${/^[aeiou]/i.test(addressTypeName(parsed.keyType)) ? "an" : "a"} ${addressTypeName(parsed.keyType)}, which cannot be watched. Paste a viewing address or a viewing key.`
        : undefined;

  const fetchAddresses = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await knownWatchOnlyAddresses();
      setAddresses(data);
    } catch (error) {
      reportError("Couldn't load watch-only addresses", error);
    } finally {
      setIsLoading(false);
      hasLoadedOnce.current = true;
    }
  }, [currentWalletID]);

  // Clear the previous account's rows, and the search in them, immediately on
  // switch so stale entries never linger while the refetch is in flight.
  useEffect(() => {
    setAddresses([]);
    setQuery("");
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
      notify.success("Watch-only address removed");
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't remove address");
    }
  };

  const handleRename = async (name: string) => {
    if (!renaming) return;
    try {
      await renameWatchOnlyAddress(renaming.id, name);
      setAddresses((prev) => prev.map((a) => (a.id === renaming.id ? { ...a, name } : a)));
      notify.success(`Renamed to "${name}".`, "Watch-only address renamed");
      setRenaming(null);
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't rename address");
    }
  };

  function confirmRemove(item: WatchOnlyAddressRecord) {
    openConfirm({
      title: `Stop watching "${item.name}"?`,
      children: (
        <Text>
          It is removed from this list. The address and its funds are not affected. If you add it
          again later, earlier payments only show after a rescan.
        </Text>
      ),
      labels: { confirm: "Remove", cancel: "Cancel" },
      confirmProps: { color: "red" },
      onConfirm: () => handleRemove(item.id),
    });
  }

  const addModal = (
    <Modal
      opened={modalOpened}
      onClose={handleClose}
      title="Add watch-only address"
      {...steadyDialog(610)}
    >
      <Flex direction="column" gap={14}>
        <Text c="var(--ink-2)">
          You will see what the address receives. You can never spend it from here.
        </Text>
        <TextInput
          label="Name"
          data-autofocus
          value={nameInput}
          onChange={(event) => setNameInput(event.currentTarget.value)}
          placeholder="Exchange deposit, for example"
        />
        <Box>
          {/* One height from the start, so a paste moves nothing. */}
          <Textarea
            label="Viewing key or viewing address"
            rows={5}
            value={addressInput}
            onChange={(event) => setAddressInput(event.currentTarget.value)}
            placeholder="Starts with nolgavk…, nechvk… or nview…"
            {...fieldCheck(
              keyType && (
                <>
                  <Tag>{KEY_TAGS[keyType]}</Tag>
                  {keyType !== "ViewingAddress" && "It is checked when you add it."}
                </>
              ),
              keyError,
              // Room for the longest error, which runs to two lines.
              2
            )}
            styles={{
              input: { fontFamily: "var(--mantine-font-family-monospace)", fontSize: 14 },
            }}
          />
        </Box>
        <Disclosure label="Also track spending (optional)">
          <TextInput
            mt={10}
            label="Receiver preimage"
            value={preimageInput}
            onChange={(event) => setPreimageInput(event.currentTarget.value)}
            placeholder="Hex digest"
            description="With the viewing key alone you see the total received. With the receiver preimage the wallet also sees spends, and can show a balance."
          />
        </Disclosure>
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
      <RenameDialog
        title="Rename watch-only address"
        name={renaming?.name}
        onClose={() => setRenaming(null)}
        onSave={handleRename}
      />

      {isLoading && addresses.length === 0 && !hasLoadedOnce.current ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : isLoading && addresses.length === 0 ? (
        // Switching accounts: a blank area until the new list arrives, so the
        // empty state never flashes over an account that has entries.
        <Box style={{ flex: 1, minHeight: 0 }} />
      ) : addresses.length === 0 ? (
        <div className="panel">
          <EmptyTable message="No watch-only addresses yet" />
        </div>
      ) : (
        <>
          <ListSearch
            query={query}
            onChange={setQuery}
            found={shown.length}
            total={addresses.length}
            noun={["address", "addresses"]}
          />
          <ScrollArea.Autosize
            className="panel panel-clip"
            mah="100%"
            type="auto"
            scrollbarSize={8}
          >
            <Table stickyHeader styles={{ th: { whiteSpace: "nowrap" } }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Address</Table.Th>
                  <Table.Th>Type</Table.Th>
                  <Table.Th ta="right">Received (NPT)</Table.Th>
                  <Table.Th ta="right">Balance (NPT)</Table.Th>
                  <Table.Th w={60} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((item) => {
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
                      ? `Available ${amountText(item.available)} NPT. ${lockedUntil}.`
                      : "Spends are tracked with the receiver preimage."
                    : hasLocked
                      ? `${lockedUntil}. Add the receiver preimage to track spends and see a balance.`
                      : "Add the receiver preimage to track spends and see a balance.";
                  return (
                    <Table.Tr key={item.id}>
                      {/* Gets the width the other columns leave: a long name is cut,
                          while the amounts always show in full. */}
                      <Table.Td w="100%" maw={0} miw={{ base: 160, md: 320 }}>
                        <Flex direction="row" align="center" gap={12}>
                          <div className="icon-disc wide-only">
                            <IconEye size={17} />
                          </div>
                          <Box miw={0}>
                            <Flex>
                              <NameButton
                                name={item.name}
                                empty="Add name"
                                editLabel="rename"
                                onEdit={() => setRenaming(item)}
                              />
                            </Flex>
                            <MonoText
                              value={item.address}
                              copyLabel="Copy address"
                              c="var(--ink-2)"
                            />
                          </Box>
                        </Flex>
                      </Table.Td>
                      <Table.Td>
                        <Tag>{addressTypeTag(item.key_type)}</Tag>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Amount value={item.total_received} fw={620} />
                      </Table.Td>
                      <Table.Td ta="right">
                        <Tooltip label={balanceTooltip} position="top" multiline w={280}>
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
                                <IconLock size={13} className="wide-only" />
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
                          <Menu position="bottom-end" width={236}>
                            <Menu.Target>
                              <ActionIcon aria-label={`More actions for ${item.name}`}>
                                <IconDots size={18} />
                              </ActionIcon>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item
                                leftSection={<IconPencil size={16} />}
                                onClick={() => setRenaming(item)}
                              >
                                Rename
                              </Menu.Item>
                              <Menu.Divider />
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
            {shown.length === 0 && <EmptyTable message="Nothing matches the search" />}
            <ListEnd />
          </ScrollArea.Autosize>
        </>
      )}
    </WithTitlePageHeader>
  );
}
