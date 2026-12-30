import {
  amountParts,
  commaToDot,
  formatAgo,
  formatAmount,
  formatClock,
  formatDay,
  formatDayHeading,
  formatDuration,
  formatExact,
  formatGroupHeading,
  formatPercent,
  formatSize,
  formatTimeInGroup,
  shorten,
  shortenParts,
} from "@/utils/format";
import assert from "node:assert";
import test from "node:test";

test("Disk space is shown in MB or GB", () => {
  assert.strictEqual(formatSize(30_000), "1 MB");
  assert.strictEqual(formatSize(84_400_000), "84 MB");
  assert.strictEqual(formatSize(2_349_000_000), "2.3 GB");
});

test("Only a comma that can't group thousands is a decimal comma", () => {
  for (const [text, expected] of [
    ["0,5", "0.5"],
    [",5", ".5"],
    ["12,34", "12.34"],
    ["0,123", "0.123"],
    ["1234,567", "1234.567"],
    ["1.190,50", "1190.50"],
    ["1.190,500", "1190.500"],
    ["1 190,50", "1190.50"],
    ["1\u00a0234\u00a0567,8", "1234567.8"],
    [" 0,5 NPT\n", "0.5"],
  ]) {
    assert.strictEqual(commaToDot(text), expected);
  }
  for (const text of [
    "123,456",
    "1,190.0000",
    "1,234,567",
    "1,234,567.89",
    "1190.5",
    "1190",
    "1.5,3",
    "5,",
    ",",
    "",
    "nolgam1,5",
  ]) {
    assert.strictEqual(commaToDot(text), text);
  }
});

test("Amounts keep four decimals and group thousands", () => {
  assert.strictEqual(formatAmount("1"), "1.0000");
  assert.strictEqual(formatAmount("1234567.5"), "1,234,567.5000");
  assert.strictEqual(formatAmount(""), "0.0000");
  assert.strictEqual(formatAmount(undefined), "0.0000");
  assert.strictEqual(formatAmount("not a number"), "0.0000");
});

test("Amounts are truncated, never rounded up", () => {
  assert.strictEqual(formatAmount("10.12349"), "10.1234");
  assert.strictEqual(formatAmount("0.99999"), "0.9999");
  assert.strictEqual(formatAmount("-0.00009"), "0.0000");
});

test("Amounts carry a true minus, and a plus only when signed", () => {
  assert.strictEqual(formatAmount("-250.05"), "−250.0500");
  assert.strictEqual(formatAmount("-250.05", true), "−250.0500");
  assert.strictEqual(formatAmount("120.5", true), "+120.5000");
  assert.strictEqual(formatAmount("120.5"), "120.5000");
  assert.strictEqual(formatAmount("0", true), "0.0000");
  assert.strictEqual(formatAmount("- 42.75"), "−42.7500");
});

test("Amounts split at the decimal point", () => {
  assert.deepStrictEqual(amountParts("0"), { sign: "", whole: "0", decimals: ".0000" });
  assert.deepStrictEqual(amountParts("29"), { sign: "", whole: "29", decimals: ".0000" });
  assert.deepStrictEqual(amountParts("0.103"), { sign: "", whole: "0", decimals: ".1030" });
  assert.deepStrictEqual(amountParts("-1234567.5", true), {
    sign: "−",
    whole: "1,234,567",
    decimals: ".5000",
  });
});

test("Amounts beyond double precision stay exact", () => {
  assert.strictEqual(formatAmount("41999999.99999999999"), "41,999,999.9999");
});

test("Dates read as today, yesterday, then a plain date", () => {
  const now = new Date(2026, 11, 13, 20, 0, 0);
  assert.strictEqual(formatDay(new Date(2026, 11, 13, 18, 19, 5), now), "Today, 18:19");
  assert.strictEqual(formatDay(new Date(2026, 11, 12, 21, 44, 0), now), "Yesterday, 21:44");
  assert.strictEqual(formatDay(new Date(2026, 11, 4, 9, 0, 0), now), "4 Dec 2026");
  assert.strictEqual(
    formatDay(new Date(2026, 11, 12, 23, 59, 0), new Date(2026, 11, 13, 0, 1)),
    "Yesterday, 23:59"
  );
  assert.strictEqual(formatExact(new Date(2026, 11, 4, 9, 3, 7)), "4 Dec 2026, 09:03:07");
});

