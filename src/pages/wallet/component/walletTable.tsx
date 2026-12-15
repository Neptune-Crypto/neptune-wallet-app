import { get_block_interval_ms } from "@/commands/config";
import { removeWallet, renameWallet, setCurrentWallet } from "@/commands/wallet";
import Amount from "@/components/amount";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { querySyncBlockStatus } from "@/store/sync/sync-slice";
import { Wallet } from "@/store/types";
import { useCurrentWalledId, useLoadingWallets, useWallets } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { describeError } from "@/utils/error-text";
import { formatAmount } from "@/utils/format";
import { handleImportRandomness } from "@/utils/import-wallet-randomness";
import { notify } from "@/utils/notify";
import { deleteContactAddress } from "@/utils/storage";
import {
  Box,
  Button,
  Checkbox,
  Flex,
  Group,
  LoadingOverlay,
  Modal,
  ScrollArea,
  Table,
  Text,
  TextInput,
  useModalsStack,
} from "@mantine/core";
import { modals } from "@mantine/modals";
import { IconAlertTriangle, IconPlus } from "@tabler/icons-react";
import BigNumber from "bignumber.js";
import { useEffect, useState } from "react";
import ActionMenu from "./action-menu";
import AddWalletModal from "./add-wallet-modal";
import ExportWalletModal from "./export-wallet-modal";

/**
 * Converts "blocks behind" into the human time the account is lagging by,
 * using the network's target block interval (fetched from the backend — it is
 * per-network, so no constant belongs here).
 */
function formatLag(blocksBehind: number, blockIntervalMs: number) {
  const mins = (blocksBehind * blockIntervalMs) / 60_000;
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (mins < 90) return `${Math.round(mins)} min`;
  if (mins < 48 * 60) return plural(Math.round(mins / 60), "hour");
  return plural(Math.round(mins / (24 * 60)), "day");
}

/** Per-account sync status, judged against the latest known chain block. */
function SyncStatusCell({
  wallet,
  latestBlock,
  isActive,
  liveSyncedBlock,
  blockIntervalMs,
}: {
  wallet: Wallet;
  latestBlock: number;
  isActive: boolean;
  liveSyncedBlock: number;
  /** Network's target block interval; null until fetched — lag then shows as blocks. */
  blockIntervalMs: number | null;
}) {
  // Human-time lag when the interval is known, plain block count until then
  // (also the graceful fallback if the interval query failed).
  const lag = (behind: number) =>
    blockIntervalMs != null
      ? formatLag(behind, blockIntervalMs)
      : `${behind.toLocaleString()} ${behind === 1 ? "block" : "blocks"}`;
  // The wallet-list snapshot only refreshes on refetches; for the active
  // account the sync events carry the processed height live.
  const syncHeight =
    isActive && liveSyncedBlock > 0
      ? Math.max(liveSyncedBlock, wallet.sync_height ?? 0)
      : wallet.sync_height;

  let color: string;
  let label: string;
  let detail: string;

  if (syncHeight == null) {
    color = "gray";
    label = "Not synced";
    detail = "This account has not synced yet";
  } else {
    const height = `block ${syncHeight.toLocaleString()}`;
    const behind = latestBlock - syncHeight;
    if (latestBlock <= 0) {
      // Latest chain height unknown (e.g. right after startup): state the
      // height without judging freshness.
      color = "gray";
      label = `At ${height}`;
      detail = `Synced to ${height}`;
    } else if (behind < -2) {
      // A start height above the tip: the scan waits for the chain to reach it
      // and finds nothing until then. A stale latest height can trail the
      // synced one by a block or two, so only a clear gap is flagged.
      color = "red";
      label = "Above chain tip";
      detail = `Synced height ${height} is above the chain tip ${latestBlock.toLocaleString()} — nothing is scanned until the chain reaches it. Resync from a lower height.`;
    } else if (behind <= 0) {
      color = "green";
      label = "Synced";
      detail = `Synced to ${height}`;
    } else if (isActive) {
      // The sync loop follows the active account, so its lag is being fixed:
      // 1-2 blocks is the normal rhythm between polls, more is a catch-up.
      if (behind <= 2) {
        color = "green";
        label = "Syncing";
        detail = `Synced to ${height} of ${latestBlock.toLocaleString()} — catching up automatically`;
      } else {
        // Same label as an inactive account's lag: the countdown itself, the
        // Active badge, and the bottom left indicator already mark this row
        // as being worked on, and a "Syncing" prefix would set the column's
        // worst case width. The tooltip keeps the distinction.
        color = "yellow";
        label = `${lag(behind)} behind`;
        detail = `${behind.toLocaleString()} blocks behind — synced to ${height} of ${latestBlock.toLocaleString()} — catching up automatically`;
      }
    } else {
      // Nothing syncs an inactive account; its lag only grows until the user
      // switches to it. Time-first: "how old is this balance" is the question
      // the cell answers; exact block counts live in the tooltip.
      color = "yellow";
      label = `${lag(behind)} behind`;
      detail = `${behind.toLocaleString()} blocks behind — synced to ${height} of ${latestBlock.toLocaleString()}`;
    }
  }

  return (
    <Flex align="center" gap={6} title={detail}>
      <Box
        component="span"
        aria-hidden
        w={8}
        h={8}
        style={{
          borderRadius: "50%",
          backgroundColor: `var(--mantine-color-${color}-6)`,
          flexShrink: 0,
        }}
      />
      <Text c="var(--ink-2)" style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
        {label}
      </Text>
    </Flex>
  );
}

