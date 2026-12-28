import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { useEffect, useRef } from "react";

/**
 * Calls `load` on mount, when `list` (the key of what is asked for) changes, and
 * each time the account catches up with the chain.
 */
export function useListRefresh(list: string, load: () => void) {
  const latestBlock = useLatestBlock();
  const syncedBlock = useSyncedBlock();
  const loaded = useRef<string | null>(null);

  useEffect(() => {
    const caughtUp = latestBlock > 0 && latestBlock <= syncedBlock;
    if (loaded.current === list && !caughtUp) return;
    loaded.current = list;
    load();
  }, [list, latestBlock, syncedBlock]);
}
