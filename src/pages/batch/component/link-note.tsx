import CutText from "@/components/cut-text";
import { formatAmount } from "@/utils/format";
import { Box, Button, Flex, Text } from "@mantine/core";
import { IconLink } from "@tabler/icons-react";

/** What a payment link said about the recipient it filled in. */
export interface LinkNote {
  address: string;
  amount: string | null;
  label: string | null;
  message: string | null;
}

// Wide enough for the longest caption, so the values do not move when the
// amount line comes and goes.
const CAPTIONS = "minmax(8.8em, max-content) minmax(0, 1fr)";

function Row({ caption, text, after }: { caption: string; text: string; after?: string }) {
  return (
    <>
      <Text fz={13} c="var(--ink-2)">
        {caption}
      </Text>
      <Flex gap={6} align="baseline" style={{ minWidth: 0 }}>
        <CutText text={text} fz={13} />
        {after && (
          <Text fz={13} c="var(--ink-2)" style={{ flex: "none" }}>
            {after}
          </Text>
        )}
      </Flex>
    </>
  );
}

const amountChanged = (note: LinkNote, amount: string) =>
  note.amount !== null && Number(amount || 0) !== Number(note.amount);

/** The name, note and, when it was changed, amount a link carried. */
function LinkRows({ note, amount }: { note: LinkNote; amount: string }) {
  return (
    <Box style={{ display: "grid", gridTemplateColumns: CAPTIONS, columnGap: 10, minWidth: 0 }}>
      {note.label && <Row caption="Name in the link:" text={note.label} after="(not verified)" />}
      {note.message && <Row caption="Note in the link:" text={note.message} />}
      {amountChanged(note, amount) && (
        <Row caption="Amount in the link:" text={`${formatAmount(note.amount ?? "0")} NPT`} />
      )}
    </Box>
  );
}

/** Under a recipient filled in from a link: what the link carried. */
export function LinkStrip({
  note,
  amount,
  onAddContact,
}: {
  note: LinkNote;
  /** The amount entered now. */
  amount: string;
  /** Absent when the address is a contact already. */
  onAddContact?: () => void;
}) {
  const changed = amountChanged(note, amount);
  if (!note.label && !note.message && !changed) return null;
  return (
    <div
      className="note"
      data-tone={changed ? "warning" : undefined}
      style={{ alignItems: "center", marginTop: 2, marginBottom: 6 }}
    >
      <IconLink size={18} />
      <Box style={{ flex: 1, minWidth: 0 }}>
        <LinkRows note={note} amount={amount} />
      </Box>
      {note.label && onAddContact && (
        <Button size="compact-xs" variant="subtle" style={{ flex: "none" }} onClick={onAddContact}>
          Add to contacts
        </Button>
      )}
    </div>
  );
}

/** The review's lines under a recipient filled in from a link, as on the form. */
export function LinkReviewLine({ note, amount }: { note: LinkNote; amount: string }) {
  return <LinkRows note={note} amount={amount} />;
}
