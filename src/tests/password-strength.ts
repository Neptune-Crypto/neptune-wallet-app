import { isPasswordLongEnough, passwordStrength } from "@/utils/password-strength";
import assert from "node:assert/strict";
import test from "node:test";

test("short passwords are weak", () => {
  assert.equal(passwordStrength("abc").score, 1);
  assert.equal(passwordStrength("Ab1!xyz").score, 1);
});

test("length raises the score", () => {
  assert.equal(passwordStrength("abcdefgh").score, 2);
  assert.equal(passwordStrength("abcdefghijkl").score, 3);
  assert.equal(passwordStrength("correct horse battery").score, 4);
});

test("variety lifts a medium password by one step", () => {
  assert.equal(passwordStrength("Abcdef1!").score, 3);
  assert.equal(passwordStrength("Abcdefghij1!").score, 4);
});

test("repeated characters stay weak whatever the length", () => {
  assert.equal(passwordStrength("aaaaaaaaaaaaaaaaaaaa").score, 1);
  assert.equal(passwordStrength("abababababababababab").score, 1);
});

test("a password needs eight characters", () => {
  assert.equal(isPasswordLongEnough("Ab1!xyz"), false);
  assert.equal(isPasswordLongEnough("Ab1!xyzw"), true);
  assert.match(passwordStrength("Ab1!xyz").hint, /^Too short/);
  assert.doesNotMatch(passwordStrength("aaaaaaaaaa").hint, /Too short/);
});

test("every score has a hint", () => {
  for (const password of ["a", "abcdefgh", "abcdefghijkl", "correct horse battery"]) {
    assert.ok(passwordStrength(password).hint.length > 0);
  }
});
