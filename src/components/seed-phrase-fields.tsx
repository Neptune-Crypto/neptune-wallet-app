import Disclosure from "@/components/disclosure";
import InfoHint from "@/components/info-hint";
import ScanMethodField from "@/components/scan-method-field";
import StartBlockField, {
  describeScanFrom,
  SCAN_FROM_START,
  ScanFrom,
} from "@/components/start-block-field";
import { useLatestBlock } from "@/store/sync/hooks";
import { fieldCheck } from "@/utils/field-check";
import { checkSeedPhrase, normalizeMnemonic, SEED_WORDS } from "@/utils/mnemonic";
import { Flex, MantineSize, NumberInput, Textarea } from "@mantine/core";
import { Dispatch, SetStateAction } from "react";

export interface SeedPhraseInput {
  mnemonic: string;
  numKeys: number;
  startFrom: ScanFrom;
  /** Null while the chosen month's block is being found, or could not be. */
  startHeight: number | null;
  /** Restore through the node's coin index instead of scanning every block. */
  fast: boolean;
}

export const EMPTY_SEED_PHRASE_INPUT: SeedPhraseInput = {
  mnemonic: "",
  numKeys: 25,
  startFrom: SCAN_FROM_START,
  startHeight: 0,
  fast: false,
};

// The backend rejects this too; checking here gives an inline error instead
// of a failed import. Skipped while the newest block is unknown (0).
function startsAboveTip(input: SeedPhraseInput, latestBlock: number) {
  return latestBlock > 0 && (input.startHeight ?? 0) > latestBlock;
}

/** Whether the fields hold an import the backend will accept. */
export function seedPhraseInputReady(input: SeedPhraseInput, latestBlock: number) {
  return (
    checkSeedPhrase(input.mnemonic).valid &&
    input.numKeys >= 1 &&
    input.startHeight !== null &&
    !startsAboveTip(input, latestBlock)
  );
}

/** A field label with an info hint. The field keeps the plain label as its name. */
function hintedLabel(label: string, hint: string) {
  return {
    label: (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
        {label}
        <InfoHint topic={label} hint={hint} />
      </span>
    ),
    "aria-label": label,
  };
}

/** The seed phrase and the scan options, for restoring a wallet or importing an account. */
export default function SeedPhraseFields({
  value,
  onChange,
  size,
  autoFocus,
}: {
  value: SeedPhraseInput;
  // Each change applies to the fields as they are when it lands: the month
  // lookup answers later, after other fields may have changed.
  onChange: Dispatch<SetStateAction<SeedPhraseInput>>;
  size?: MantineSize;
  autoFocus?: boolean;
}) {
  const latestBlock = useLatestBlock();
  const check = checkSeedPhrase(value.mnemonic);
  const aboveTip = startsAboveTip(value, latestBlock);
  const noKeys = !(value.numKeys >= 1);

  return (
    <>
      <Textarea
        label="Seed phrase"
        size={size}
        autoFocus={autoFocus}
        placeholder={`The ${SEED_WORDS} words, separated by spaces`}
        autosize
        minRows={4}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        {...fieldCheck(check.problem ? undefined : check.message, check.problem && check.message)}
        value={value.mnemonic}
        onChange={(event) => {
          const mnemonic = event.target.value;
          onChange((current) => ({ ...current, mnemonic }));
        }}
        onPaste={(event) => {
          // Pasted backups arrive numbered and multi-line; clean them visibly
          // at paste time so the field shows the words as imported.
          event.preventDefault();
          const el = event.currentTarget;
          const start = el.selectionStart ?? el.value.length;
          const end = el.selectionEnd ?? el.value.length;
          const pasted = event.clipboardData.getData("text");
          const next = normalizeMnemonic(
            `${el.value.slice(0, start)} ${pasted} ${el.value.slice(end)}`
          );
          onChange((current) => ({ ...current, mnemonic: next }));
        }}
      />
      <ScanMethodField
        size={size}
        fast={value.fast}
        onChange={(fast) => onChange((current) => ({ ...current, fast }))}
      />
      <Disclosure
        label="Advanced options"
        summary={`Scans ${value.numKeys.toLocaleString("en-US")} ${
          value.numKeys === 1 ? "address" : "addresses"
        } ${describeScanFrom(value.startFrom, value.startHeight)}`}
        // Opened on an error: folded, it would block the import with no visible reason.
        forceOpen={aboveTip || noKeys}
      >
        <Flex direction="row" gap={16} pt={8} align="flex-start">
          <NumberInput
            w="50%"
            size={size}
            {...hintedLabel(
              "Number of keys",
              "How many derived addresses are scanned for funds. Set this to at least the number of addresses this account has ever created: too few silently misses funds. The default of 25 suits accounts with few addresses."
            )}
            min={1}
            hideControls
            thousandSeparator
            allowDecimal={false}
            allowNegative={false}
            error={noKeys ? "Enter at least 1." : undefined}
            value={value.numKeys}
            onChange={(next) => onChange((current) => ({ ...current, numKeys: Number(next) }))}
          />
          <div style={{ width: "50%" }}>
            <StartBlockField
              size={size}
              {...hintedLabel(
                "Created around",
                "Scanning for this account's funds starts a little before this month; earlier blocks are skipped. Pick a month at or before the account's first transaction, or the start of the chain when unsure."
              )}
              from={value.startFrom}
              height={value.startHeight}
              fast={value.fast}
              latestBlock={latestBlock}
              onChange={(startFrom, startHeight) =>
                onChange((current) => ({ ...current, startFrom, startHeight }))
              }
            />
          </div>
        </Flex>
      </Disclosure>
    </>
  );
}
