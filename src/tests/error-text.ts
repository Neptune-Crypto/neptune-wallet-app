import { describeError, rawErrorText } from "@/utils/error-text";
import assert from "node:assert/strict";
import test from "node:test";

test("nothing to go on gives the fallback", () => {
  assert.equal(describeError(undefined, "Please try again."), "Please try again.");
  assert.equal(describeError("", "Please try again."), "Please try again.");
  assert.equal(describeError({}, "Please try again."), "Please try again.");
});

test("the text is found in a string, an Error and a server reply", () => {
  assert.equal(rawErrorText("plain"), "plain");
  assert.equal(rawErrorText(new Error("from an Error")), "from an Error");
  assert.equal(
    rawErrorText({ message: "Request failed", response: { data: "from the server" } }),
    "from the server"
  );
});

test("a wrong password is said plainly, however it is wrapped", () => {
  const sentence = "Incorrect password. Check Caps Lock and try again.";
  assert.equal(describeError("wrong password", "x"), sentence);
  assert.equal(describeError("failed to decrypt config: password is wrong", "x"), sentence);
  assert.equal(
    describeError('Error {\n    context: "wrong password",\n    source: ..,\n}', "x"),
    sentence
  );
});

test("a node that cannot be reached is named", () => {
  assert.match(
    describeError("error sending request for url (http://127.0.0.1:9799/rpc/block/tip)", "x"),
    /^The node could not be reached/
  );
});

test("a sentence from the backend is shown as it is, without the old prefix", () => {
  const sentence = "Insufficient funds. This transaction needs 5 NPT (amounts plus fee).";
  assert.equal(describeError(sentence, "x"), sentence);
  assert.equal(describeError(`Something went wrong: ${sentence}`, "x"), sentence);
});

test("anything else follows the fallback as a detail", () => {
  assert.equal(
    describeError("the receiver dropped", "Please try again."),
    "Please try again. Details: the receiver dropped"
  );
  assert.equal(
    describeError('Error {\n    context: "no such wallet",\n}', "Please try again."),
    "Please try again. Details: no such wallet"
  );
  assert.equal(
    describeError("x".repeat(400), "Try again.").length,
    "Try again. Details: ".length + 161
  );
});
