import { PendingSend } from "@/store/types";
import { useNavigate } from "react-router-dom";

/** Opens the Send page with a payment that didn't go through filled in. */
export function useSendAgain() {
  const navigate = useNavigate();
  return (send: PendingSend) => navigate("/send", { state: { sendAgain: send.txid } });
}
