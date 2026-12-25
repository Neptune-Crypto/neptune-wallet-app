import { resetToHeight } from "@/commands/wallet";
import DialogFooter from "@/components/dialog-footer";
import ScanMethodField, { FAST_SHARES } from "@/components/scan-method-field";
import StartBlockField, { SCAN_FROM_START, ScanFrom } from "@/components/start-block-field";
import { useLatestBlock } from "@/store/sync/hooks";
import { notify } from "@/utils/notify";
import { steadyDialog } from "@/utils/steady-dialog";
import { Button, FocusTrap, Modal, Text } from "@mantine/core";
import { IconCheck, IconEraser, IconEye, IconRefresh } from "@tabler/icons-react";
import { ReactNode, useEffect, useId, useState } from "react";

const lines = (text: string[]) => text.map((line) => <div key={line}>{line}</div>);

/** A row of the summary: amber when it names a cost. */
function Outcome({
  icon,
  name,
  warning = false,
  children,
}: {
  icon: ReactNode;
  name: string;
  warning?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="outcome-row" data-tone={warning ? "warning" : undefined}>
      <span className="icon-disc" data-tone={warning ? "pending" : undefined} aria-hidden="true">
        {icon}
      </span>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function ResyncModal({
  opened,
  close,
  account,
}: {
  opened: boolean;
  close: () => void;
  /** The active account's name. */
  account?: string;
}) {
  const [from, setFrom] = useState<ScanFrom>(SCAN_FROM_START);
  const [height, setHeight] = useState<number | null>(0);
  const [fast, setFast] = useState(false);
  const [loading, setLoading] = useState(false);
  const latestBlock = useLatestBlock();
  const outcome = useId();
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
      {...steadyDialog(600)}
    >
      <FocusTrap.InitialFocus />
      <Text mb={16}>
        Use this when{" "}
        {account ? <span style={{ fontWeight: 600 }}>{account}</span> : "the active account"}'s
        balance or history looks wrong or incomplete.
      </Text>
      <StartBlockField
        label="Scan from"
        from={from}
        height={height}
        quiet
        latestBlock={latestBlock}
        onChange={(nextFrom, nextHeight) => {
          setFrom(nextFrom);
          setHeight(nextHeight);
        }}
      />
      <div style={{ marginTop: 16 }}>
        <ScanMethodField fast={fast} onChange={setFast} describedBy={outcome} />
      </div>
      <dl id={outcome} className="outcome" style={{ marginTop: 16 }} aria-live="polite">
        <Outcome icon={<IconCheck size={15} />} name="Kept">
          Your coins, contacts and address labels.
        </Outcome>
        <Outcome icon={<IconRefresh size={15} />} name="Rebuilt">
          Balance and history, as the blocks are checked again.
        </Outcome>
        <Outcome icon={<IconEraser size={15} />} name="Lost" warning={fast}>
          {fast
            ? lines([
                "Nothing, unless you have mined to this account.",
                "Proof-of-work (guesser) rewards need a Full rescan.",
              ])
            : "Nothing."}
        </Outcome>
        {fast && (
          <Outcome icon={<IconEye size={15} />} name="Shared" warning>
            {lines(FAST_SHARES)}
          </Outcome>
        )}
      </dl>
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
