import InfoHint from "@/components/info-hint";
import { Group, Text } from "@mantine/core";
import { ReactNode } from "react";
import classes from "../settings.module.css";

interface Props {
  icon: ReactNode;
  label: string;
  /** Said by an info icon after the label. */
  hint?: string;
  description?: ReactNode;
  /** The row's controls: labelled buttons, a select or a switch. */
  children?: ReactNode;
}

// One setting: what it is on the left, its control on the right.
export default function BaseItem({ icon, label, hint, description, children }: Props) {
  return (
    <div className={classes.item}>
      <div className="icon-disc">{icon}</div>
      <div className={classes.text}>
        <Group gap={5} wrap="nowrap">
          <Text fw={560}>{label}</Text>
          {hint && <InfoHint topic={label} hint={hint} />}
        </Group>
        {description && (
          <Text fz={13} c="var(--ink-2)" style={{ overflowWrap: "anywhere" }}>
            {description}
          </Text>
        )}
      </div>
      <div className={classes.actions}>{children}</div>
    </div>
  );
}
