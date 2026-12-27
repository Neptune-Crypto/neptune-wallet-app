import { useAppSelector } from "@/store/hooks";

export const useSyncedBlock = () => {
  return useAppSelector((state) => state.sync.syncedBlock);
};
export const useSyncBlockData = () => {
  return useAppSelector((state) => state.sync.syncingData);
};
export const useLatestBlock = () => {
  return useAppSelector((state) => state.sync.latestBlock);
};
/** The newest block known. */
export const useChainTip = () => {
  return useAppSelector((state) => Math.max(state.sync.latestBlock, state.sync.syncedBlock));
};
export const useRestoreProgress = () => {
  return useAppSelector((state) => state.sync.restore);
};
export const useRestoreNotice = () => {
  return useAppSelector((state) => state.sync.restoreNotice);
};
