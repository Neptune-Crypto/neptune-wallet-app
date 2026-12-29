import { errorLine, withStack } from "@/utils/report-error";
import assert from "node:assert/strict";
import test from "node:test";

test("a line says what went wrong and why", () => {
  assert.equal(errorLine("Couldn't lock wallet", "no answer"), "Could not lock wallet: no answer");
  assert.equal(errorLine("Couldn't lock wallet", new Error("busy")), "Could not lock wallet: busy");
  assert.equal(errorLine("Couldn't lock wallet", {}), "Could not lock wallet");
});

test("an answer of the local API is left to the backend", () => {
  assert.equal(
    errorLine("x", { message: "500", response: { data: "Something went wrong" } }),
    null
  );
  // It never answered, so nothing has logged it.
  assert.equal(
    errorLine("x", { message: "Network Error", response: undefined }),
    "x: Network Error"
  );
});

test("an uncaught error keeps its message and its place in the code", () => {
  const error = new Error("boom");
  assert.match(String(withStack(error)), /boom[\s\S]*report-error\.ts/);

  error.stack = "render@app.js:1:20";
  assert.equal(withStack(error), "Error: boom\nrender@app.js:1:20");
  assert.equal(withStack("plain"), "plain");
});
