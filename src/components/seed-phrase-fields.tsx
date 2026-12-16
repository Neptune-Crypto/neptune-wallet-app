import Disclosure from "@/components/disclosure";
import StartBlockField, {
  describeScanFrom,
  SCAN_FROM_START,
  ScanFrom,
} from "@/components/start-block-field";
import { useLatestBlock } from "@/store/sync/hooks";
import { checkSeedPhrase, normalizeMnemonic, SEED_WORDS } from "@/utils/mnemonic";
import { Flex, MantineSize, NumberInput, Textarea, Tooltip } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { Dispatch, ReactNode, SetStateAction } from "react";

export interface SeedPhraseInput {
  mnemonic: string;
  numKeys: number;
  startFrom: ScanFrom;
  /** Null while the chosen month's block is being found, or could not be. */
  startHeight: number | null;
}

export const EMPTY_SEED_PHRASE_INPUT: SeedPhraseInput = {
  mnemonic: "",
  numKeys: 25,
  startFrom: SCAN_FROM_START,
  startHeight: 0,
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

function HintedLabel({ label, hint }: { label: string; hint: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {label}
      <Tooltip label={hint} multiline w={280} position="top">
        <IconInfoCircle size={14} color="var(--ink-3)" style={{ cursor: "help" }} />
      </Tooltip>
    </span>
  );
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
        inputWrapperOrder={["label", "input", "description", "error"]}
        description={check.problem ? undefined : check.message}
        error={check.problem ? check.message : undefined}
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
      <Disclosure
        label="Advanced options"
        summary={`Scans ${value.numKeys.toLocaleString("en-US")} ${
          value.numKeys === 1 ? "address" : "addresses"
        } ${describeScanFrom(value.startFrom, value.startHeight)}`}
        // A folded field with an error would disable the button and show no reason.
        forceOpen={aboveTip || noKeys}
      >
        <Flex direction="row" gap={16} pt={8} align="flex-start">
          <NumberInput
            w="50%"
            size={size}
            label={
              <HintedLabel
                label="Number of keys"
                hint="How many derived addresses are scanned for funds. Set this to at least the number of addresses this account has ever created: too few silently misses funds. The default of 25 suits accounts with few addresses."
              />
            }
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
              label={
                <HintedLabel
                  label="Created around"
                  hint="Scanning for this account's funds starts a little before this month; earlier blocks are skipped. Pick a month at or before the account's first transaction, or the start of the chain when unsure."
                />
              }
              from={value.startFrom}
              height={value.startHeight}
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
