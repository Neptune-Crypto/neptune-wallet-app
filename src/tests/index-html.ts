import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

// In a built app, an inline style tag makes Tauri's security policy block the
// styles Mantine adds while running, and the sidebar then covers the pages. The
// dev app has no such policy, so it looks fine there.
test("index.html has no inline style tag", () => {
  assert.doesNotMatch(html, /<style[\s>]/i);
});
