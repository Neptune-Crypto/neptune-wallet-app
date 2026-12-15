import { resetToHeight } from "@/commands/wallet";
import DialogFooter from "@/components/dialog-footer";
import { useLatestBlock } from "@/store/sync/hooks";
import { notify } from "@/utils/notify";
import { Button, FocusTrap, Modal, NumberInput, Text } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { useEffect, useState } from "react";

export default function ResyncModal({ opened, close }: { opened: boolean; close: () => void }) {
  const [height, setHeight] = useState("0");
  const [loading, setLoading] = useState(false);
  const latestBlock = useLatestBlock();
  // The backend rejects this too; checking here gives an inline error instead
  // of a failed rescan. Skipped while the tip is unknown (0).
  const aboveTip = latestBlock > 0 && Number(height) > latestBlock;

  useEffect(() => {
    setHeight("0");
    setLoading(false);
  }, [opened]);

  async function resyncHeight() {
    setLoading(true);
    try {
      await resetToHeight(Number(height));
      // The rollback is done; the forward scan continues in the background
      // (progress shows on the sidebar sync card).
      notify.success(
        `Scanning the chain again from block ${Number(height).toLocaleString("en-US")}.`,
        "Rescan started"
      );
      close();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't start the rescan", { sticky: true });
    }
    setLoading(false);
  }
  return (
    <Modal opened={opened} onClose={close} title="Rescan the blockchain">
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
      <NumberInput
        label="Start from block"
        description="A block at or before the account's first transaction. 0 scans the whole chain: slowest, and always complete."
        placeholder="Block height"
        thousandSeparator=","
        rightSection={null}
        value={height}
        allowDecimal={false}
        allowNegative={false}
        hideControls
        onChange={(value) => setHeight(value.toString())}
        min={0}
        max={latestBlock > 0 ? latestBlock : undefined}
        error={
          aboveTip ? `Above the newest block (${latestBlock.toLocaleString("en-US")})` : undefined
        }
      />
      <div className="note" style={{ marginTop: 14 }}>
        <IconInfoCircle size={18} />
        <span>Your coins are never affected. Only this app's local view is rebuilt.</span>
      </div>
      <DialogFooter>
        <Button variant="default" onClick={close}>
          Cancel
        </Button>
        <Button loading={loading} disabled={!height || aboveTip} onClick={() => resyncHeight()}>
          Rescan
        </Button>
      </DialogFooter>
    </Modal>
  );
}
