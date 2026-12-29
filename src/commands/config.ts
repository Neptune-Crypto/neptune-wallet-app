import { BlockCacheFile } from "@/store/types";
import { NptPrice } from "@/utils/fiat";
import { invoke } from "@tauri-apps/api/core";
export async function get_network(): Promise<string> {
  return await invoke("get_network", {});
}

/** Current network's target block interval in milliseconds (differs per network). */
export async function get_block_interval_ms(): Promise<number> {
  return await invoke("get_block_interval", {});
}

export async function set_network(network: string) {
  return await invoke("set_network", { network: network });
}

export async function get_rest_url(): Promise<string> {
  return await invoke("get_remote_rest", {});
}

export async function set_rest_url(rest_url: string) {
  return await invoke("set_remote_rest", { rest: rest_url });
}

export async function set_disk_cache(enable: boolean) {
  await invoke("set_disk_cache", { enabled: enable });
}

export async function get_disk_cache(): Promise<boolean> {
  return await invoke("get_disk_cache", {});
}

/** The idle auto-lock timeout, in minutes; 0 means never. */
export async function get_auto_lock_minutes(): Promise<number> {
  return await invoke("get_auto_lock_minutes", {});
}

export async function set_auto_lock_minutes(minutes: number) {
  await invoke("set_auto_lock_minutes", { minutes });
}

export interface FiatSetting {
  /** The currency amounts are also shown in, null while fiat values are off. */
  currency: string | null;
  choices: string[];
}

export async function get_fiat_setting(): Promise<FiatSetting> {
  return await invoke("get_fiat_setting", {});
}

/** Null turns fiat values off. */
export async function set_fiat_currency(currency: string | null) {
  await invoke("set_fiat_currency", { currency });
}

/** Null while fiat values are off, or before a price could be read. */
export async function npt_price(): Promise<NptPrice | null> {
  return await invoke("npt_price", {});
}

export async function get_list_cache(): Promise<BlockCacheFile[]> {
  return await invoke("list_cache", {});
}
export async function delete_cache(paths: string[]) {
  await invoke("delete_cache", { paths });
}
