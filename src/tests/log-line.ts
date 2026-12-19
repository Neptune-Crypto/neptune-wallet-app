import { parseLogLine } from "@/utils/log-line";
import { format } from "date-fns";
import assert from "node:assert/strict";
import test from "node:test";

const ESC = "\u001b";

test("a coloured tracing line splits into columns", () => {
  const raw =
    `${ESC}[2m2026-12-13T14:10:07.123456Z${ESC}[0m ${ESC}[32m INFO${ESC}[0m ` +
    `${ESC}[2mneptune_wallet::service${ESC}[0m${ESC}[2m:${ESC}[0m starting rpc server\n`;
  const line = parseLogLine(raw);
  assert.equal(line.level, "INFO");
  assert.equal(line.module, "neptune_wallet::service");
  assert.equal(line.message, "starting rpc server");
  // The backend stamps UTC; the column shows local time.
  assert.equal(line.time, format(new Date("2026-12-13T14:10:07.123456Z"), "HH:mm:ss"));
  assert.equal(
    line.text,
    "2026-12-13T14:10:07.123456Z  INFO neptune_wallet::service: starting rpc server"
  );
});

test("a timestamp without a zone is shown as written", () => {
  const line = parseLogLine(
    "2026-12-13 14:31:07 ERROR neptune_wallet::rpc_client: Connection timeout"
  );
  assert.equal(line.time, "14:31:07");
  assert.equal(line.level, "ERROR");
  assert.equal(line.module, "neptune_wallet::rpc_client");
  assert.equal(line.message, "Connection timeout");
});

test("a message keeps its own colons", () => {
  const line = parseLogLine("2026-12-13T14:10:07Z  WARN wallet::sync: retry: node said: busy");
  assert.equal(line.module, "wallet::sync");
  assert.equal(line.message, "retry: node said: busy");
});

test("a line without a module keeps the whole rest as its message", () => {
  const line = parseLogLine("2026-12-13T14:10:07Z DEBUG no module here");
  assert.equal(line.level, "DEBUG");
  assert.equal(line.module, "");
  assert.equal(line.message, "no module here");
});

test("an unrecognised line comes back as a bare message", () => {
  const line = parseLogLine("   at some::frame (file.rs:10)");
  assert.equal(line.time, "");
  assert.equal(line.level, "");
  assert.equal(line.message, "   at some::frame (file.rs:10)");
});
