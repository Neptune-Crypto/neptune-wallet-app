import { useAppSelector } from "@/store/hooks";
import { IncomingPayment } from "@/utils/api/types";

const NONE: IncomingPayment[] = [];

/** The active account's payments that no block has taken, and the newest confirmed ones. */
export const useIncomingPayments = () => {
  return useAppSelector((state) =>
    state.incoming.walletId === state.wallet.currentWalledId ? state.incoming.payments : NONE
  );
};

/** Whether the node shows its mempool; null until that is known. */
export const useMempoolShown = () => {
  return useAppSelector((state) =>
    state.incoming.walletId === state.wallet.currentWalledId ? state.incoming.mempoolShown : null
  );
};
