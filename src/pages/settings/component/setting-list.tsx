import { set_auto_lock_minutes, set_disk_cache, set_network } from "@/commands/config";
import { set_log_level } from "@/commands/log";
import { AUTO_LOCK_NEVER, AUTO_LOCK_OPTIONS, LOG_LEVELS, NETWORKS } from "@/constant";
import ExportWalletModal from "@/pages/wallet/component/export-wallet-modal";
import { useAppDispatch } from "@/store/hooks";
import {
  useAutoLockMinutes,
  useCacheFiles,
  useDataDir,
  useDiskCache,
  useSettingActionData,
} from "@/store/settings/hooks";
import {
  queryAutoLockMinutes,
  queryDataDir,
  queryDiskCache,
  queryDiskCacheFiles,
  updateAutoLockMinutes,
  updateDiskCache,
} from "@/store/settings/settings-slice";
import { querySyncBlockStatus } from "@/store/sync/sync-slice";
import { useCurrentWalledId, useWallets } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { openConfirm } from "@/utils/confirm";
import { notify } from "@/utils/notify";
import { Button, CopyButton, Select, Switch, Text } from "@mantine/core";
import {
  IconCheck,
  IconClock,
  IconCopy,
  IconDatabase,
  IconExternalLink,
  IconFileText,
  IconFolder,
  IconKey,
  IconPassword,
  IconPlugConnected,
  IconRefresh,
  IconTerminal2,
  IconWorld,
} from "@tabler/icons-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Fragment, ReactNode, useEffect, useState } from "react";
import classes from "../settings.module.css";
import BaseItem from "./base-item";
import BlockCacheModal from "./block-cache-modal";
import EditRemoteModal from "./edit-remote-modal";
import ResetPasswordModal from "./reset-password-modal";
import ResyncModal from "./resync-modal";

const SELECT_WIDTH = 132;

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <div className="section-label" style={{ marginBottom: 8 }}>
        {title}
      </div>
      <div className="panel panel-clip">{children}</div>
    </section>
  );
}

/** Lets a path wrap after its separators rather than inside a folder name. */
function WrappingPath({ path }: { path: string }) {
  return (
    <>
      {path.split(/([\\/])/).map((part, index) => (
        <Fragment key={index}>
          {part}
          {index % 2 === 1 && <wbr />}
        </Fragment>
      ))}
    </>
  );
}

