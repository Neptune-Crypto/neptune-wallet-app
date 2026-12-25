import { passwordHint } from "@/utils/password-hint";
import assert from "node:assert/strict";
import test from "node:test";

test("a rejected password is an error, with Caps Lock named when it is on", () => {
  assert.deepEqual(passwordHint(true, false), { error: "Incorrect password." });
  assert.deepEqual(passwordHint(true, true), { error: "Incorrect password. Caps Lock is on." });
});

test("before any rejection only Caps Lock is mentioned", () => {
  assert.deepEqual(passwordHint(false, true), { description: "Caps Lock is on." });
  assert.deepEqual(passwordHint(false, false), {});
});
