import { get_block_interval_ms } from "@/commands/config";
import { removeWallet, renameWallet } from "@/commands/wallet";
import Amount from "@/components/amount";
import CutText from "@/components/cut-text";
import DialogFooter from "@/components/dialog-footer";
import Fiat from "@/components/fiat";
import ListEnd from "@/components/list-end";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { useAppDispatch } from "@/store/hooks";
import { useFiatCurrency } from "@/store/settings/hooks";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { Wallet } from "@/store/types";
import {
  useBalanceData,
  useBalanceWalletId,
  useCurrentWalledId,
  useLoadingWallets,
  useWallets,
} from "@/store/wallet/hooks";
import { queryWallets } from "@/store/wallet/wallet-slice";
import { openConfirm } from "@/utils/confirm";
import { formatAmount, formatPercent } from "@/utils/format";
import { fundsNote } from "@/utils/funds-note";
import { useHideAmounts } from "@/utils/hide-amounts";
import { handleImportRandomness } from "@/utils/import-wallet-randomness";
import { notify } from "@/utils/notify";
import { reportError } from "@/utils/report-error";
import { deleteContactAddress } from "@/utils/storage";
import { formatLag, syncStatus } from "@/utils/sync-status";
import { useSwitchAccount } from "@/utils/use-switch-account";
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
import { IconAlertTriangle } from "@tabler/icons-react";
import BigNumber from "bignumber.js";
import { useEffect, useState } from "react";
import ActionMenu from "./action-menu";
import ExportWalletModal from "./export-wallet-modal";
import classes from "./walletTable.module.css";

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
    color = "var(--ink-3)";
    label = "Not synced";
    detail = "This account has not synced yet.";
  } else {
    const height = `block ${syncHeight.toLocaleString("en-US")}`;
    const behind = latestBlock - syncHeight;
    if (latestBlock <= 0) {
      // Latest chain height unknown (e.g. right after startup): state the
      // height without judging freshness.
      color = "var(--ink-3)";
      label = `At ${height}`;
      detail = `Synced to ${height}.`;
    } else if (behind < -2) {
      // A start height above the tip: the scan waits for the chain to reach it
      // and finds nothing until then. A stale latest height can trail the
      // synced one by a block or two, so only a clear gap is flagged.
      color = "var(--color-negative)";
      label = "Above newest block";
      detail = `Synced to ${height}, above the newest block ${latestBlock.toLocaleString("en-US")}. Nothing is scanned until the chain gets there. Rescan from Settings with a lower start block.`;
    } else if (behind <= 0 || (isActive && behind === 1)) {
      // One block behind is the gap before the newest block is scanned; the
      // sidebar calls it synced too.
      color = "var(--color-positive)";
      label = "Synced";
      detail =
        behind <= 0
          ? `Synced to ${height}.`
          : `Synced to ${height}; block ${latestBlock.toLocaleString("en-US")} is next.`;
    } else if (isActive) {
      // The sync loop follows the active account, so its lag is being fixed:
      // 2 blocks is still the normal rhythm between polls, more is a catch-up.
      if (behind <= 2) {
        color = "var(--color-positive)";
        label = "Syncing";
        detail = `Synced to ${height} of ${latestBlock.toLocaleString("en-US")}. Catching up automatically.`;
      } else {
        color = "var(--accent)";
        label = `Syncing · ${formatPercent(syncStatus(syncHeight, latestBlock).percent)}`;
        detail = `${behind.toLocaleString("en-US")} blocks behind. Synced to ${height} of ${latestBlock.toLocaleString("en-US")}, catching up automatically.`;
      }
    } else {
      // Nothing syncs an inactive account; its lag only grows until the user
      // switches to it. Time-first: "how old is this balance" is the question
      // the cell answers; exact block counts live in the tooltip.
      color = "var(--warning-mark)";
      label = `${formatLag(behind, blockIntervalMs)} behind`;
      detail = `${behind.toLocaleString("en-US")} blocks behind. Synced to ${height} of ${latestBlock.toLocaleString("en-US")}.`;
    }
  }

  // A never-scanned account gets a ring, so it differs from the rest by shape too.
  const ring = syncHeight == null;

  return (
    <Flex align="center" gap={6} title={detail}>
      <Box
        component="span"
        aria-hidden
        w={8}
        h={8}
        style={{
          borderRadius: "50%",
          backgroundColor: ring ? undefined : color,
          boxShadow: ring ? `inset 0 0 0 1.5px ${color}` : undefined,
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
function DeleteAccountConfirm({
  wallet,
  latestBlock,
  blockIntervalMs,
  onConfirm,
}: {
  wallet: Wallet;
  latestBlock: number;
  blockIntervalMs: number | null;
  onConfirm: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const hasFunds = /[1-9]/.test(wallet.balance || "");
  const shown = formatAmount(wallet.balance);
  const shownAmount = hasFunds && shown === "0.0000" ? "less than 0.0001" : shown;
  const [amountsHidden] = useHideAmounts();
  const note = fundsNote({
    held: hasFunds ? (amountsHidden ? "funds" : `${shownAmount} NPT`) : null,
    syncHeight: wallet.sync_height,
    latestBlock,
    blockIntervalMs,
  });
  return (
    <Flex direction={"column"} gap={16}>
      <Text>
        The account and its secret key are erased from this computer. Without your seed phrase
        backup, you will permanently lose access to its funds.
      </Text>
      {note.warn ? (
        <div className="note" data-tone="warning">
          <IconAlertTriangle size={18} />
          <span>{note.text}</span>
        </div>
      ) : (
        <Text c="dimmed">{note.text}</Text>
      )}
      <Checkbox
        size="sm"
        label="I understand this cannot be undone"
        checked={acknowledged}
        onChange={(event) => setAcknowledged(event.currentTarget.checked)}
      />
      <DialogFooter>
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
      </DialogFooter>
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
      .catch((error) => reportError("Couldn't read the time between blocks", error));
  }, []);
  const dispatch = useAppDispatch();
  const [showExportWalletModal, setShowExportWalletModal] = useState(false);
  const [exportWalletData, setExportWalletData] = useState({} as Wallet);

  const [renameWalletData, setRenameWalletData] = useState({} as Wallet);
  const [renameValue, setRenameValue] = useState("");

  // The card's live figure is the newest for its account. Right after a switch
  // that is still the previous account, until the new one's figure arrives.
  const balanceData = useBalanceData();
  const balanceWalletId = useBalanceWalletId();
  const fiatOn = useFiatCurrency() !== null;
  const balanceOf = (w: Wallet) =>
    w.id === balanceWalletId ? balanceData.total_balance : w.balance;

  // Portfolio total across all accounts. Each balance is cut to the four
  // decimals its row shows before summing, so the total matches the column.
  const totalBalance = (wallets ?? []).reduce(
    (sum, w) => sum.plus(new BigNumber(balanceOf(w) || 0).decimalPlaces(4, BigNumber.ROUND_DOWN)),
    new BigNumber(0)
  );

  const { switchAccount: changeWallet } = useSwitchAccount();

  const stack = useModalsStack(["export-page", "rename-page"]);
  async function confirmRemoveWallet(wallet: Wallet) {
    try {
      await removeWallet(wallet.id);
      remoceContact(wallet.address);
      dispatch(queryWallets());
      notify.success(`"${wallet.name}" was deleted.`, "Account deleted");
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
      notify.success(`Account renamed to "${name}".`, "Account renamed");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't rename account");
    }
    stack.closeAll();
  }

  function onClickRemoveWallet(wallet: Wallet) {
    if (wallet.id === currentWalletID) {
      openConfirm({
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
      title: `Delete "${wallet.name}"?`,
      children: (
        <DeleteAccountConfirm
          wallet={wallet}
          latestBlock={latestBlock}
          blockIntervalMs={blockIntervalMs}
          onConfirm={() => confirmRemoveWallet(wallet)}
        />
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
      openConfirm({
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
    openConfirm({
      title: `Import randomness into "${wallet.name}"`,
      children: (
        <Text>
          Recovers funds from an incoming randomness (.dat) file, such as one exported from
          neptune-core, and adds them to the account.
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
      // The active row is no switch target, so it skips the hover tint.
      bg={currentWalletID === element.id ? "var(--surface)" : undefined}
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
          <CutText text={element.name} fw={560} />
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
      <Table.Td ta="right" className={classes.figure}>
        <Amount value={balanceOf(element)} fw={620} />
        <Fiat value={balanceOf(element)} tip={false} />
      </Table.Td>
      <Table.Td style={{ paddingLeft: "var(--sync-indent)" }}>
        <SyncStatusCell
          wallet={element}
          latestBlock={latestBlock}
          isActive={currentWalletID === element.id}
          liveSyncedBlock={liveSyncedBlock}
          blockIntervalMs={blockIntervalMs}
        />
      </Table.Td>
      <Table.Td ta="right" style={{ paddingLeft: 0 }} onClick={(e) => e.stopPropagation()}>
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
        account={exportWalletData.name}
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
            placeholder="Savings, for example"
            value={renameValue}
            onChange={(event) => setRenameValue(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") confirmRenameWallet();
            }}
          />
          <DialogFooter>
            <Button onClick={stack.closeAll} variant="default">
              Cancel
            </Button>
            <Button onClick={() => confirmRenameWallet()} disabled={!renameValue.trim()}>
              Save
            </Button>
          </DialogFooter>
        </Modal>
      </Modal.Stack>
      {/* No offsetScrollbars: it pads the right edge by the scrollbar size whenever
          the list scrolls, pushing the table 8px out of line with the balance cards.
          The thin auto scrollbar overlays instead, as on the History and Send pages. */}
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
            overlayProps={{ radius: 14, blur: 2 }}
          />
          <Table
            stickyHeader
            highlightOnHover
            layout="fixed"
            aria-label="Accounts"
            className={classes.table}
            data-fiat={fiatOn || undefined}
          >
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Account</Table.Th>
                <Table.Th className={`wide-only ${classes.address}`}>Address</Table.Th>
                <Table.Th ta="right" className={classes.balance}>
                  Balance (NPT)
                </Table.Th>
                <Table.Th className={classes.sync} style={{ paddingLeft: "var(--sync-indent)" }}>
                  Sync status
                </Table.Th>
                <Table.Th className={classes.menu} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>{rows}</Table.Tbody>
            {wallets.length > 1 && (
              <Table.Tfoot>
                <Table.Tr>
                  <Table.Td>
                    <Text fw={620}>Total</Text>
                  </Table.Td>
                  <Table.Td className="wide-only" />
                  <Table.Td ta="right" className={classes.figure}>
                    <Amount value={totalBalance} fw={620} />
                    <Fiat value={totalBalance} tip={false} />
                  </Table.Td>
                  <Table.Td colSpan={2} />
                </Table.Tr>
              </Table.Tfoot>
            )}
          </Table>
          <ListEnd />
        </Box>
      </ScrollArea>
    </Flex>
  );
}
