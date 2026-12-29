import { blockHeightAt } from "@/commands/wallet";
import { describeError } from "@/utils/error-text";
import { reportError } from "@/utils/report-error";
import { MantineSize, NumberInput, Select, Stack } from "@mantine/core";
import { ReactNode, useRef, useState } from "react";

/** Where a scan starts: "start", "block" (a typed number), or a month as "YYYY-MM". */
export type ScanFrom = string;

export const SCAN_FROM_START: ScanFrom = "start";
const SCAN_FROM_BLOCK: ScanFrom = "block";

// The month of the first block on every network (5 August 2025).
const FIRST_MONTH = Date.UTC(2025, 7, 1);

// A creation month is remembered roughly, so the scan starts this much earlier.
const MARGIN_DAYS = 14;

function monthStart(value: ScanFrom) {
  const [year, month] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, 1);
}

function monthLabel(time: number) {
  return new Date(time).toLocaleString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Months from now back to the first block, newest first. */
function monthOptions() {
  const now = new Date();
  const options = [];
  for (let year = now.getUTCFullYear(), month = now.getUTCMonth(); ; month--) {
    if (month < 0) {
      year--;
      month = 11;
    }
    const time = Date.UTC(year, month, 1);
    if (time < FIRST_MONTH) break;
    options.push({
      value: `${year}-${String(month + 1).padStart(2, "0")}`,
      label: monthLabel(time),
    });
  }
  return options;
}

/** "from …" for a summary line. */
export function describeScanFrom(from: ScanFrom, height: number | null) {
  if (from === SCAN_FROM_START) return "from the start of the chain";
  if (from === SCAN_FROM_BLOCK) return `from block ${(height ?? 0).toLocaleString("en-US")}`;
  return `from ${monthLabel(monthStart(from))}`;
}

/**
 * Picks where a scan starts: a month (from the first block mined two weeks
 * before it), the start of the chain, or a block number. The height is null
 * while the month's block is being found or could not be.
 */
export default function StartBlockField({
  label,
  "aria-label": ariaLabel,
  from,
  height,
  fast = false,
  quiet = false,
  latestBlock,
  onChange,
  size,
}: {
  label: ReactNode;
  /** The field's name, when the label holds more than text. */
  "aria-label"?: string;
  from: ScanFrom;
  height: number | null;
  /** Whether the scan goes through the node's coin index. */
  fast?: boolean;
  /** Leaves out the line about the start of the chain, where the screen says it itself. */
  quiet?: boolean;
  /** The newest block, or 0 while unknown. */
  latestBlock: number;
  onChange: (from: ScanFrom, height: number | null) => void;
  size?: MantineSize;
}) {
  const [error, setError] = useState<string>();
  // Only the latest pick's answer counts when months are changed quickly.
  const lookup = useRef(0);
  const aboveTip = from === SCAN_FROM_BLOCK && latestBlock > 0 && (height ?? 0) > latestBlock;

  async function pick(next: ScanFrom) {
    const id = ++lookup.current;
    setError(undefined);
    if (next === SCAN_FROM_START) return onChange(next, 0);
    if (next === SCAN_FROM_BLOCK) return onChange(next, height ?? 0);
    onChange(next, null);
    try {
      const found = await blockHeightAt(monthStart(next) - MARGIN_DAYS * 86_400_000);
      if (id === lookup.current) onChange(next, found);
    } catch (e) {
      reportError("Couldn't find the first block of a month", e);
      if (id === lookup.current) {
        setError(
          describeError(
            e,
            "Couldn't find that month's block. Pick the start of the chain, or a block number."
          )
        );
      }
    }
  }

  let description: ReactNode;
  if (from === SCAN_FROM_START) {
    if (!quiet) {
      description = fast
        ? "The whole chain is covered."
        : "Every block is scanned: slowest, and always complete.";
    }
  } else if (from !== SCAN_FROM_BLOCK && !error) {
    description =
      height === null
        ? "Finding the block…"
        : height === 0
          ? "From block 0, the start of the chain."
          : `From block ${height.toLocaleString("en-US")}, two weeks before the month, to be safe.`;
  }

  return (
    <Stack gap={8}>
      <Select
        size={size}
        label={label}
        aria-label={ariaLabel}
        data={[
          { value: SCAN_FROM_START, label: "The start of the chain" },
          ...monthOptions(),
          { value: SCAN_FROM_BLOCK, label: "A block number" },
        ]}
        value={from}
        allowDeselect={false}
        onChange={(next) => next && pick(next)}
        inputWrapperOrder={["label", "input", "description", "error"]}
        description={description}
        error={error}
      />
      {from === SCAN_FROM_BLOCK && (
        <NumberInput
          size={size}
          aria-label="Start block"
          min={0}
          max={latestBlock > 0 ? latestBlock : undefined}
          hideControls
          thousandSeparator
          allowDecimal={false}
          allowNegative={false}
          error={
            aboveTip
              ? `Above the newest block (${latestBlock.toLocaleString("en-US")}).`
              : undefined
          }
          value={height ?? 0}
          onChange={(next) => onChange(from, Number(next))}
        />
      )}
    </Stack>
  );
}
