import { Text, Tooltip, UnstyledButton } from "@mantine/core";
import { IconPencil } from "@tabler/icons-react";
import { SyntheticEvent, useState } from "react";

interface NameButtonProps {
  name?: string | null;
  /** Shown in its place when there is no name, such as "Add label". */
  empty?: string;
  /** Read after the name by screen readers, such as "edit label". */
  editLabel: string;
  onEdit: () => void;
}

// A name that edits on click, its pencil saying so. A tooltip shows a name in
// full when its column cuts it short.
export default function NameButton({ name, empty, editLabel, onEdit }: NameButtonProps) {
  const [cut, setCut] = useState(false);
  const measure = (event: SyntheticEvent<HTMLElement>) => {
    const text = event.currentTarget.firstElementChild;
    setCut(!!text && text.scrollWidth > text.clientWidth);
  };
  return (
    <Tooltip
      label={name}
      disabled={!name || !cut}
      position="top-start"
      multiline
      maw={360}
      style={{ overflowWrap: "anywhere" }}
      events={{ hover: true, focus: true, touch: false }}
    >
      <UnstyledButton
        className="label-edit"
        aria-label={name ? `${name}, ${editLabel}` : undefined}
        onClick={onEdit}
        onMouseEnter={measure}
        onFocus={measure}
      >
        <Text
          fw={560}
          fz={name ? undefined : 13}
          c={name ? undefined : "var(--accent)"}
          truncate="end"
        >
          {name || empty}
        </Text>
        {name && <IconPencil size={14} aria-hidden />}
      </UnstyledButton>
    </Tooltip>
  );
}
