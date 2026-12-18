import { Tooltip, UnstyledButton } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { useId } from "react";

interface InfoHintProps {
  /** What the hint is about. The button is named "About <topic>". */
  topic: string;
  hint: string;
}

/**
 * An info icon with a hint. The hint opens on hover and on keyboard focus,
 * and screen readers read it as the button's description.
 */
export default function InfoHint({ topic, hint }: InfoHintProps) {
  const id = useId();
  return (
    <Tooltip
      label={hint}
      multiline
      w={280}
      position="top"
      events={{ hover: true, focus: true, touch: false }}
    >
      {/* The tooltip sets aria-describedby on its own target, blank while
          closed, so the button and its description sit inside it. */}
      <span className="info-hint">
        <UnstyledButton aria-label={`About ${topic}`} aria-describedby={id}>
          <IconInfoCircle size={14} />
        </UnstyledButton>
        <span id={id} hidden>
          {hint}
        </span>
      </span>
    </Tooltip>
  );
}
