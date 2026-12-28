export interface SendTransactionParam {
  outputs: Output[];
  fee: string;
  inputs: number[];
  accept_lustrations: boolean;
  /** The id of the dropped payment that this is another try of. */
  replaces?: string;
  password?: string;
}

// One on-chain output of a sent transaction. `is_change` marks outputs that
// return funds to this wallet (change / self-send), so the UI can tell them
// apart from the recipient output(s). Fields beyond `commitment` are optional
// because records written before this existed stored only the commitment hex.
export interface OutputInfo {
  commitment: string;
  amount?: string;
  is_change?: boolean;
  // Recipient address (bech32m) this output pays; absent for change outputs
  // and for legacy records that stored only the commitment.
  address?: string;
}

export interface SendTransactionResponse {
  txid: string;
  outputs: OutputInfo[];
}

export interface Output {
  address: string;
  amount: string;
}

export interface WalletBalanceData {
  spendable_balance: string;
  held: string;
  total_balance: string;
}

export interface WalletBalanceResponse extends WalletBalanceData {
  wallet_id: number;
}

// Matches the Rust SentPayment struct.
export interface SentPayment {
  tx_id: string;
  status: "Pending" | "Dropped" | "Expired";
  /** When nodes drop it, or did. */
  drops_at: number;
  /** When it gets too old for any block, or did. */
  expires_at: number;
  /** How many coins it spends, and what they are worth. */
  coins: number;
  coins_amount: string;
  sent_again: boolean;
  can_free: boolean;
}

export interface SentPayments {
  payments: SentPayment[];
  wallet_id: number;
}

export interface HistoryData {
  amount: string;
  timestamp: number;
  height: number;
  index: number;
  release_date: any;
  txid: string;
  received_on?: ReceivedOn | null;
  /** When the wallet saw the coin's payment, if that was before a block had it. */
  detected_at?: number | null;
}

// Matches the Rust IncomingPayment struct.
export interface IncomingPayment {
  id: string;
  amount: string;
  received_on: ReceivedOn | null;
  detected_at: number;
  /** No block took it, and the node no longer has it. */
  dropped: boolean;
  block: { height: number; timestamp: number } | null;
}

export interface IncomingPayments {
  payments: IncomingPayment[];
  wallet_id: number;
  /** Whether the node shows its mempool; null until that is known. */
  mempool_shown: boolean | null;
}

// Matches the Rust ReceivedOn struct.
export interface ReceivedOn {
  key_type: NeptuneKeyType;
  key_index: number;
  label?: string | null;
}

export interface SendInputItem {
  index: number;
  toAddress: string;
  amount: string;
}

// Match the exact PascalCase names of the Rust enum variants
// Does not include symmetric addresses since they cannot be securely displayed.
export type NeptuneKeyType = "Generation" | "ViewingAddress" | "EcHybrid";

// Matches the Rust AddressRecord struct
export interface AddressRecord {
  key_index: number;
  address: string;
  address_short_form: string;
  label?: string | null;
}

// Matches the Rust AddressTotals struct. Amounts are lossless display strings.
export interface AddressTotals {
  received: string;
  unspent: string;
  locked: string;
  utxo_count: number;
  // Latest block that confirmed one of the UTXOs; null without UTXOs.
  last_received_height: number | null;
  // That block's timestamp in milliseconds.
  last_received_timestamp: number | null;
}

// Matches the Rust AddressBalance struct (totals are flattened in).
export interface AddressBalance extends AddressTotals {
  key_type: NeptuneKeyType;
  key_index: number;
}

// Matches the Rust AddressBalances struct
export interface AddressBalances {
  by_key: AddressBalance[];
  // Symmetric keys: change, and anything else paid to one.
  internal: AddressTotals;
  // UTXOs that match no known key.
  unattributed: AddressTotals;
}

// The names the backend's `WatchOnlyKey::parse` accepts.
export type WatchOnlyKeyType = "ViewingAddress" | "EcHybrid" | "Generation";

// Matches the Rust WatchOnlyAddressRecord struct
export interface WatchOnlyAddressRecord {
  id: number;
  key_type: string;
  address: string;
  address_short_form: string;
  name: string;
  // True when a receiver preimage was imported, so balance/available are meaningful.
  tracks_balance: boolean;
  total_received: string;
  // Present only when tracks_balance is true.
  balance?: string;
  available?: string;
  // Amount still time-locked, and the earliest upcoming unlock among those
  // coins. A time-locked UTXO cannot have been spent yet, so these need no
  // receiver preimage to populate. Timestamp serializes as epoch millis.
  locked: string;
  next_release_date?: number;
}

export interface CoinsNeeded {
  coins: number;
  /** The most coins a send should take. */
  limit: number;
  /** The highest total, fee included, that `limit` coins cover. */
  limit_total: string;
}
