import { useAppSelector } from "@/store/hooks";

export const useLoadingActivityTx = () => {
  return useAppSelector((state) => state.history.loadingActivityHistory);
};
export const useActivityTransactions = () => {
  return useAppSelector((state) => state.history.activityHistory);
};

export const useActivityPerDay = () => {
  return useAppSelector((state) => state.history.perDay);
};

export const useInExecutionTx = () => {
  return useAppSelector((state) => state.history.inExecutionTx);
};
export const useLoadingAvailableUtxos = () => {
  return useAppSelector((state) => state.history.loadingAvailableUtxos);
};
export const useActivityFor = () => {
  return useAppSelector((state) => state.history.activityFor);
};
export const useUtxosFor = () => {
  return useAppSelector((state) => state.history.utxosFor);
};
export const useAvailableUtxos = () => {
  return useAppSelector((state) => state.history.availableUtxos);
};
