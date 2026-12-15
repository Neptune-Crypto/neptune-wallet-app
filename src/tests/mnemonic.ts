import { checkSeedPhrase, normalizeMnemonic } from "@/utils/mnemonic";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import assert from "node:assert/strict";
import test from "node:test";

const PHRASE = entropyToMnemonic(new Uint8Array(24).fill(0x7f), wordlist);
const WORDS = PHRASE.split(" ");

test("a numbered, multi-line backup is cleaned", () => {
  assert.equal(normalizeMnemonic("1. legal\n2. winner\n  3.  thank "), "legal winner thank");
});

test("eighteen listed words with a good checksum are valid", () => {
  const check = checkSeedPhrase(PHRASE);
  assert.equal(WORDS.length, 18);
  assert.equal(check.valid, true);
  assert.equal(check.problem, false);
  assert.equal(check.message, "18 of 18 words");
});

test("capitals and extra spaces are accepted, and imported in lower case", () => {
  const check = checkSeedPhrase(`  ${PHRASE.toUpperCase().replace(/ /g, "  ")} `);
  assert.equal(check.valid, true);
  assert.equal(check.phrase, PHRASE);
});

test("a shorter phrase is counted, not flagged", () => {
  const check = checkSeedPhrase(WORDS.slice(0, 7).join(" "));
  assert.equal(check.valid, false);
  assert.equal(check.problem, false);
  assert.equal(check.message, "7 of 18 words");
});

test("a word that is not listed is named", () => {
  const check = checkSeedPhrase(`${WORDS.slice(0, 16).join(" ")} abandn `);
  assert.equal(check.valid, false);
  assert.equal(check.problem, true);
  assert.equal(check.message, "17 of 18 words. “abandn” is not a seed phrase word.");
});

test("several unlisted words are counted", () => {
  const check = checkSeedPhrase("legal xx winner yy zz thank");
  assert.equal(check.message, "6 of 18 words. “xx” and 2 more are not seed phrase words.");
});

test("the word being typed is not flagged while a listed word starts with it", () => {
  assert.equal(checkSeedPhrase("legal winn").problem, false);
  assert.equal(checkSeedPhrase("legal winn ").problem, true);
  assert.equal(checkSeedPhrase("legal winq").problem, true);
});

test("an unfinished last word is not a checksum error", () => {
  const check = checkSeedPhrase(`${WORDS.slice(0, 17).join(" ")} wil`);
  assert.equal(check.valid, false);
  assert.equal(check.problem, false);
});

test("eighteen listed words in the wrong order fail the checksum", () => {
  const swapped = [WORDS[17], ...WORDS.slice(1, 17), WORDS[0]].join(" ");
  const check = checkSeedPhrase(swapped);
  assert.equal(check.valid, false);
  assert.equal(check.problem, true);
});

test("too many words are reported", () => {
  const check = checkSeedPhrase(`${PHRASE} legal`);
  assert.equal(check.valid, false);
  assert.equal(check.message, "19 words. A seed phrase has 18.");
});
