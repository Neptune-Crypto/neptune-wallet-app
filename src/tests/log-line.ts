import { LOG_FILTERS, logHeading, parseLogLine, passesFilter } from "@/utils/log-line";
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
  // The backend stamps UTC; the page shows local time.
  const instant = new Date("2026-12-13T14:10:07.123456Z");
  assert.equal(line.day, format(instant, "yyyy-MM-dd"));
  assert.equal(line.time, format(instant, "HH:mm:ss"));
  assert.equal(
    line.text,
    "2026-12-13T14:10:07.123456Z  INFO neptune_wallet::service: starting rpc server"
  );
});

test("a line belongs to its local day, not the UTC one", () => {
  for (const clock of ["00:30:00", "23:30:00"]) {
    const instant = new Date(`2026-12-13T${clock}`);
    const line = parseLogLine(`${instant.toISOString()}  INFO wallet: message`);
    assert.equal(line.day, "2026-12-13");
    assert.equal(line.time, clock);
  }
});

test("a timestamp without a zone is shown as written", () => {
  const line = parseLogLine(
    "2026-12-13 14:31:07 ERROR neptune_wallet::rpc_client: Connection timeout"
  );
  assert.equal(line.day, "2026-12-13");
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

test("each choice includes the more serious lines", () => {
  const levels = ["ERROR", "WARN", "INFO", "DEBUG", "TRACE"];
  const lines = levels.map((level) => parseLogLine(`2026-12-13T14:10:07Z ${level} wallet: x`));
  const shown = LOG_FILTERS.map(
    (filter) => lines.filter((line) => passesFilter(line, filter)).length
  );
  assert.deepEqual(shown, [1, 2, 3, 5]);
});

test("an unrecognised line comes back as a bare message", () => {
  const line = parseLogLine("   at some::frame (file.rs:10)");
  assert.equal(line.day, "");
  assert.equal(line.time, "");
  assert.equal(line.level, "");
  assert.equal(line.message, "   at some::frame (file.rs:10)");
});

test("a copied log starts with the app and the system", () => {
  const windows = {
    os_type: "Windows",
    version: { Semantic: [10, 0, 26300] },
    edition: "Windows 11 Pro",
    bitness: "X64",
    architecture: "x86_64",
  };
  assert.equal(
    logHeading("4.4.0", "52d94a9", windows),
    "Proteus Wallet 4.4.0 (52d94a9), Windows 11 Pro 10.0.26300, x86_64"
  );
  const linux = { os_type: "Fedora", version: { Custom: "41 beta" }, bitness: "X64" };
  assert.equal(
    logHeading("4.4.0", "52d94a9", linux),
    "Proteus Wallet 4.4.0 (52d94a9), Fedora 41 beta"
  );
  const rolling = { os_type: "Arch", version: { Rolling: null }, bitness: "X64" };
  assert.equal(logHeading("4.4.0", undefined, rolling), "Proteus Wallet 4.4.0, Arch");
  // Nothing has been read yet.
  assert.equal(
    logHeading("", undefined, { os_type: "", version: "", bitness: "" }),
    "Proteus Wallet"
  );
});
