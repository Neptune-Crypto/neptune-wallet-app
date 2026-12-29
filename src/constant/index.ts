// Latest height
export const LATEST_BLOCKHEIGHT = "/rpc/block/tip_height";

export const SCAN_BLOCK_STATE = "/rpc/scan/state";

export const START_SCAN_BLOCK = "/rpc/scan/0/0";
// History records
export const WALLET_ACTIVITY_HISTORY = "/rpc/wallet/history";

export const WALLET_AVAILABLE_UTXOS = "/rpc/wallet/available_utxos";

// The account's incoming payments, as the wallet has them on record
export const WALLET_INCOMING = "/rpc/wallet/incoming";
// The same, after a look in the node's mempool
export const MEMPOOL_INCOMING = "/rpc/mempool/incoming";

// Transaction history in progress
export const WALLET_PENDING_HISTORY = "/rpc/mempool/pendingtx";
// Free the coins of a payment /rpc/forget_tx/${txid}
export const WALLET_FORGET_TX = "/rpc/forget_tx/";
// Remove an expired payment, sent or incoming /rpc/remove_expired/${id}
export const WALLET_REMOVE_EXPIRED = "/rpc/remove_expired/";
// Send transaction
export const WALLET_SEND_TRANSACTION = "/rpc/send";
// Stops the send under way, unless it is already being broadcast
export const WALLET_STOP_SEND = "/rpc/send/stop";

// Cheap pre-check (no proving) for whether a send would require lustration.
export const WALLET_REQUIRES_LUSTRATION = "/rpc/requires_lustration";
// How many coins a send takes, and the most it should take.
export const WALLET_COINS_NEEDED = "/rpc/coins_needed";

// Wallet balance
export const WALLET_BALANCE = "/rpc/wallet/balance";

export const SYNC_HEIGHT_EVENT = "sync_height"; // Sync progress
export const SYNC_STOP_EVENT = "sync_stop"; // Stop syncing
export const SYNC_FINISH_EVENT = "sync_finish"; // Sync completed
export const SYNC_NEW_BLOCK_EVENT = "syncing_new_block"; // A new block height is received
export const RESTORE_PROGRESS_EVENT = "restore_progress"; // How far a fast restore is, null when it ends
export const RESTORE_NOTICE_EVENT = "restore_notice"; // A fast restore did not go as chosen, null when that no longer holds

export const SYNC_SENT_STATUS_EVENT = "send_state"; // Status when sending a transaction

export const LOG_LEVELS = [
  { value: "error", label: "Error" },
  { value: "warn", label: "Warning" },
  { value: "info", label: "Info" },
  { value: "debug", label: "Debug" },
  { value: "trace", label: "Trace" },
];

export const NETWORKS = [{ value: "main", label: "Mainnet" }];

// Idle timeouts offered for auto-lock. Values are strings because Mantine's
// Select works in strings; they count minutes, and 0 is "Never".
export const AUTO_LOCK_NEVER = 0;
export const AUTO_LOCK_OPTIONS = [
  { value: "1", label: "1 minute" },
  { value: "5", label: "5 minutes" },
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: String(AUTO_LOCK_NEVER), label: "Never" },
];

// Manual-download fallback for installs the one-click updater can't service
// (e.g. Linux .deb/.rpm, which Tauri's updater cannot replace in place).
export const SOURCE_URL = "https://github.com/Neptune-Crypto/neptune-wallet-app";
export const RELEASES_URL = `${SOURCE_URL}/releases/latest`;
export const releaseNotesUrl = (version: string) => `${SOURCE_URL}/releases/tag/v${version}`;
export const ISSUES_URL = `${SOURCE_URL}/issues`;

// The group that neptune.cash links to.
export const TELEGRAM_URL = "https://t.me/neptune_project";

// Block-explorer page for a single transaction output, keyed by its canonical
// commitment. Append the commitment hex. The explorer domain is allow-listed
// for opening via opener:allow-open-url in src-tauri/capabilities/default.json.
export const EXPLORER_OUTPUT_URL = "https://neptunefundamentals.org/output/";
