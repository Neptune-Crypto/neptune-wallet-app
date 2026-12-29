import { invoke } from "@tauri-apps/api/core";

/** `details` adds the Debug and Trace lines. */
export async function get_logs(details: boolean): Promise<string[]> {
  return await invoke("get_logs", { details });
}

export async function clear_logs() {
  await invoke("clear_logs", {});
}

export async function log(level: string, message: string) {
  await invoke("log", { level: level, message: message });
}
