import { formatLag } from "@/utils/sync-status";

interface AccountFunds {
  /** "12.5000 NPT", or "funds" while amounts are hidden; null if none are known. */
  held: string | null;
  /** The last block the account scanned, or null if it never synced. */
  syncHeight: number | null;
  latestBlock: number;
  blockIntervalMs: number | null;
}

/**
 * What an inactive account holds, for the dialog that deletes it. Only the
 * active account syncs, so the balance is as old as the account's last sync.
 * `warn` is false only for an account known to be empty.
 */
export function fundsNote({ held, syncHeight, latestBlock, blockIntervalMs }: AccountFunds) {
  const check = "To check, switch to it and let it sync.";
  if (syncHeight == null) {
    return {
      warn: true,
      text: `This account has never synced, so it is not known what it holds. ${check}`,
    };
  }

  const behind = latestBlock - syncHeight;
  // The newest block known can trail the account by a block or two.
  if (latestBlock > 0 && behind <= 0 && behind >= -2) {
    return held
      ? { warn: true, text: `This account holds ${held}.` }
      : { warn: false, text: "This account's balance is 0.0000 NPT." };
  }

  const when =
    latestBlock > 0 && behind > 0
      ? `about ${formatLag(behind, blockIntervalMs)} ago`
      : `at block ${syncHeight.toLocaleString("en-US")}`;
  return {
    warn: true,
    text: held
      ? `This account held ${held} when it last synced, ${when}. That may have changed since.`
      : `This account was empty when it last synced, ${when}. It may have received payments since then. ${check}`,
  };
}
