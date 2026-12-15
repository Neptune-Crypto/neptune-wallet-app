import { Text } from "@mantine/core";
import { ReactNode } from "react";
import classes from "../settings.module.css";

interface Props {
  icon: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  /** The row's controls: labelled buttons, a select or a switch. */
  children?: ReactNode;
}

// One setting: what it is on the left, its control on the right.
export default function BaseItem({ icon, label, description, children }: Props) {
  return (
    <div className={classes.item}>
      <div className="icon-disc">{icon}</div>
      <div className={classes.text}>
        <Text fw={560}>{label}</Text>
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
