import InfoHint from "@/components/info-hint";
import { Input, MantineSize, SegmentedControl } from "@mantine/core";
import { useId } from "react";

const FULL = "full";
const FAST = "fast";
const LABEL = "Scan method";

/** What the fast scan tells the node. */
export const FAST_SHARES = [
  "The node learns your addresses and payments.",
  "It does not learn amounts.",
];
const FAST_MISSES = [
  "Misses nothing, unless you have mined to this account.",
  "Proof-of-work (guesser) rewards need a Full scan.",
];

/**
 * Picks how an account's blocks are scanned: every block, or only the blocks
 * the node's coin index names. What the fast scan costs shows once it is
 * picked, unless `describedBy` names an element that says it.
 */
export default function ScanMethodField({
  fast,
  onChange,
  size,
  describedBy,
}: {
  fast: boolean;
  onChange: (fast: boolean) => void;
  size?: MantineSize;
  /** The id of an element that says what the choice costs. */
  describedBy?: string;
}) {
  const about = useId();
  return (
    <div>
      <div className="scan-method">
        <Input.Label labelElement="div" size={size}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            {LABEL}
            <InfoHint
              topic={LABEL}
              hint="Full checks every block: slowest, and it tells the node nothing about this account. Fast asks the node which blocks hold this account's coins and checks only those. With Fast, a node that leaves answers out can hide a payment. It cannot take funds."
            />
          </span>
        </Input.Label>
        <SegmentedControl
          aria-label={LABEL}
          aria-describedby={describedBy ?? about}
          data={[
            { label: "Full", value: FULL },
            { label: "Fast", value: FAST },
          ]}
          value={fast ? FAST : FULL}
          onChange={(next) => onChange(next === FAST)}
        />
      </div>
      {!describedBy && (
        <div id={about} aria-live="polite">
          {fast && (
            <ul className="scan-about">
              {[FAST_MISSES, FAST_SHARES].map((cost) => (
                <li key={cost[0]}>
                  {cost.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
