import { importIncomingRandomness } from "@/commands/wallet";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { amountsHidden } from "./hide-amounts";
import { notify } from "./notify";

export interface IncomingUtxoRecoveryData {
  utxo: any;
  sender_randomness: string;
  receiver_preimage: string;
  aocl_index: number;
}

export async function handleImportRandomness(): Promise<void> {
  try {
    // 1. Open Tauri file dialog
    const selectedPath = await open({
      multiple: false,
      filters: [
        {
          name: "Neptune randomness file",
          extensions: ["dat"],
        },
      ],
    });

    if (!selectedPath || Array.isArray(selectedPath)) {
      // User canceled the dialog
      return;
    }

    // 2. Read the file contents
    const fileContents = await readTextFile(selectedPath);

    // 3. Parse the JSON Lines (JSONL) data
    let parsedData: IncomingUtxoRecoveryData[];
    try {
      parsedData = fileContents
        .split(/\r?\n/)
        .filter((line) => line.trim() !== "") // Ignore empty lines (prevents JSON syntax errors)
        .map((line) => JSON.parse(line));
    } catch {
      // The parser's own message quotes the file, and would end up in the log.
      throw new Error("The file does not hold randomness that the wallet can read.");
    }

    // 4. Pass the data Rust backend for processing
    const recoveredAmountStr = await importIncomingRandomness(parsedData);
    const recoveredAmount = Number(recoveredAmountStr);

    if (recoveredAmount > 0) {
      // Success Notification (Positive Amount)
      const recovered = amountsHidden() ? "" : ` Recovered amount: ${recoveredAmountStr} NPT.`;
      const records = `${parsedData.length} record${parsedData.length === 1 ? "" : "s"}`;
      notify.success(`Imported ${records}.${recovered}`, "Randomness imported");
    } else {
      // Warning Notification (Zero Amount)
      notify.info(
        "Did not manage to recover any funds. Check Settings > Logs for details.",
        "No funds recovered"
      );
    }
  } catch (error: any) {
    // Error Notification
    notify.error(error, "Check Settings > Logs for details.", "Couldn't import randomness", {
      sticky: true,
    });
  }
}
