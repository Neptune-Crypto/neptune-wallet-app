import { Text, Tooltip, UnstyledButton } from "@mantine/core";
import { IconPencil } from "@tabler/icons-react";
import { SyntheticEvent, useState } from "react";

interface NameButtonProps {
  name?: string | null;
  /** Shown in its place when there is no name, such as "Add label". */
  empty?: string;
  /** Read after the name by screen readers, such as "edit label". */
  editLabel: string;
  /** Let a long name wrap instead of cutting it to one line. */
  wrap?: boolean;
  onEdit: () => void;
}

// A name that edits on click, its pencil saying so. A tooltip shows a name in
// full when its column cuts it short.
export default function NameButton({ name, empty, editLabel, wrap, onEdit }: NameButtonProps) {
  const [cut, setCut] = useState(false);
  const measure = (event: SyntheticEvent<HTMLElement>) => {
    const text = event.currentTarget.firstElementChild;
    setCut(!wrap && !!text && text.scrollWidth > text.clientWidth);
  };
  const pencil = <IconPencil size={14} aria-hidden />;
  // The pencil stays with the last word, never alone on a line.
  const lastWord = name ? name.lastIndexOf(" ") + 1 : 0;
  return (
    <Tooltip
      label={name}
      disabled={!name || !cut}
      position="top-start"
      events={{ hover: true, focus: true, touch: false }}
    >
      <UnstyledButton
        className="label-edit"
        data-wrap={wrap || undefined}
        aria-label={name ? `${name}, ${editLabel}` : undefined}
        onClick={onEdit}
        onMouseEnter={measure}
        onFocus={measure}
      >
        {wrap && name ? (
          <Text span fw={560}>
            {name.slice(0, lastWord)}
            <span className="label-edit-end">
              {name.slice(lastWord)}
              {pencil}
            </span>
          </Text>
        ) : (
          <>
            <Text
              fw={560}
              fz={name ? undefined : 13}
              c={name ? undefined : "var(--accent)"}
              truncate="end"
            >
              {name || empty}
            </Text>
            {name && pencil}
          </>
        )}
      </UnstyledButton>
    </Tooltip>
  );
}