// Body of the delete-account confirmation. Stateful (acknowledgement checkbox
// gates the Delete button), which modals.openConfirmModal cannot express.
function DeleteAccountConfirm({ wallet, onConfirm }: { wallet: Wallet; onConfirm: () => void }) {
  const [acknowledged, setAcknowledged] = useState(false);
  const hasFunds = /[1-9]/.test(wallet.balance || "");
  const shown = formatAmount(wallet.balance);
  const shownAmount = hasFunds && shown === "0.0000" ? "less than 0.0001" : shown;
  return (
    <Flex direction={"column"} gap={16}>
      <Text size="sm">
        Are you sure you want to delete "{wallet.name}"? Its secret key will be erased from this
        device — without your seed phrase backup, you will permanently lose access to its funds.
      </Text>
      {hasFunds ? (
        <Flex align="center" gap={6}>
          <IconAlertTriangle size={14} color="var(--mantine-color-orange-6)" />
          <Text size="sm" c="#c2410c" fw={600}>
            This account holds {shownAmount} NPT.
          </Text>
        </Flex>
      ) : (
        <Text size="sm" c="dimmed">
          This account's balance is 0.0000 NPT.
        </Text>
      )}
      <Checkbox
        size="sm"
        label="I understand this cannot be undone"
        checked={acknowledged}
        onChange={(event) => setAcknowledged(event.currentTarget.checked)}
      />
      <Group justify="flex-end">
        <Button variant="default" onClick={() => modals.closeAll()}>
          Cancel
        </Button>
        <Button
          color="red"
          disabled={!acknowledged}
          onClick={() => {
            modals.closeAll();
            onConfirm();
          }}
        >
          Delete
        </Button>
      </Group>
    </Flex>
  );
}

