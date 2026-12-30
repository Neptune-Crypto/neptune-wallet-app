import { set_auto_lock_minutes, set_disk_cache, set_network } from "@/commands/config";
import { set_send_password_required } from "@/commands/password";
import { setPaymentLinkHandler } from "@/commands/payment-link";
import { AUTO_LOCK_NEVER, AUTO_LOCK_OPTIONS, NETWORKS } from "@/constant";
import ExportWalletModal from "@/pages/wallet/component/export-wallet-modal";
import { useAppDispatch } from "@/store/hooks";
import {
  useAutoLockMinutes,
  useCacheFiles,
  useCurrentPlatform,
  useDataDir,
  useDiskCache,
  useLinkHandler,
  useSendPassword,
  useSettingActionData,
} from "@/store/settings/hooks";
import {
  queryAutoLockMinutes,
  queryDataDir,
  queryDiskCache,
  queryDiskCacheFiles,
  queryFiatSetting,
  queryLinkHandler,
  querySendPassword,
  updateAutoLockMinutes,
  updateDiskCache,
  updateLinkHandler,
  updateSendPassword,
} from "@/store/settings/settings-slice";
import { querySyncBlockStatus } from "@/store/sync/sync-slice";
import { useCurrentWalledId, useWallets } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { openConfirm } from "@/utils/confirm";
import { formatSize } from "@/utils/format";
import { notify } from "@/utils/notify";
import { Button, CopyButton, Select, Switch, Text, Tooltip } from "@mantine/core";
import {
  IconArrowUpRight,
  IconCheck,
  IconClock,
  IconCopy,
  IconDatabase,
  IconExternalLink,
  IconFolder,
  IconKey,
  IconLink,
  IconPassword,
  IconPlugConnected,
  IconRefresh,
  IconTerminal2,
  IconWorld,
} from "@tabler/icons-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ReactNode, useEffect, useState } from "react";
import classes from "../settings.module.css";
import BaseItem from "./base-item";
import BlockCacheModal from "./block-cache-modal";
import EditRemoteModal from "./edit-remote-modal";
import FiatSetting from "./fiat-setting";
import ResetPasswordModal from "./reset-password-modal";
import ResyncModal from "./resync-modal";
import SendPasswordModal from "./send-password-modal";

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

