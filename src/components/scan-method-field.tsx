import InfoHint from "@/components/info-hint";
import { Input, MantineSize, SegmentedControl } from "@mantine/core";
import { useId } from "react";

const FULL = "full";
const FAST = "fast";
const LABEL = "Scan method";

/**
 * Picks how an account's blocks are scanned: every block, or only the blocks
 * the node's coin index names. What the fast scan costs shows once it is
 * picked.
 */
export default function ScanMethodField({
  fast,
  onChange,
  size,
}: {
  fast: boolean;
  onChange: (fast: boolean) => void;
  size?: MantineSize;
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
              hint="Full checks every block: slowest, and it tells the node nothing about this account. Fast asks the node which blocks hold this account's coins and checks only those."
            />
          </span>
        </Input.Label>
        <SegmentedControl
          aria-label={LABEL}
          aria-describedby={about}
          data={[
            { label: "Full", value: FULL },
            { label: "Fast", value: FAST },
          ]}
          value={fast ? FAST : FULL}
          onChange={(next) => onChange(next === FAST)}
        />
      </div>
      <div id={about} aria-live="polite">
        {fast && (
          <div className="scan-about">
            Asks the node which blocks hold this account's coins and checks only those.
            <ul>
              <li>The node learns which addresses and coins belong to this account.</li>
              <li>Proof-of-work (guesser) rewards are not found. Choose Full if you have mined.</li>
              <li>A node that leaves answers out can hide a payment. It cannot take funds.</li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
