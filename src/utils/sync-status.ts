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
  // The synced height can briefly exceed a stale chain height during an
  // account switch; that counts as synced, not as more than 100%.
  if (syncedBlock >= latestBlock) {
    return { state: "synced", percent: 100, blocksLeft: 0 };
  }
  // 100% is reserved for the tip: one block short of 46,084 is 99.998%, which
  // one decimal would round up.
  const percent = Math.min(99.9, (syncedBlock / latestBlock) * 100);
  return { state: "syncing", percent, blocksLeft: latestBlock - syncedBlock };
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
