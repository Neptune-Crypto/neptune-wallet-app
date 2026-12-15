import { Collapse, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconChevronRight } from "@tabler/icons-react";
import { ReactNode } from "react";

/** A section that starts folded, for what most people never need to open. */
export default function Disclosure({
  label,
  summary,
  forceOpen = false,
  children,
}: {
  label: string;
  /** Shown beside the label while folded: what is inside, in a few words. */
  summary?: ReactNode;
  /** Keeps the section open, for content that needs attention. */
  forceOpen?: boolean;
  children: ReactNode;
}) {
  const [expanded, { toggle }] = useDisclosure(false);
  const open = expanded || forceOpen;
  return (
    <div>
      <UnstyledButton
        onClick={toggle}
        aria-expanded={open}
        style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 0" }}
      >
        <IconChevronRight
          size={16}
          style={{
            flex: "none",
            transform: open ? "rotate(90deg)" : undefined,
            transition: "transform 150ms ease",
          }}
        />
        <Text span fw={560}>
          {label}
        </Text>
        {!open && summary && (
          <Text span fz={13} c="var(--ink-2)" ml={6}>
            {summary}
          </Text>
        )}
      </UnstyledButton>
      <Collapse in={open}>{children}</Collapse>
    </div>
  );
}