test("Day headings drop the year inside the current one", () => {
  const now = new Date(2026, 11, 13, 20, 0, 0);
  assert.strictEqual(formatDayHeading(new Date(2026, 11, 13, 1, 0), now), "Today");
  assert.strictEqual(formatDayHeading(new Date(2026, 11, 12, 1, 0), now), "Yesterday");
  assert.strictEqual(formatDayHeading(new Date(2026, 11, 10, 1, 0), now), "10 December");
  assert.strictEqual(formatDayHeading(new Date(2025, 11, 10, 1, 0), now), "10 December 2025");
});

test("Payments before yesterday go under their month and show their date", () => {
  const now = new Date(2027, 0, 1, 20, 0, 0);
  const group = (...at: [number, number, number, number, number]) => [
    formatGroupHeading(new Date(...at), now),
    formatTimeInGroup(new Date(...at), now),
  ];
  assert.deepStrictEqual(group(2027, 0, 1, 0, 5), ["Today", "00:05"]);
  assert.deepStrictEqual(group(2026, 11, 31, 0, 5), ["Yesterday", "00:05"]);
  assert.deepStrictEqual(group(2026, 11, 30, 23, 59), ["December 2026", "30 Dec, 23:59"]);
  assert.deepStrictEqual(group(2025, 11, 30, 9, 0), ["December 2025", "30 Dec, 09:00"]);
  // A block's own clock can run ahead of this computer's.
  assert.deepStrictEqual(group(2027, 0, 2, 0, 5), ["January 2027", "2 Jan, 00:05"]);
});

test("Durations are spelled out", () => {
  assert.strictEqual(formatDuration(1), "1 second");
  assert.strictEqual(formatDuration(42), "42 seconds");
  assert.strictEqual(formatDuration(240), "4 minutes");
  assert.strictEqual(formatDuration(7200), "2 hours");
  assert.strictEqual(formatDuration(2 * 86400 + 5), "2 days");
});

test("Long ids are shortened with both ends visible", () => {
  const address = "nolgam15ygv7pul" + "x".repeat(60) + "5fp4hw7lfau";
  assert.strictEqual(shorten(address), "nolgam15ygv7…x5fp4hw7lfau");
  assert.strictEqual(shorten(address, 8), "nolgam15…4hw7lfau");
  assert.strictEqual(shorten("short"), "short");
  assert.strictEqual(shorten(undefined), "");
});

test("A shortened id splits into a tight form and the characters around it", () => {
  const address = "nolgam15ygv7abcdefghijklmnopqrstuvwx5fp4hw7lfau";
  const parts = shortenParts(address);
  assert.deepStrictEqual(parts, {
    head: "nolgam",
    headExtra: "15ygv7",
    tailExtra: "x5fp4h",
    tail: "w7lfau",
  });
  assert.strictEqual(
    `${parts!.head}${parts!.headExtra}…${parts!.tailExtra}${parts!.tail}`,
    shorten(address)
  );
  // Asking for fewer characters than the tight form leaves nothing to drop.
  assert.deepStrictEqual(shortenParts(address, 4), {
    head: "nolg",
    headExtra: "",
    tailExtra: "",
    tail: "lfau",
  });
  assert.strictEqual(shortenParts("short"), null);
});

test("Ages are in words and never negative", () => {
  assert.strictEqual(formatAgo(-5), "just now");
  assert.strictEqual(formatAgo(59), "just now");
  assert.strictEqual(formatAgo(60), "1 minute ago");
  assert.strictEqual(formatAgo(3599), "59 minutes ago");
  assert.strictEqual(formatAgo(2 * 3600 + 5), "2 hours ago");
  assert.strictEqual(formatAgo(3 * 86400), "3 days ago");
});

test("Sync progress never rounds up", () => {
  assert.strictEqual(formatPercent(0), "0.0%");
  assert.strictEqual(formatPercent(45.36), "45.3%");
  assert.strictEqual(formatPercent(99.96), "99.9%");
  assert.strictEqual(formatPercent(100), "100.0%");
});

test("A running timer pads seconds, and minutes past the hour", () => {
  assert.strictEqual(formatClock(7.9), "0:07");
  assert.strictEqual(formatClock(760), "12:40");
  assert.strictEqual(formatClock(3725), "1:02:05");
});
