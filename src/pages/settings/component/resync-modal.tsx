import { resetToHeight } from "@/commands/wallet";
import DialogFooter from "@/components/dialog-footer";
import ScanMethodField from "@/components/scan-method-field";
import StartBlockField, { SCAN_FROM_START, ScanFrom } from "@/components/start-block-field";
import { useLatestBlock } from "@/store/sync/hooks";
import { notify } from "@/utils/notify";
import { steadyDialog } from "@/utils/steady-dialog";
import { Button, FocusTrap, Modal, Text } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { useEffect, useState } from "react";

export default function ResyncModal({ opened, close }: { opened: boolean; close: () => void }) {
  const [from, setFrom] = useState<ScanFrom>(SCAN_FROM_START);
  const [height, setHeight] = useState<number | null>(0);
  const [fast, setFast] = useState(false);
  const [loading, setLoading] = useState(false);
  const latestBlock = useLatestBlock();
  // The backend rejects this too; checking here keeps Rescan disabled while
  // the field shows why. Skipped while the tip is unknown (0).
  const aboveTip = latestBlock > 0 && (height ?? 0) > latestBlock;

  useEffect(() => {
    setFrom(SCAN_FROM_START);
    setHeight(0);
    setFast(false);
    setLoading(false);
  }, [opened]);

  async function resyncHeight() {
    setLoading(true);
    try {
      await resetToHeight(height ?? 0, fast);
      // The rollback is done; the forward scan continues in the background
      // (progress shows on the sidebar sync card).
      notify.success(
        `Scanning the chain again from block ${(height ?? 0).toLocaleString("en-US")}.`,
        "Rescan started"
      );
      close();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't start rescan", { sticky: true });
    }
    setLoading(false);
  }
  return (
    <Modal
      opened={opened}
      onClose={close}
      title="Rescan the blockchain"
      size={560}
      {...steadyDialog(580)}
    >
      <FocusTrap.InitialFocus />
      <Text mb={10}>
        Use this when the active account's balance or history looks wrong or incomplete: after
        restoring with a start block that was too recent, say, or when a transaction seems to be
        missing.
      </Text>
      <Text mb={14} c="var(--ink-2)">
        The account's local records are rolled back to the block you pick and rebuilt by scanning
        forward again. It can take as long as the first sync.
      </Text>
      <StartBlockField
        label="Scan from"
        from={from}
        height={height}
        fast={fast}
        latestBlock={latestBlock}
        onChange={(nextFrom, nextHeight) => {
          setFrom(nextFrom);
          setHeight(nextHeight);
        }}
      />
      <div style={{ marginTop: 14 }}>
        <ScanMethodField fast={fast} onChange={setFast} />
      </div>
      <div className="note" style={{ marginTop: 14 }}>
        <IconInfoCircle size={18} />
        <span>Your coins are never affected. Only this app's local view is rebuilt.</span>
      </div>
      <DialogFooter>
        <Button variant="default" onClick={close}>
          Cancel
        </Button>
        <Button
          loading={loading}
          disabled={height === null || aboveTip}
          onClick={() => resyncHeight()}
        >
          Rescan
        </Button>
      </DialogFooter>
    </Modal>
  );
}
