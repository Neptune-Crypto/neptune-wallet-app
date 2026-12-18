import { EXPLORER_OUTPUT_URL } from "@/constant";
import { OutputInfo, SendInputItem } from "@/utils/api/types";
import { bigNumberPlusToString } from "@/utils/common";
import { buildOutputGroups, normalizeOutput } from "@/utils/tx-output";
import { ActionIcon, Box, Flex, Text, Tooltip } from "@mantine/core";
import { IconArrowBackUp, IconArrowUpRight, IconExternalLink } from "@tabler/icons-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ReactNode } from "react";
import Amount from "./amount";
import CopyedIcon from "./copyed-icon";
import MonoText from "./mono-text";

function OutputLine({ commitment, amount }: { commitment: string; amount?: string }) {
  return (
    <Flex gap={6} align="center">
      <Text fz={13} c="var(--ink-2)">
        Output
      </Text>
      <MonoText value={commitment} copy={false} c="var(--ink-2)" chars={8} />
      <Tooltip label="View on explorer">
        <ActionIcon
          size={22}
          aria-label="View output on block explorer"
          onClick={() => openUrl(`${EXPLORER_OUTPUT_URL}${commitment}`)}
        >
          <IconExternalLink size={16} />
        </ActionIcon>
      </Tooltip>
      <CopyedIcon size={16} value={commitment} tooltipLable="Copy output commitment" />
      {amount && (
        <Text fz={13} c="var(--ink-2)" ml="auto">
          <Amount value={amount} unit />
        </Text>
      )}
    </Flex>
  );
}

/** A destination (recipient or change) on the left, its total on the right, its outputs below. */
function OutputRow({
  first,
  icon,
  label,
  amount,
  children,
}: {
  first: boolean;
  icon: ReactNode;
  label: ReactNode;
  amount?: string;
  children?: ReactNode;
}) {
  return (
    <Flex
      gap={10}
      align="flex-start"
      py={10}
      style={first ? undefined : { borderTop: "1px solid var(--line-2)" }}
    >
      <Box pt={3} style={{ flex: "none" }}>
        {icon}
      </Box>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Flex gap={8} align="center">
          {label}
          {amount && (
            <Text fz={13} c="var(--ink-2)" ml="auto" style={{ flexShrink: 0 }}>
              <Amount value={amount} unit />
            </Text>
          )}
        </Flex>
        {children}
      </Box>
    </Flex>
  );
}

const TO_ICON = <IconArrowUpRight size={14} color="var(--accent)" />;

export default function TxOutputs({
  outputs,
  batchOutput,
}: {
  outputs: (OutputInfo | string)[];
  batchOutput?: SendInputItem[];
}) {
  const groups = buildOutputGroups(outputs);

  if (groups) {
    return (
      <div>
        {groups.map((group, index) => {
          const total = group.items.every((item) => item.amount)
            ? group.items.reduce((sum, item) => bigNumberPlusToString(sum, item.amount ?? "0"), "0")
            : undefined;
          // Each output shows its own amount only when there is more than one.
          const several = group.items.length > 1;
          return (
            <OutputRow
              key={group.key}
              first={index === 0}
              icon={group.isChange ? <IconArrowBackUp size={14} color="var(--ink-3)" /> : TO_ICON}
              label={
                group.isChange ? (
                  <>
                    <Text fw={560}>Change</Text>
                    <Text c="var(--ink-2)">back to your account</Text>
                  </>
                ) : (
                  <>
                    <Text fw={560}>To</Text>
                    {group.address ? (
                      <MonoText value={group.address} copyLabel="Copy address" />
                    ) : (
                      <Text c="var(--ink-2)">recipient</Text>
                    )}
                  </>
                )
              }
              amount={total}
            >
              {group.items.map((item, itemIndex) => (
                <OutputLine
                  key={itemIndex}
                  commitment={item.commitment}
                  amount={several ? item.amount : undefined}
                />
              ))}
            </OutputRow>
          );
        })}
      </div>
    );
  }

  // Older records say nothing about which output went where: the recipients as
  // entered, then the outputs.
  const commitments = (outputs ?? []).map(normalizeOutput);
  return (
    <div>
      {batchOutput?.map((recipient, index) => (
        <OutputRow
          key={`to-${index}`}
          first={index === 0}
          icon={TO_ICON}
          label={
            <>
              <Text fw={560}>To</Text>
              <MonoText value={recipient.toAddress} copyLabel="Copy address" />
            </>
          }
          amount={recipient.amount}
        />
      ))}
      {commitments.length > 0 && (
        <Box
          py={10}
          style={batchOutput?.length ? { borderTop: "1px solid var(--line-2)" } : undefined}
        >
          {commitments.map((output, index) => (
            <OutputLine key={`out-${index}`} commitment={output.commitment} />
          ))}
        </Box>
      )}
    </div>
  );
}
