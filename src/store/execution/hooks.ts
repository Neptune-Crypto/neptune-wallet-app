import { useAppSelector } from "@/store/hooks";
import { PendingSend } from "@/store/types";

const NONE: PendingSend[] = [];

export const useLoadingExecution = () => {
  return useAppSelector((state) => state.execution.loadingExecution);
};
/** The active account's sends that no block has taken, newest first. */
export const usePendingSends = () => {
  return useAppSelector((state) =>
    state.execution.executionAddressId === state.wallet.currentWalledId
      ? state.execution.executionData
      : NONE
  );
};

export const useSendState = () => {
  return useAppSelector((state) => state.execution.send_state);
};

export const useSending = () => {
  return useAppSelector((state) => state.execution.sending);
};

export const usePendingExecution = () => {
  return useAppSelector((state) => state.execution.executionPending);
};

export const useRequesetSendTransactionResponse = () => {
  return useAppSelector((state) => state.execution.requesetSendTransactionResponse);
};