// The systems this wallet can set as the links' handler.
const LINK_PLATFORMS = ["windows", "linux"];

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
  const { serverUrl, network, remoteUrl } = useSettingActionData();
  const autoLockMinutes = useAutoLockMinutes();
  const cacheFiles = useCacheFiles();
  const diskCache = useDiskCache();
  const sendPassword = useSendPassword();
  const dataDir = useDataDir();
  const [selectedNetwork, setSelectedNetwork] = useState<string | null>(network);
  const walletId = useCurrentWalledId();
  const account = useWallets().find((wallet) => wallet.id === walletId);
  const [dialog, setDialog] = useState<
    "node" | "password" | "sendPassword" | "rescan" | "cache" | "seed" | null
  >(null);
  const closeDialog = () => setDialog(null);
  const platform = useCurrentPlatform();
  const linkHandler = useLinkHandler();
  useEffect(() => {
    setSelectedNetwork(network);
  }, [network]);
  useEffect(() => {
    dispatch(queryDiskCache());
    dispatch(queryDataDir());
    dispatch(queryAutoLockMinutes());
    dispatch(querySendPassword());
    dispatch(queryLinkHandler());
    dispatch(queryDiskCacheFiles());
    dispatch(queryFiatSetting());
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

  async function changeLinkHandler(on: boolean) {
    try {
      dispatch(updateLinkHandler(await setPaymentLinkHandler(on)));
      notify.success(
        on
          ? "Links that start with neptunecash: now open here."
          : "This wallet no longer opens payment links."
      );
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change payment links");
    }
  }

  async function changeSendPassword(on: boolean) {
    if (!on) {
      setDialog("sendPassword");
      return;
    }
    try {
      await set_send_password_required(true);
      dispatch(updateSendPassword(true));
      notify.success("Password to send turned on");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't turn on the password to send");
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
  const cacheSize = cacheFiles.reduce((sum, file) => sum + file.size, 0);

  return (
    <div className={classes.columns}>
      <EditRemoteModal opened={dialog === "node"} close={closeDialog} value={remoteUrl} />
      <ResetPasswordModal opened={dialog === "password"} close={closeDialog} />
      <SendPasswordModal opened={dialog === "sendPassword"} close={closeDialog} />
      <BlockCacheModal opened={dialog === "cache"} close={closeDialog} />
      {account && (
        <>
          <ExportWalletModal
            id={account.id}
            account={account.name}
            opened={dialog === "seed"}
            closeModal={closeDialog}
          />
          <ResyncModal opened={dialog === "rescan"} close={closeDialog} account={account.name} />
        </>
      )}

      <div className={classes.column}>
        <Group title="Security">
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
            icon={<IconArrowUpRight size={17} />}
            label="Password to send"
            description={
              sendPassword === false
                ? "Sends go ahead without it."
                : "Each send asks for the wallet password."
            }
          >
            {sendPassword !== null && (
              <Switch
                aria-label="Ask for the password to send"
                checked={sendPassword}
                onChange={(event) => changeSendPassword(event.currentTarget.checked)}
              />
            )}
          </BaseItem>
          <BaseItem
            icon={<IconClock size={17} />}
            label="Auto-lock"
            hint="Syncing and sends carry on while the wallet is locked."
            description="Locks the wallet when idle."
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
        {account && (
          <Group title="Active account">
            <BaseItem
              icon={<IconKey size={17} />}
              label="Seed phrase"
              description="The 18 words that restore this account."
            >
              <Button variant="default" size="xs" onClick={() => setDialog("seed")}>
                View
              </Button>
            </BaseItem>
            <BaseItem
              icon={<IconRefresh size={17} />}
              label="Rescan the blockchain"
              description="Fixes a wrong balance or history."
            >
              <Button variant="default" size="xs" onClick={() => setDialog("rescan")}>
                Rescan
              </Button>
            </BaseItem>
          </Group>
        )}
      </div>
      <div className={classes.column}>
        <Group title="Preferences">
          <FiatSetting selectWidth={SELECT_WIDTH} />
          {/* The row shows at once, the switch when the first answer is in. */}
          {LINK_PLATFORMS.includes(platform) && linkHandler?.holder !== "unsupported" && (
            <BaseItem
              icon={<IconLink size={17} />}
              label="Payment links"
              description={
                linkHandler?.holder === "other"
                  ? "Another app opens these links now."
                  : "Opens neptunecash: links in this wallet."
              }
            >
              <Switch
                // Mounted afresh with the state read, so it does not slide to it
                // as if just turned on.
                key={linkHandler ? "read" : "reading"}
                aria-label="Open payment links in this wallet"
                checked={linkHandler?.holder === "this"}
                disabled={!linkHandler}
                style={linkHandler ? undefined : { visibility: "hidden" }}
                onChange={(event) => changeLinkHandler(event.currentTarget.checked)}
              />
            </BaseItem>
          )}
        </Group>
        <Group title="Advanced">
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
            icon={<IconDatabase size={17} />}
            label="Block cache"
            description={
              cacheFiles.length > 0
                ? `${formatSize(cacheSize)}. Speeds up rescans.`
                : "Speeds up rescans."
            }
          >
            <Button
              variant="default"
              size="xs"
              disabled={cacheFiles.length === 0}
              onClick={() => setDialog("cache")}
            >
              Manage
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
            icon={<IconTerminal2 size={17} />}
            label="Local API"
            hint="An app that has this address can see your payments. It can also send your coins, unless sends ask for the password. Keep it private."
            description={
              hideServerUrl ? (
                "For apps on this computer."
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
          <BaseItem
            icon={<IconFolder size={17} />}
            label="Data folder"
            description="Where the wallet keeps its files."
          >
            <Tooltip
              label={dataDir}
              multiline
              maw={360}
              position="top-end"
              events={{ hover: true, focus: true, touch: false }}
              style={{ overflowWrap: "anywhere" }}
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
            </Tooltip>
          </BaseItem>
        </Group>
      </div>
    </div>
  );
}
