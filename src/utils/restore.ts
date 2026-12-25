/** How far a fast restore is. The total grows as scanned blocks name more blocks. */
export interface RestoreProgress {
  scanned: number;
  total: number;
}

/** Why a fast restore ended early, or why blocks are scanned again after one. */
export type RestoreNotice =
  | { kind: "no_index" }
  | { kind: "capped" }
  | { kind: "missed_spend"; height: number }
  | { kind: "index_behind" }
  | { kind: "failing" };

const count = (n: number) => n.toLocaleString("en-US");

/** The block a fast restore is scanning, among those it knows it has to scan. */
export function restoreLine(progress: RestoreProgress): string {
  const current = Math.min(progress.scanned + 1, progress.total);
  return `Block ${count(current)} of ${count(progress.total)}`;
}

/** What to tell the user about a fast restore that did not go as chosen. */
export function restoreNoticeText(notice: RestoreNotice): { title: string; message: string } {
  switch (notice.kind) {
    case "no_index":
      return {
        title: "Fast scan not available",
        message:
          "This node keeps no coin index, so the account is scanned block by block instead. That takes longer and finds the same coins.",
      };
    case "capped":
      return {
        title: "Fast scan stopped",
        message:
          "One of this account's addresses has payments in more blocks than the node's coin index lists. The rest is scanned block by block, so nothing is missed.",
      };
    case "index_behind":
      return {
        title: "Fast scan not available",
        message:
          "This node's coin index is not up to date yet, so the account is scanned block by block instead. That takes longer and finds the same coins.",
      };
    case "failing":
      return {
        title: "Fast scan stopped",
        message:
          "The fast scan kept failing on this node. The rest is scanned block by block, so nothing is missed.",
      };
    case "missed_spend":
      return {
        title: "Scanning again",
        message: `The node's coin index left out a spend. Every block from ${count(
          notice.height
        )} on is scanned again, so the balance comes out right.`,
      };
  }
}
