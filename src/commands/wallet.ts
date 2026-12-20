import {
  AddressBalances,
  AddressRecord,
  NeptuneKeyType,
  WatchOnlyAddressRecord,
  WatchOnlyKeyType,
} from "@/utils/api/types";
import { IncomingUtxoRecoveryData } from "@/utils/import-wallet-randomness";
import { invoke } from "@tauri-apps/api/core";

export interface WalletData {
  id: number;
  name: string;
  address: string;
  balance: string;
}
export async function addWallet(
  name: String,
  mnemonic: String,
  num_keys: number,
  start_height: number,
  is_new: boolean,
  // Restore through the node's coin index. An import only.
  fast_restore: boolean = false
): Promise<number> {
  return await invoke("add_wallet", {
    name: name,
    mnemonic: mnemonic,
    numKeys: num_keys,
    startHeight: start_height,
    isNew: is_new,
    fastRestore: fast_restore,
  });
}
export async function setCurrentWallet(id: number) {
  await invoke("set_wallet_id", { id });
}
export async function getCurrentWallet(): Promise<number> {
  return await invoke("get_wallet_id", {});
}

export async function getWallets(): Promise<WalletData[]> {
  return await invoke("get_wallets", {});
}

export async function removeWallet(id: number) {
  await invoke("remove_wallet", { id });
}

export async function renameWallet(id: number, name: string) {
  await invoke("rename_wallet", { id, name });
}

export async function getWalletAddress(index: number): Promise<string> {
  return await invoke("wallet_address", { index: index });
}
export async function ExportWallet(password: string, id: number): Promise<string[]> {
  return await invoke("export_wallet", { password, id });
}

/** The first block mined at or after a time, in Unix milliseconds. */
export async function blockHeightAt(millis: number): Promise<number> {
  return await invoke("block_height_at", { millis });
}

/** Whether the backend is creating or broadcasting a transaction right now. */
export async function sendInProgress(): Promise<boolean> {
  return await invoke("send_in_progress");
}

export async function resetToHeight(height: number, fast: boolean): Promise<string[]> {
  return await invoke("reset_to_height", { height, fast });
}

export async function importIncomingRandomness(
  payload: IncomingUtxoRecoveryData[]
): Promise<string> {
  return await invoke("import_incoming_randomness", { payload });
}

export async function knownAddresses(keyType: NeptuneKeyType): Promise<AddressRecord[]> {
  return await invoke<AddressRecord[]>("known_addresses", { keyType });
}

export async function addressBalances(): Promise<AddressBalances> {
  return await invoke<AddressBalances>("address_balances", {});
}

// A null or blank label clears it.
export async function setAddressLabel(
  keyType: NeptuneKeyType,
  keyIndex: number,
  label: string | null
): Promise<void> {
  await invoke("set_address_label", { keyType, keyIndex, label });
}

export async function generateNewAddress(keyType: NeptuneKeyType): Promise<AddressRecord> {
  return await invoke<AddressRecord>("generate_new_address", { keyType });
}

export async function addWatchOnlyAddress(
  keyType: WatchOnlyKeyType,
  address: string,
  name: string,
  preimage?: string
): Promise<WatchOnlyAddressRecord> {
  return await invoke<WatchOnlyAddressRecord>("add_watch_only_address", {
    keyType,
    address,
    preimage: preimage && preimage.trim() !== "" ? preimage.trim() : null,
    name: name.trim(),
  });
}

export async function knownWatchOnlyAddresses(): Promise<WatchOnlyAddressRecord[]> {
  return await invoke<WatchOnlyAddressRecord[]>("known_watch_only_addresses", {});
}

export async function removeWatchOnlyAddress(id: number): Promise<void> {
  await invoke("remove_watch_only_address", { id });
}

export async function renameWatchOnlyAddress(id: number, name: string): Promise<void> {
  await invoke("rename_watch_only_address", { id, name: name.trim() });
}

export interface AddressValidation {
  valid: boolean;
  keyType?: string;
  error?: string;
}

// Parses the address with the exact backend parser the send path uses, so
// forms can flag a typo inline.
export async function validateAddress(address: string): Promise<AddressValidation> {
  return await invoke("validate_address", { address });
}
