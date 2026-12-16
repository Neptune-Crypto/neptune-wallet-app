import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { queryLatestBlock } from "@/store/sync/sync-slice";
import { formatAgo, formatDuration, formatPercent } from "@/utils/format";
import { SyncSample, secondsLeft, syncStatus } from "@/utils/sync-status";
import { useNow } from "@/utils/use-now";
import { Progress } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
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
  const dispatch = useAppDispatch();
  const now = useNow(30_000);
  const status = syncStatus(syncedBlock, latestBlock);
  const blocks = (n: number) => n.toLocaleString("en-US");

  useEffect(() => {
    if (latestBlock < syncedBlock) {
      dispatch(queryLatestBlock({ serverUrl }));
    }
  }, [syncedBlock, latestBlock]);

  // When a new block was last seen arriving. Null for the tip found at
  // start-up, whose age is unknown.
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
    if (status.state !== "syncing") {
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
  }, [syncedBlock, latestBlock, status.state]);

  return (
    <div className={classes.card} role="status">
      <div className={classes.head}>
        <span className={classes.dot} data-state={status.state} />
        <span className={classes.title}>{TITLES[status.state]}</span>
        {status.state === "syncing" && (
          <span className={classes.percent}>{formatPercent(status.percent)}</span>
        )}
      </div>
      {status.state === "syncing" && (
        <Progress
          value={status.percent}
          size={4}
          radius="xl"
          animated
          mt={8}
          classNames={{ root: classes.progressTrack, section: classes.progressSection }}
        />
      )}
      {status.state === "syncing" && (
        <div className={classes.detail}>
          {blocks(syncedBlock)} of {blocks(latestBlock)} blocks
          {timeLeft !== null && <div>About {formatDuration(Math.max(60, timeLeft))} left</div>}
        </div>
      )}
      {status.state === "synced" && (
        <div className={classes.detail}>
          Block {blocks(syncedBlock)}
          {/* Its own line: an age in words does not fit beside the block number. */}
          {newestSeenAt !== null && (
            <div title="When this wallet saw the newest block">
              {formatAgo((now - newestSeenAt) / 1000)}
            </div>
          )}
        </div>
      )}
      {status.state === "waiting" && syncedBlock > 0 && (
        <div className={classes.detail}>Synced to block {blocks(syncedBlock)}</div>
      )}
    </div>
  );
}
