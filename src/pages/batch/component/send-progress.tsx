import Amount from "@/components/amount";
import { useAllContacts } from "@/store/contact/hooks";
import { SendInFlight } from "@/store/types";
import { bigNumberPlusToString } from "@/utils/common";
import { openConfirm } from "@/utils/confirm";
import { describeRecipients } from "@/utils/contact-name";
import { formatDuration } from "@/utils/format";
import { useNow } from "@/utils/use-now";
import { Button, Loader, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { IconCheck, IconInfoCircle } from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import classes from "./send.module.css";

// The backend emits six technical steps ("stmi: step N. ..." in spend.rs), but
// five of them are sub-second bookkeeping around one minutes-long proving step.
// Collapse to two phases a non-expert can follow; never show the raw strings.
const PHASES = [
  {
    label: "Creating the transaction",
    description: "Proving privately on this computer. This can take a minute or two.",
  },
  { label: "Broadcasting to the network" },
];

// A proof the node refuses forces a rebuild, sending the panel back to phase 0.
// Say why, or it reads as a stall.
const REBUILD_DESCRIPTION =
  "Several new blocks arrived while your transaction was being proven, so it has to " +
  "be proven again, which restarts the wait.";

const MANY_COINS_DESCRIPTION =
  "Proving privately on this computer. With this many coins, it can take very long.";

function phaseFromStatus(status: string): number {
  const match = status.match(/step (\d+)/);
  const step = match ? Number(match[1]) : 1;
  // Steps 1-4: transaction/proof construction. Steps 5-6: broadcast + bookkeeping.
  return step >= 5 ? 1 : 0;
}

// Takes the place of the form for as long as a send is in flight.
export default function SendProgress({
  status,
  sending,
  onStop,
}: {
  status: string;
  sending: SendInFlight;
  onStop: () => void;
}) {
  const now = useNow();
  const contacts = useAllContacts();
  const current = phaseFromStatus(status);
  const provingDescription = status.includes("rebuild")
    ? REBUILD_DESCRIPTION
    : status.includes("many coins")
      ? MANY_COINS_DESCRIPTION
      : PHASES[0].description;
  const amount = sending.recipients.reduce(
    (sum, item) => bigNumberPlusToString(sum, item.amount || "0"),
    "0"
  );
  const to = describeRecipients(
    contacts,
    sending.recipients.map((item) => item.toAddress)
  );

  // Nothing leaves before the broadcast, so until then a send can be stopped.
  const stoppable = current === 0;
  const question = useRef<string>();
  const closeQuestion = () => {
    if (question.current) modals.close(question.current);
  };
  useEffect(() => {
    if (!stoppable) closeQuestion();
  }, [stoppable]);
  useEffect(() => closeQuestion, []);

  function askStop() {
    question.current = openConfirm({
      title: "Stop this send?",
      children: (
        <Text>
          Nothing has been sent. The proof under way finishes in the background and is then thrown
          away.
        </Text>
      ),
      labels: { confirm: "Stop", cancel: "Keep sending" },
      onClose: () => (question.current = undefined),
      onConfirm: onStop,
    });
  }

  return (
    <div className="panel" style={{ padding: "18px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 22 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Text fz={17} fw={650}>
            Sending <Amount value={amount} unit shown /> to {to}
          </Text>
          <Text fz={13} c="var(--ink-2)">
            Started {formatDuration((now - sending.startedAt) / 1000)} ago
          </Text>
        </div>
        {stoppable && (
          <Button variant="default" size="xs" onClick={askStop}>
            Stop
          </Button>
        )}
      </div>
      <div className={classes.steps}>
        {PHASES.map((phase, index) => {
          const state = index < current ? "done" : index === current ? "active" : "todo";
          const description = index === 0 ? provingDescription : phase.description;
          return (
            <div key={phase.label} className={classes.step} data-state={state}>
              {state === "active" ? (
                <Loader size={28} className={classes.spinner} />
              ) : (
                <div className={classes.bullet}>
                  {state === "done" ? <IconCheck size={15} stroke={3} /> : index + 1}
                </div>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className={classes.stepTitle}>{phase.label}</div>
                {state === "active" && description && (
                  <Text fz={13} c="var(--ink-2)">
                    {description}
                  </Text>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="note">
        <IconInfoCircle size={18} />
        <span>
          Leave the app open until the transaction has been broadcast. You can use the wallet
          meanwhile. After that, it only waits for a block.
        </span>
      </div>
    </div>
  );
}
