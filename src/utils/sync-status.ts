export interface SyncStatus {
  /** "waiting" until the node has reported the height of the chain. */
  state: "waiting" | "syncing" | "synced";
  percent: number;
  blocksLeft: number;
}

export function syncStatus(syncedBlock: number, latestBlock: number): SyncStatus {
  if (latestBlock <= 0) {
    return { state: "waiting", percent: 0, blocksLeft: 0 };
  }
  // One block behind is the normal gap between a new block arriving and its
  // scan, which waits while a send is proven, so it counts as synced. The
  // synced height can also briefly exceed a stale chain height during an
  // account switch; that is synced too, not more than 100%.
  if (latestBlock - syncedBlock <= 1) {
    return { state: "synced", percent: 100, blocksLeft: Math.max(0, latestBlock - syncedBlock) };
  }
  // 100% is reserved for the tip, whatever rounding a display applies: two
  // blocks short of 46,084 is 99.996%.
  const percent = Math.min(99.9, (syncedBlock / latestBlock) * 100);
  return { state: "syncing", percent, blocksLeft: latestBlock - syncedBlock };
}

/**
 * About how long a number of blocks takes, such as "2 days", from the network's
 * target block interval. A count of blocks if that is not known.
 */
export function formatLag(blocks: number, blockIntervalMs: number | null) {
  const plural = (n: number, unit: string) =>
    `${n.toLocaleString("en-US")} ${unit}${n === 1 ? "" : "s"}`;
  if (blockIntervalMs == null) return plural(blocks, "block");
  const mins = (blocks * blockIntervalMs) / 60_000;
  if (mins < 90) return plural(Math.round(mins), "minute");
  if (mins < 48 * 60) return plural(Math.round(mins / 60), "hour");
  return plural(Math.round(mins / (24 * 60)), "day");
}

export interface SyncSample {
  at: number;
  block: number;
}

/**
 * Seconds until the tip at the pace kept since `start`, or null while that
 * pace is not known well enough to show.
 */
export function secondsLeft(start: SyncSample, now: SyncSample, latestBlock: number) {
  const elapsed = (now.at - start.at) / 1000;
  const scanned = now.block - start.block;
  if (elapsed < 5 || scanned < 10) return null;
  return Math.max(0, latestBlock - now.block) / (scanned / elapsed);
}
