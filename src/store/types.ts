import { LinkHandler } from "@/commands/payment-link";
import { Contact } from "@/database/types/contact";
import { ExecutionHistory } from "@/database/types/localhistory";
import {
  IncomingPayment,
  OutputInfo,
  ReceivedOn,
  SendInputItem,
  SendTransactionResponse,
  SentPayment,
  WalletBalanceData,
} from "@/utils/api/types";
import { NptPrice } from "@/utils/fiat";
import { RestoreNotice, RestoreProgress } from "@/utils/restore";

export interface WalletState {
  mnemonic: string;
  oneTimeWalletName: string;
  oneTimePassword: string;
  currentAddress: string;
  currentWalledId: number;
  loadingWallets: boolean;
  wallets: Wallet[];

  loadingBalance: boolean;
  balanceData: WalletBalanceData;
  /** The account balanceData belongs to; -1 before the first fetch. */
  balanceWalletId: number;
  /** Number of the request balanceData came from. */
  balanceSeq: number;
}

export interface Wallet {
  id: number;
  name: string;
  address: string;
  balance: string;
  num_generation_addresses: number;
  num_symmetric_addresses: number;
  num_ec_hybrid_addresses: number;
  num_viewing_addresses: number;
  /** Height of the last block this account scanned; null if never synced. */
  sync_height: number | null;
}

export interface AboutState {
  loadingAbout: boolean;
  buildInfo: BuildInfo | null;
  version: string;
  tauriVersion: string;
}

export interface BuildInfo {
  time: string;
  commit: string;
}

export interface HistoryState {
  loadingActivityHistory: boolean;
  activityHistory: MerageHistory[];
  /** The account and filter the activity list was loaded for. */
  activityFor: string | null;
  loadingAvailableUtxos: boolean;
  availableUtxos: UtxoItem[];
  /** The account, sort order and locked-coin filter the UTXO list was loaded for. */
  utxosFor: string | null;
  inExecutionTx: Transaction | null;
}

export interface IncomingPaymentsState {
  payments: IncomingPayment[];
  /** The account they belong to; -1 before the first fetch. */
  walletId: number;
  mempoolShown: boolean | null;
}

export interface Transaction {
  status: string;
  id: string;
  to: string;
  value: string;
  fee: string;
  priorityFee: string;
  proofType: string;
  timestamp: number;
}

export interface UtxoItem {
  id: string;
  hash: string;
  confirm_timestamp: number;
  confirm_height: number;
  confirmed_txid: string;
  locked: boolean;
  // Time-lock release date (ms since epoch) when the UTXO carries one. May be a
  // past date with locked=false once the lock has expired — display keys off
  // `locked`, not off this field's presence.
  release_date?: number;
  amount: string;
}

export interface Activity {
  id: string;
  from: string;
  to: string;
  fee: string;
  priorityFee: string;
  amount: string;
  timestamp: number;
  height: number;
  index: number;
  release_date: any;
}

export interface MerageHistory {
  txid: string;
  form: string;
  message: string;
  changeAmount: string;
  fee: string;
  priorityFee: string;
  timestamp: number;
  index: number;
  height: number;
  release_date: any;
  outputs: (OutputInfo | string)[];
  batchOutput?: SendInputItem[];
  utxos: HistoryUtxo[];
  /** The wallet's own addresses that coins in this block came in on. */
  receivedOn?: ReceivedOn[];
  /** For a single payment, when the wallet saw it, if that was before the block. */
  detectedAt?: number;
  /** For a send made in this app, when it was sent. */
  sentAt?: number;
}

export interface HistoryUtxo {
  id: number;
  amount: string;
}

export interface Pending {
  id: string;
  value: string;
}

export interface SettingsState {
  loadingSettings: boolean;
  acctionData: SettingActionData;
  platform: string;
  cacheFiles: BlockCacheFile[];
  // Held in the store because both the Settings row and the idle watcher read it.
  autoLockMinutes: number;
  // Read at startup, so the Settings page shows them from its first frame.
  // The block cache choice is null until it is known.
  diskCache: boolean | null;
  // Whether each send asks for the wallet password; null until known.
  sendPassword: boolean | null;
  dataDir: string;
  // The currency amounts are also shown in; null while fiat values are off.
  fiatCurrency: string | null;
  fiatChoices: string[];
  // Undefined until the first answer; null when there was no price.
  nptPrice: NptPrice | null | undefined;
  // Which app opens payment links. Read on each unlock and each visit to
  // Settings, as another app can take them at any time; null until known.
  linkHandler: LinkHandler | null;
}

export interface BlockCacheFile {
  path: string;
  /** The first block, and the one after the last. */
  range: [number, number];
  /** In bytes. */
  size: number;
}

export interface SettingActionData {
  serverUrl: string;
  network: string;
  remoteUrl: string;
  password: string;
  system: Info;
}

export interface Info {
  os_type: string;
  version: any;
  edition?: string;
  codename?: string;
  bitness: string;
  architecture?: string;
}

export interface AuthState {
  startRpcServer: boolean;
  data: AuthData;
}

export interface AuthData {
  loading: boolean;
  hasAuth: boolean;
  hasPassword: boolean;
  // False until the password check has finished.
  checked: boolean;
  // Set when the wallet is locked during use, not at start-up. `idleMinutes` is
  // there if it locked itself, after that long without use.
  lock?: { idleMinutes?: number };
}

export interface LogState {
  loadingLogs: boolean;
  logs: string[];
}

export interface SyncState {
  latestBlock: number;
  syncing: boolean;
  syncedBlock: number;
  syncPercentage: number;
  syncingData: SyncingData;
  /** Set while a fast restore runs. */
  restore: RestoreProgress | null;
  restoreNotice: RestoreNotice | null;
}

export interface SyncingData {
  height: number;
  syncing: boolean;
  updated_to_tip: boolean;
  restore?: RestoreProgress | null;
  restore_notice?: RestoreNotice | null;
}

/** A send that no block has taken: this app's record of it, and its state. */
export interface PendingSend extends ExecutionHistory {
  payment: SentPayment;
}

export interface SendInFlight {
  // Matches a result to this send: a stopped send's result arrives later and is ignored.
  requestId: string;
  startedAt: number;
  walletId: number;
  recipients: SendInputItem[];
  fee: string;
  /** The payment that this is another try of. */
  replaces?: string;
}

export interface ExecutionState {
  loadingExecution: boolean;
  executionData: PendingSend[];
  executionSeq: number;
  // Which account executionData belongs to. The Send page renders the pending
  // list only when this matches the active account — otherwise a stale list
  // from the previously active account flashes until the refetch lands.
  executionAddressId: number;
  send_state: string;
  executionPending: boolean;
  // The send in flight, kept here so its progress survives leaving the Send
  // page and the sidebar can show it.
  sending: SendInFlight | null;
  requesetSendTransactionResponse: {
    transaction: SendTransactionResponse | null;
    message: string;
    // Set when the send failed because the chosen inputs require lustration
    // (publishing their amount and owning address); the Send page prompts and
    // retries just-in-time.
    requiresLustration?: boolean;
    /** Whether it was another try of a payment that didn't go through. */
    again?: boolean;
  };
}

export interface ContactState {
  loadingContacts: boolean;
  // False until a fetch settles: separates "not loaded yet" from "loaded but empty".
  contactsLoaded: boolean;
  contacts: Contact[];
}