export default function WalletTable() {
  const loading = useLoadingWallets();
  const wallets = useWallets();
  const currentWalletID = useCurrentWalledId();
  const latestBlock = useLatestBlock();
  const liveSyncedBlock = useSyncedBlock();
  // Network's target block interval, fetched because it differs per network —
  // hardcoding any value here would misstate lag on every other network.
  // Until it arrives, lag is shown in blocks rather than time.
  const [blockIntervalMs, setBlockIntervalMs] = useState<number | null>(null);
  useEffect(() => {
    get_block_interval_ms()
      .then(setBlockIntervalMs)
      .catch(() => {});
  }, []);
  const { serverUrl } = useSettingActionData();
  const dispatch = useAppDispatch();
  const [showAddWalletModal, setShowAddWalletModal] = useState(false);

  const [showExportWalletModal, setShowExportWalletModal] = useState(false);
  const [exportWalletData, setExportWalletData] = useState({} as Wallet);

  const [renameWalletData, setRenameWalletData] = useState({} as Wallet);
  const [renameValue, setRenameValue] = useState("");

  // Portfolio total across all accounts. Each balance is cut to the four
  // decimals its row shows before summing, so the total matches the column.
  const totalBalance = (wallets ?? []).reduce(
    (sum, w) => sum.plus(new BigNumber(w.balance || 0).decimalPlaces(4, BigNumber.ROUND_DOWN)),
    new BigNumber(0)
  );

  async function changeWallet(wallet: Wallet) {
    let canChange = currentWalletID != wallet.id;
    if (canChange) {
      const id = notify.loading("Changing account", "Switching to " + wallet.name);
      try {
        await setCurrentWallet(wallet.id);
        await refreshWalletData();
        notify.done(id, "Account changed", "Switched to " + wallet.name);
      } catch (error) {
        notify.failed(id, "Couldn't change account", describeError(error, "Please try again."));
      }
    }
  }

  async function refreshWalletData() {
    try {
      setTimeout(() => {
        dispatch(querySyncBlockStatus({ serverUrl }));
        dispatch(queryWallets());
        dispatch(queryWalletBalance({ serverUrl }));
      }, 200);
    } catch (error) {}
  }

  const stack = useModalsStack(["export-page", "rename-page"]);
  async function confirmRemoveWallet(wallet: Wallet) {
    try {
      await removeWallet(wallet.id);
      remoceContact(wallet.address);
      dispatch(queryWallets());
      notify.success("Account " + wallet.name + " has been deleted", "Account deleted");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't delete account");
    }
  }

  async function confirmExportWallet() {
    stack.closeAll();
  }

  async function confirmRenameWallet() {
    const name = renameValue.trim();
    if (!renameWalletData || !renameWalletData.id || !name) {
      return;
    }
    try {
      await renameWallet(renameWalletData.id, name);
      dispatch(queryWallets());
      notify.success('Account renamed to "' + name + '"', "Account renamed");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't rename account");
    }
    stack.closeAll();
  }

  function onClickRemoveWallet(wallet: Wallet) {
    if (wallet.id === currentWalletID) {
      modals.openConfirmModal({
        title: "Switch accounts first",
        children: (
          <Text>
            "{wallet.name}" is the active account, and the active account cannot be deleted. Switch
            to another account, then delete this one.
          </Text>
        ),
        labels: { confirm: "OK", cancel: "Cancel" },
        cancelProps: { display: "none" },
      });
      return;
    }
    modals.open({
      title: "Delete this account?",
      centered: true,
      children: (
        <DeleteAccountConfirm wallet={wallet} onConfirm={() => confirmRemoveWallet(wallet)} />
      ),
    });
  }

  function onClickRenameWallet(wallet: Wallet) {
    setRenameWalletData(wallet);
    setRenameValue(wallet.name ?? "");
    setTimeout(() => {
      stack.open("rename-page");
    }, 200);
  }

  // A randomness file is read into the active account, so any other account
  // is offered a switch instead.
  function onClickImportRandomness(wallet: Wallet) {
    if (wallet.id !== currentWalletID) {
      modals.openConfirmModal({
        title: "Switch to this account first",
        children: (
          <Text>
            A randomness file is imported into the active account. Switch to "{wallet.name}", then
            choose Import randomness file again.
          </Text>
        ),
        labels: { confirm: "Switch account", cancel: "Cancel" },
        onConfirm: () => changeWallet(wallet),
      });
      return;
    }
    modals.openConfirmModal({
      title: "Import a randomness file",
      children: (
        <Text>
          Recovers funds from an incoming randomness (.dat) file, such as one exported from
          neptune-core. What it finds is added to "{wallet.name}".
        </Text>
      ),
      labels: { confirm: "Choose file", cancel: "Cancel" },
      onConfirm: handleImportRandomness,
    });
  }

  function onClickExportWallet(wallet: Wallet) {
    setExportWalletData(wallet);
    setShowExportWalletModal(true);
  }

  async function remoceContact(address: string) {
    await deleteContactAddress({ address });
  }

  const rows = wallets.map((element, index) => (
    <Table.Tr
      key={index}
      bg={currentWalletID === element.id ? "#f4f5fe" : undefined}
      // Row click switches the active account (the menu's Switch item remains);
      // interactive cells below stop propagation so they don't trigger a switch.
      // Skip when the user was drag-selecting text (e.g. an address) — that
      // gesture ends in a click event but isn't one.
      onClick={() => {
        if (window.getSelection()?.toString()) return;
        changeWallet(element);
      }}
      title={currentWalletID === element.id ? undefined : "Switch to this account"}
      style={{ cursor: currentWalletID === element.id ? "default" : "pointer" }}
    >
      <Table.Td>
        <Flex direction={"row"} align={"center"} gap={8}>
          <Text fw={560}>{element.name}</Text>
          {currentWalletID === element.id && <Tag tone="accent">Active</Tag>}
        </Flex>
      </Table.Td>
      <Table.Td className="wide-only">
        {/* The whole cell must deliver the switch the row's pointer cursor
            promises; the copy button stops its own propagation, and the row
            handler skips text selections. */}
        <Flex direction={"row"} gap={8} align={"center"}>
          <MonoText value={element.address} c="var(--ink-2)" />
        </Flex>
      </Table.Td>
      <Table.Td ta="right">
        <Amount value={element.balance} fw={600} />
      </Table.Td>
      <Table.Td style={{ paddingLeft: 32 }}>
        <SyncStatusCell
          wallet={element}
          latestBlock={latestBlock}
          isActive={currentWalletID === element.id}
          liveSyncedBlock={liveSyncedBlock}
          blockIntervalMs={blockIntervalMs}
        />
      </Table.Td>
      <Table.Td onClick={(e) => e.stopPropagation()}>
        <ActionMenu
          isCurrentWallet={currentWalletID == element.id}
          switchWallet={() => changeWallet(element)}
          renameWallet={() => onClickRenameWallet(element)}
          removeWallet={() => {
            onClickRemoveWallet(element);
          }}
          exportWallet={() => onClickExportWallet(element)}
          importRandomness={() => onClickImportRandomness(element)}
        />
      </Table.Td>
    </Table.Tr>
  ));
  return (
    <Flex direction={"column"} gap={8} style={{ flex: 1, minHeight: 0 }}>
      <ExportWalletModal
        id={exportWalletData.id}
        opened={showExportWalletModal}
        closeModal={() => setShowExportWalletModal(false)}
      />
      <Modal.Stack>
        <Modal {...stack.register("export-page")} title="Export account">
          <Group mt="lg" justify="flex-end">
            <Button onClick={stack.closeAll} variant="default">
              Cancel
            </Button>
            <Button onClick={() => confirmExportWallet()} color="red">
              Confirm
            </Button>
          </Group>
        </Modal>

        <Modal {...stack.register("rename-page")} title="Rename account">
          <TextInput
            data-autofocus
            label="Account name"
            placeholder="Enter a name for your account"
            value={renameValue}
            onChange={(event) => setRenameValue(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") confirmRenameWallet();
            }}
          />
          <Group mt="lg" justify="flex-end">
            <Button onClick={stack.closeAll} variant="default">
              Cancel
            </Button>
            <Button onClick={() => confirmRenameWallet()} disabled={!renameValue.trim()}>
              Save
            </Button>
          </Group>
        </Modal>
      </Modal.Stack>
      <AddWalletModal opened={showAddWalletModal} onClose={() => setShowAddWalletModal(false)} />
      <Flex direction={"row"} justify={"space-between"} align={"center"} mb={4}>
        <Flex direction={"row"} align={"baseline"} gap={12}>
          <Text fw={620}>Accounts</Text>
          {wallets.length > 1 && (
            <Text fz={13} c="var(--ink-2)">
              All accounts <Amount value={totalBalance} unit fw={600} />
            </Text>
          )}
        </Flex>
        <Button
          variant="default"
          size="xs"
          onClick={() => setShowAddWalletModal(true)}
          leftSection={<IconPlus size={15} />}
        >
          Add account
        </Button>
      </Flex>
      {/* No offsetScrollbars: it pads the right edge by the scrollbar size whenever
          the list scrolls, pushing the table 8px out of line with the balance cards
          and the portfolio total above. The thin auto scrollbar overlays instead —
          same behavior as the History/Send page scroll areas. */}
      <ScrollArea
        className="panel panel-clip"
        style={{ flex: "0 1 auto", minHeight: 0 }}
        type="auto"
        scrollbarSize={8}
      >
        <Box pos="relative">
          {/* Overlay only while the list is EMPTY (first load). Background
              refetches (each new block, post-send/forget) swap data in place —
              blurring an already-populated table on every refetch reads as the
              page "refreshing". Stale rows are safe here: the table lists all
              accounts, so its contents don't change on account switch. */}
          <LoadingOverlay
            visible={loading && (wallets ?? []).length === 0}
            zIndex={1000}
            overlayProps={{ radius: "sm", blur: 2 }}
            loaderProps={{ color: "blue" }}
          />
          <Table stickyHeader>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Account</Table.Th>
                <Table.Th className="wide-only">Address</Table.Th>
                <Table.Th ta="right">Balance (NPT)</Table.Th>
                <Table.Th style={{ paddingLeft: 32 }}>Sync status</Table.Th>
                <Table.Th w={60} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>{rows}</Table.Tbody>
          </Table>
        </Box>
      </ScrollArea>
    </Flex>
  );
}
