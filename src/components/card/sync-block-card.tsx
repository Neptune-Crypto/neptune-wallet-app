import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock, useRestoreProgress, useSyncedBlock } from "@/store/sync/hooks";
import { queryLatestBlock } from "@/store/sync/sync-slice";
import { formatAgo, formatDuration, formatPercent } from "@/utils/format";
import { restoreLine } from "@/utils/restore";
import { SyncSample, secondsLeft, syncStatus } from "@/utils/sync-status";
import { useNow } from "@/utils/use-now";
import { Progress } from "@mantine/core";
import { ReactNode, useEffect, useRef, useState } from "react";
import classes from "./sync.module.css";

const TITLES = {
  waiting: "Waiting for the node",
  syncing: "Syncing",
  synced: "Synced",
};

export default function SyncBlockCard() {
  const { serverUrl } = useSettingActionData();
  const syncedBlock = useSyncedBlock();
  const latestBlock = useLatestBlock();
  const restore = useRestoreProgress();
  const dispatch = useAppDispatch();
  const now = useNow(30_000);
  const status = syncStatus(syncedBlock, latestBlock);
  const blocks = (n: number) => n.toLocaleString("en-US");

  useEffect(() => {
    if (latestBlock < syncedBlock) {
      dispatch(queryLatestBlock({ serverUrl }));
    }
  }, [syncedBlock, latestBlock]);

  // When a new block was last seen arriving. Null while the tip's age is
  // unknown: the tip found at start-up, or one lower than the last.
  const [newestSeenAt, setNewestSeenAt] = useState<number | null>(null);
  const lastTip = useRef(latestBlock);
  useEffect(() => {
    if (lastTip.current > 0 && latestBlock !== lastTip.current) {
      setNewestSeenAt(latestBlock > lastTip.current ? Date.now() : null);
    }
    lastTip.current = latestBlock;
  }, [latestBlock]);

  // Where the current catch-up started, to estimate the time left.
  const catchUp = useRef<SyncSample | null>(null);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  useEffect(() => {
    // A fast scan skips blocks, so its pace says nothing about the time left.
    if (status.state !== "syncing" || restore) {
      catchUp.current = null;
      setTimeLeft(null);
      return;
    }
    const sample = { at: Date.now(), block: syncedBlock };
    if (!catchUp.current || syncedBlock < catchUp.current.block) {
      catchUp.current = sample;
      setTimeLeft(null);
      return;
    }
    setTimeLeft(secondsLeft(catchUp.current, sample, latestBlock));
  }, [syncedBlock, latestBlock, status.state, restore !== null]);

  // Every state has the same shape: a title, a row for the bar and two lines,
  // so the links above the card stay where they are.
  let first: ReactNode = null;
  let second: ReactNode = null;
  if (status.state === "syncing" && restore) {
    first = "Fast scan";
    second = restoreLine(restore);
  } else if (status.state === "syncing") {
    first = `${blocks(syncedBlock)} of ${blocks(latestBlock)} blocks`;
    if (timeLeft !== null) second = `About ${formatDuration(Math.max(60, timeLeft))} left`;
  } else if (status.state === "synced") {
    first = `Block ${blocks(syncedBlock)}`;
    if (newestSeenAt !== null) {
      second = (
        <span title="When this wallet saw the newest block">
          New block {formatAgo((now - newestSeenAt) / 1000)}
        </span>
      );
    }
  } else if (syncedBlock > 0) {
    first = `Synced to block ${blocks(syncedBlock)}`;
  }

  return (
    <div className={classes.card} role="status">
      <div className={classes.head}>
        <span className={classes.dot} data-state={status.state} />
        <span className={classes.title}>{TITLES[status.state]}</span>
        {status.state === "syncing" && (
          <span className={classes.percent}>{formatPercent(status.percent)}</span>
        )}
      </div>
      <div className={classes.bar}>
        {status.state === "syncing" && (
          <Progress
            value={status.percent}
            size={4}
            radius="xl"
            animated
            classNames={{ root: classes.progressTrack, section: classes.progressSection }}
          />
        )}
      </div>
      <div className={classes.detail}>
        <div>{first}</div>
        <div>{second}</div>
      </div>
    </div>
  );
}
