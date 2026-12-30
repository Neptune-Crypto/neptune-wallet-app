import { useRequesetSendTransactionResponse } from "@/store/execution/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { paidAddresses } from "@/utils/recipient-choices";
import { reportError } from "@/utils/report-error";
import { getExecutionHistory } from "@/utils/storage";
import { useEffect, useState } from "react";

/** The addresses the active account has paid, the latest first. */
export function usePaidAddresses(): string[] {
  const walletId = useCurrentWalledId();
  const lastSend = useRequesetSendTransactionResponse();
  const [paid, setPaid] = useState<string[]>([]);

  useEffect(() => setPaid([]), [walletId]);
  useEffect(() => {
    let cancelled = false;
    getExecutionHistory({ addressId: walletId })
      .then((sends) => {
        if (!cancelled) setPaid(paidAddresses(sends));
      })
      .catch((error) => reportError("Couldn't read who was paid before", error));
    return () => {
      cancelled = true;
    };
  }, [walletId, lastSend]);

  return paid;
}
