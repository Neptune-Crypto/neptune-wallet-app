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
/** Whether the active account has scanned the newest block known. */
export const useAtTip = () => {
  return useAppSelector(({ sync }) => sync.latestBlock > 0 && sync.latestBlock <= sync.syncedBlock);
};
export const useRestoreProgress = () => {
  return useAppSelector((state) => state.sync.restore);
};
export const useRestoreNotice = () => {
  return useAppSelector((state) => state.sync.restoreNotice);
};
