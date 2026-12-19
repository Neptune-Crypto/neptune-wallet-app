import { ActionIcon, CopyButton, Tooltip } from "@mantine/core";
import { IconCopy } from "@tabler/icons-react";

export default function CopyedIcon({
  value,
  size = 18,
  tooltipLable = "Copy value",
}: {
  value: string;
  size?: number;
  tooltipLable?: string;
}) {
  // The tooltip says "Copied", as a labelled copy button does. The icon keeps
  // its shape: a checkmark would change its footprint and shift right-aligned
  // text beside it (e.g. addresses in a confirm modal).
  return (
    <CopyButton value={value} timeout={2000}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? "Copied" : tooltipLable}>
          {/* A real button so the copy action is keyboard-focusable and labelled. */}
          <ActionIcon
            variant="subtle"
            color="gray"
            size={size + 6}
            aria-label={tooltipLable}
            onClick={(e) => {
              // Copying must never also trigger a click-to-act ancestor (e.g. the
              // accounts table row, where a row click switches the active account).
              e.stopPropagation();
              copy();
            }}
          >
            <IconCopy size={size} />
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}
