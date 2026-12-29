import { set_auto_lock_minutes, set_disk_cache, set_network } from "@/commands/config";
import { set_send_password_required } from "@/commands/password";
import { LinkHandler, paymentLinkHandler, setPaymentLinkHandler } from "@/commands/payment-link";
import { AUTO_LOCK_NEVER, AUTO_LOCK_OPTIONS, NETWORKS } from "@/constant";
import ExportWalletModal from "@/pages/wallet/component/export-wallet-modal";
import { useAppDispatch } from "@/store/hooks";
import {
  useAutoLockMinutes,
  useCacheFiles,
  useCurrentPlatform,
  useDataDir,
  useDiskCache,
  useSendPassword,
  useSettingActionData,
} from "@/store/settings/hooks";
import {
  queryAutoLockMinutes,
  queryDataDir,
  queryDiskCache,
  queryDiskCacheFiles,
  queryFiatSetting,
  querySendPassword,
  updateAutoLockMinutes,
  updateDiskCache,
  updateSendPassword,
} from "@/store/settings/settings-slice";
import { querySyncBlockStatus } from "@/store/sync/sync-slice";
import { useCurrentWalledId, useWallets } from "@/store/wallet/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { openConfirm } from "@/utils/confirm";
import { formatSize } from "@/utils/format";
import { notify } from "@/utils/notify";
import { Button, CopyButton, Select, Switch, Text } from "@mantine/core";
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
import { Fragment, ReactNode, useEffect, useState } from "react";
import classes from "../settings.module.css";
import BaseItem from "./base-item";
import BlockCacheModal from "./block-cache-modal";
import EditRemoteModal from "./edit-remote-modal";
import FiatSetting from "./fiat-setting";
import ResetPasswordModal from "./reset-password-modal";
import ResyncModal from "./resync-modal";
import SendPasswordModal from "./send-password-modal";

const SELECT_WIDTH = 132;

function Group({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className}>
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

// The systems this wallet can set as the links' handler.
const LINK_PLATFORMS = ["windows", "linux"];

const LINK_TEXT = {
  usual: "Open neptunecash: links from browsers and other apps in this wallet.",
  other: "Another app opens these links now. Turn on to open them here.",
};

// Both texts share one cell, the unused one hidden, so the row is as tall as
// the longer one whichever shows.
function LinkDescription({ shown }: { shown: keyof typeof LINK_TEXT }) {
  return (
    <span style={{ display: "grid" }}>
      {(Object.keys(LINK_TEXT) as (keyof typeof LINK_TEXT)[]).map((key) => (
        <span
          key={key}
          aria-hidden={key !== shown}
          style={{ gridArea: "1 / 1", visibility: key === shown ? "visible" : "hidden" }}
        >
          {LINK_TEXT[key]}
        </span>
      ))}
    </span>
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
  const [linkHandler, setLinkHandler] = useState<LinkHandler | null>(null);
  const [linkHandlerUnread, setLinkHandlerUnread] = useState(false);
  useEffect(() => {
    setSelectedNetwork(network);
  }, [network]);
  useEffect(() => {
    paymentLinkHandler()
      .then(setLinkHandler)
      .catch((error) => {
        console.error("Failed to read the payment link handler:", error);
        setLinkHandlerUnread(true);
      });
  }, []);
  useEffect(() => {
    dispatch(queryDiskCache());
    dispatch(queryDataDir());
    dispatch(queryAutoLockMinutes());
    dispatch(querySendPassword());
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
      setLinkHandler(await setPaymentLinkHandler(on));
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

      <Group title="Connection" className={classes.connection}>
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
        {/* Drawn with the page; the switch shows once the system has been read. */}
        {LINK_PLATFORMS.includes(platform) &&
          !linkHandlerUnread &&
          linkHandler?.holder !== "unsupported" && (
            <BaseItem
              icon={<IconLink size={17} />}
              label="Payment links"
              description={
                <LinkDescription shown={linkHandler?.holder === "other" ? "other" : "usual"} />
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

      <div className={classes.right}>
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
              description="Rebuilds this account's balance and history from a block you pick."
            >
              <Button variant="default" size="xs" onClick={() => setDialog("rescan")}>
                Rescan
              </Button>
            </BaseItem>
          </Group>
        )}
        <Group title="Display">
          <FiatSetting selectWidth={SELECT_WIDTH} />
        </Group>
      </div>
      <Group title="Data and storage" className={classes.storage}>
        <BaseItem
          icon={<IconDatabase size={17} />}
          label="Block cache"
          description={
            cacheFiles.length > 0
              ? `${formatSize(cacheSize)} on disk. Speeds up rescans.`
              : "Keeps downloaded blocks on disk to speed up rescans."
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
  );
}
