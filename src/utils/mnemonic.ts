import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";

/** A seed phrase holds 192 bits, which is 18 words. */
export const SEED_WORDS = 18;

const LISTED = new Set(wordlist);

// Normalizes seed-phrase input: strips "1." style numbering from pasted backup
// lists and collapses all whitespace (newlines, runs of spaces) to single
// spaces. Run this on paste and at submit — never per keystroke: in a
// controlled field, trimming on change writes the value back without the
// just-typed trailing space, making it impossible to type a phrase by hand.
export function normalizeMnemonic(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*\d+\.\s*/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface SeedPhraseCheck {
  /** The phrase as it is imported: lower case, one space between words. */
  phrase: string;
  /** Eighteen listed words whose checksum holds, which is what the backend accepts. */
  valid: boolean;
  /** The line under the field. */
  message: string;
  /** Whether the message names something to fix. */
  problem: boolean;
}

/** Checks a seed phrase as it is typed, so a mistake shows before the import. */
export function checkSeedPhrase(text: string): SeedPhraseCheck {
  const phrase = normalizeMnemonic(text).toLowerCase();
  const words = phrase === "" ? [] : phrase.split(" ");
  // The last word may still be growing, so it is wrong only once no listed
  // word starts with it.
  const typing = words.length > 0 && !/\s$/.test(text);
  const unknown = words.filter((word, index) =>
    typing && index === words.length - 1
      ? !wordlist.some((listed) => listed.startsWith(word))
      : !LISTED.has(word)
  );
  const count = `${words.length} of ${SEED_WORDS} words`;
  const result = (message: string, problem: boolean, valid = false) => ({
    phrase,
    valid,
    message,
    problem,
  });

  if (unknown.length > 0) {
    const first = unknown[0].length > 24 ? `${unknown[0].slice(0, 24)}…` : unknown[0];
    const more = unknown.length - 1;
    const verdict =
      more === 0 ? "is not a seed phrase word" : `and ${more} more are not seed phrase words`;
    return result(`${count}. “${first}” ${verdict}.`, true);
  }
  if (words.length > SEED_WORDS) {
    return result(`${words.length} words. A seed phrase has ${SEED_WORDS}.`, true);
  }
  if (words.length < SEED_WORDS || !words.every((word) => LISTED.has(word))) {
    return result(count, false);
  }
  if (!validateMnemonic(phrase, wordlist)) {
    return result(
      "These words do not make a valid seed phrase. Check each word and the order.",
      true
    );
  }
  return result(count, false, true);
}