// The node's host is enough to recognise it; the full address is in the dialog.
function hostOf(url: string) {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export default function SettingList() {
  const dispatch = useAppDispatch();
  const { serverUrl, network, logLevel, remoteUrl } = useSettingActionData();
  const autoLockMinutes = useAutoLockMinutes();
  const cacheFiles = useCacheFiles();
  const diskCache = useDiskCache();
  const dataDir = useDataDir();
  const [selectedLogLevel, setSelectedLogLevel] = useState<string | null>(logLevel);
  const [selectedNetwork, setSelectedNetwork] = useState<string | null>(network);
  const walletId = useCurrentWalledId();
  const account = useWallets().find((wallet) => wallet.id === walletId);
  const [dialog, setDialog] = useState<"node" | "password" | "rescan" | "cache" | "seed" | null>(
    null
  );
  const closeDialog = () => setDialog(null);
  useEffect(() => {
    setSelectedLogLevel(logLevel);
  }, [logLevel]);
  useEffect(() => {
    setSelectedNetwork(network);
  }, [network]);
  useEffect(() => {
    dispatch(queryDiskCache());
    dispatch(queryDataDir());
    dispatch(queryAutoLockMinutes());
    dispatch(queryDiskCacheFiles());
  }, []);

  async function changeDiskCache(enable: boolean) {
    try {
      await set_disk_cache(enable);
      dispatch(updateDiskCache(enable));
      notify.success(enable ? "Block cache turned on" : "Block cache turned off");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change block cache");
    }
  }

  // The store is updated only after the backend accepted the new value, so a
  // failed write leaves the Select showing the timeout that is actually in force.
  async function changeAutoLock(value: string | null) {
    if (value === null) return;
    const minutes = Number(value);
    try {
      await set_auto_lock_minutes(minutes);
      dispatch(updateAutoLockMinutes(minutes));
      notify.success(
        minutes === AUTO_LOCK_NEVER
          ? "The wallet will stay unlocked until you lock it."
          : `The wallet will lock after it sits idle for ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        "Auto-lock changed"
      );
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change auto-lock");
    }
  }

  async function changeLogLevel(value: string | null) {
    if (value) {
      try {
        await set_log_level(value);
        setSelectedLogLevel(value);
      } catch (error: any) {
        notify.error(error, "Please try again.", "Couldn't change log level");
      }
    }
  }

  // Switching network is consequential (connects to a different chain and
  // deselects the active account), so require explicit confirmation.
  function changeNetwork(value: string | null) {
    if (!value || value === selectedNetwork) return;
    openConfirm({
      title: "Switch network?",
      children: (
        <Text>
          Switch from {selectedNetwork} to {value}? The wallet will connect to the {value} network.
          The active account is deselected, and the accounts, balances and history shown will be
          those of {value}.
        </Text>
      ),
      labels: { confirm: "Switch network", cancel: "Cancel" },
      onConfirm: async () => {
        try {
          await set_network(value);
          setSelectedNetwork(value);
          // set_network deselects the active account; refresh wallet state.
          dispatch(queryWallets());
          dispatch(queryWalletBalance({ serverUrl }));
          dispatch(querySyncBlockStatus({ serverUrl }));
          notify.success(
            `Switched to ${NETWORKS.find((network) => network.value === value)?.label ?? value}.`,
            "Network changed"
          );
        } catch (error: any) {
          notify.error(error, "Please try again.", "Couldn't switch network");
        }
      },
    });
  }

  const [hideServerUrl, setHideServerUrl] = useState(true);
  const cacheCount = cacheFiles?.length ?? 0;

  return (
    <div className={classes.columns}>
      <EditRemoteModal opened={dialog === "node"} close={closeDialog} value={remoteUrl} />
      <ResetPasswordModal opened={dialog === "password"} close={closeDialog} />
      <ResyncModal opened={dialog === "rescan"} close={closeDialog} />
      <BlockCacheModal opened={dialog === "cache"} close={closeDialog} />
      <ExportWalletModal id={walletId} opened={dialog === "seed"} closeModal={closeDialog} />

      <div className={classes.column}>
        <Group title="Connection">
          <BaseItem
            icon={<IconPlugConnected size={17} />}
            label="Node"
            description={remoteUrl ? hostOf(remoteUrl) : "Where the wallet reads the blockchain."}
          >
            <Button variant="default" size="xs" onClick={() => setDialog("node")}>
              Change
            </Button>
          </BaseItem>
          <BaseItem
            icon={<IconWorld size={17} />}
            label="Network"
            description="Which Neptune network to use."
          >
            <Select
              aria-label="Network"
              w={SELECT_WIDTH}
              size="xs"
              allowDeselect={false}
              data={NETWORKS}
              value={selectedNetwork}
              onChange={changeNetwork}
            />
          </BaseItem>
          <BaseItem
            icon={<IconTerminal2 size={17} />}
            label="Local API"
            description={
              hideServerUrl ? (
                "For other apps on this computer. Keep it private."
              ) : (
                <span style={{ fontFamily: "var(--mantine-font-family-monospace)", fontSize: 13 }}>
                  {serverUrl}
                </span>
              )
            }
          >
            <Button
              variant="default"
              size="xs"
              aria-pressed={!hideServerUrl}
              onClick={() => setHideServerUrl(!hideServerUrl)}
            >
              {hideServerUrl ? "Show" : "Hide"}
            </Button>
            <CopyButton value={serverUrl} timeout={2000}>
              {({ copied, copy }) => (
                <Button
                  variant="default"
                  size="xs"
                  leftSection={copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
                  onClick={copy}
                >
                  {copied ? "Copied" : "Copy"}
                </Button>
              )}
            </CopyButton>
          </BaseItem>
        </Group>
        <Group title="Diagnostics">
          <BaseItem
            icon={<IconFileText size={17} />}
            label="Log level"
            description="How much detail the logs record."
          >
            <Select
              aria-label="Log level"
              w={SELECT_WIDTH}
              size="xs"
              allowDeselect={false}
              data={LOG_LEVELS}
              value={selectedLogLevel}
              onChange={changeLogLevel}
            />
          </BaseItem>
        </Group>
      </div>

      <div className={classes.column}>
        <Group title="Security">
          {account && (
            <BaseItem
              icon={<IconKey size={17} />}
              label="Seed phrase"
              description={`The 18 words that restore ${account.name}.`}
            >
              <Button variant="default" size="xs" onClick={() => setDialog("seed")}>
                View
              </Button>
            </BaseItem>
          )}
          <BaseItem
            icon={<IconPassword size={17} />}
            label="Password"
            description="Unlocks the wallet on this computer."
          >
            <Button variant="default" size="xs" onClick={() => setDialog("password")}>
              Change
            </Button>
          </BaseItem>
          <BaseItem
            icon={<IconClock size={17} />}
            label="Auto-lock"
            description="Locks the wallet when idle. Syncing and sends carry on."
          >
            <Select
              aria-label="Auto-lock"
              w={SELECT_WIDTH}
              size="xs"
              allowDeselect={false}
              data={AUTO_LOCK_OPTIONS}
              value={String(autoLockMinutes)}
              onChange={changeAutoLock}
            />
          </BaseItem>
        </Group>
        <Group title="Data and storage">
          <BaseItem
            icon={<IconRefresh size={17} />}
            label="Rescan the blockchain"
            description="Rebuilds the active account's balance and history from a block you pick."
          >
            <Button variant="default" size="xs" onClick={() => setDialog("rescan")}>
              Rescan
            </Button>
          </BaseItem>
          <BaseItem
            icon={<IconDatabase size={17} />}
            label="Block cache"
            description={
              cacheCount > 0
                ? `${cacheCount} ${cacheCount === 1 ? "file" : "files"} on disk. Speeds up later syncs.`
                : "Keeps downloaded blocks on disk to speed up later syncs."
            }
          >
            <Button
              variant="default"
              size="xs"
              disabled={cacheCount === 0}
              onClick={() => setDialog("cache")}
            >
              Clear
            </Button>
            {/* Shown once the saved choice is known, so it never slides from a
                guess to the real state. */}
            {diskCache !== null && (
              <Switch
                aria-label="Keep a block cache"
                checked={diskCache}
                onChange={(event) => changeDiskCache(event.currentTarget.checked)}
              />
            )}
          </BaseItem>
          <BaseItem
            icon={<IconFolder size={17} />}
            label="Data folder"
            description={
              <span style={{ fontFamily: "var(--mantine-font-family-monospace)", fontSize: 13 }}>
                <WrappingPath path={dataDir} />
              </span>
            }
          >
            <Button
              variant="default"
              size="xs"
              leftSection={<IconExternalLink size={15} />}
              onClick={async () => {
                await revealItemInDir(dataDir);
              }}
            >
              Open
            </Button>
          </BaseItem>
        </Group>
      </div>
    </div>
  );
}
