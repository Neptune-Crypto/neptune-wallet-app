import { Text, Tooltip } from "@mantine/core";
import { useState } from "react";

interface CutTextProps {
  text: string;
  fz?: number;
  fw?: number;
}

// A name or someone else's text on one line: cut short visibly, isolated so its
// writing direction cannot reorder what is around it, and in full in a tooltip
// when cut.
export default function CutText({ text, fz, fw }: CutTextProps) {
  const [cut, setCut] = useState(false);
  return (
    <Tooltip
      label={text}
      disabled={!cut}
      position="top-start"
      multiline
      maw={360}
      style={{ overflowWrap: "anywhere" }}
      events={{ hover: true, focus: false, touch: false }}
    >
      <Text
        component="bdi"
        fz={fz}
        fw={fw}
        truncate
        style={{ minWidth: 0 }}
        onMouseEnter={(event) =>
          setCut(event.currentTarget.scrollWidth > event.currentTarget.clientWidth)
        }
      >
        {text}
      </Text>
    </Tooltip>
  );
}
