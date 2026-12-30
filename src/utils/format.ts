import BigNumber from "bignumber.js";
import { differenceInCalendarDays, format } from "date-fns";

export const MINUS = "−";
export const ELLIPSIS = "…";

/** An NPT amount as a number. Anything that is not one counts as zero. */
export function toAmount(value: BigNumber.Value | null | undefined): BigNumber {
  const raw = typeof value === "string" ? value.replace(/\s/g, "") : (value ?? 0);
  const amount = new BigNumber(raw === "" ? 0 : raw);
  return amount.isFinite() ? amount : new BigNumber(0);
}

/**
 * An amount with a decimal comma, such as "0,5" or "1.190,50 NPT", as a plain
 * number with a dot. Any other text is unchanged, "123,456" too, as the app
 * groups thousands that way.
 */
export function commaToDot(text: string): string {
  const number = text.trim().replace(/\s*NPT$/i, "");
  const grouped = /^[1-9]\d{0,2},\d{3}$/.test(number);
  const hasDecimalComma = /^(\d{1,3}([.\s]\d{3})+|\d*),\d+$/.test(number);
  if (grouped || !hasDecimalComma) return text;
  return number.replace(/[.\s]/g, "").replace(",", ".");
}

export interface AmountParts {
  sign: string;
  /** The whole part, with grouped thousands. */
  whole: string;
  /** The decimal point and the four decimals, which the UI shows lighter. */
  decimals: string;
}

/**
 * Splits an NPT amount for display: grouped thousands and four decimals,
 * truncated so a balance is never overstated. `signed` also marks positive
 * amounts with "+".
 */
export function amountParts(
  value: BigNumber.Value | null | undefined,
  signed = false
): AmountParts {
  const amount = toAmount(value);
  const shown = amount.abs().decimalPlaces(4, BigNumber.ROUND_DOWN);
  const fixed = shown.toFormat(4, BigNumber.ROUND_DOWN, {
    decimalSeparator: ".",
    groupSeparator: ",",
    groupSize: 3,
  });
  const dot = fixed.indexOf(".");
  const sign = shown.isZero() ? "" : amount.isNegative() ? MINUS : signed ? "+" : "";
  return { sign, whole: fixed.slice(0, dot), decimals: fixed.slice(dot) };
}

/** The same format as plain text, for labels, tooltips and messages. */
export function formatAmount(value: BigNumber.Value | null | undefined, signed = false): string {
  const { sign, whole, decimals } = amountParts(value, signed);
  return `${sign}${whole}${decimals}`;
}

type Timestamp = number | Date;

export function formatTime(timestamp: Timestamp): string {
  return format(timestamp, "HH:mm");
}

/** "Today, 18:19", "Yesterday, 21:44", then "4 Dec 2026". */
export function formatDay(timestamp: Timestamp, now: Timestamp = Date.now()): string {
  const age = differenceInCalendarDays(now, timestamp);
  if (age === 0) return `Today, ${formatTime(timestamp)}`;
  if (age === 1) return `Yesterday, ${formatTime(timestamp)}`;
  return format(timestamp, "d MMM yyyy");
}

/** Heading of a day group: "Today", "Yesterday", "10 December", "10 December 2025". */
export function formatDayHeading(timestamp: Timestamp, now: Timestamp = Date.now()): string {
  const age = differenceInCalendarDays(now, timestamp);
  if (age === 0) return "Today";
  if (age === 1) return "Yesterday";
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
  return format(timestamp, sameYear ? "d MMMM" : "d MMMM yyyy");
}

function isTodayOrYesterday(timestamp: Timestamp, now: Timestamp): boolean {
  const age = differenceInCalendarDays(now, timestamp);
  return age === 0 || age === 1;
}

/** Heading of a group of payments: "Today", "Yesterday", then "December 2026". */
export function formatGroupHeading(timestamp: Timestamp, now: Timestamp = Date.now()): string {
  if (isTodayOrYesterday(timestamp, now)) return formatDayHeading(timestamp, now);
  return format(timestamp, "MMMM yyyy");
}

/** The time of a payment under such a heading: "18:19", under a month "4 Dec, 18:19". */
export function formatTimeInGroup(timestamp: Timestamp, now: Timestamp = Date.now()): string {
  return isTodayOrYesterday(timestamp, now) ? formatTime(timestamp) : formatMoment(timestamp);
}

/** The exact moment, for detail views and tooltips. */
export function formatExact(timestamp: Timestamp): string {
  return format(timestamp, "d MMM yyyy, HH:mm:ss");
}

/** A moment whose year is clear, so without it: "4 Dec, 18:19". */
export function formatMoment(timestamp: Timestamp): string {
  return format(timestamp, "d MMM, HH:mm");
}

/** "45 seconds", "4 minutes", "2 hours", "3 days". */
export function formatDuration(seconds: number): string {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  const t = Math.max(0, Math.floor(seconds));
  if (t < 60) return plural(t, "second");
  if (t < 3600) return plural(Math.floor(t / 60), "minute");
  if (t < 86400) return plural(Math.floor(t / 3600), "hour");
  return plural(Math.floor(t / 86400), "day");
}

/** "just now", "4 minutes ago", "2 hours ago", "3 days ago". */
export function formatAgo(seconds: number): string {
  return seconds < 60 ? "just now" : `${formatDuration(seconds)} ago`;
}

/** Sync progress to one decimal, rounded down so it never shows 100.0% early. */
export function formatPercent(percent: number): string {
  return `${(Math.floor(percent * 10) / 10).toFixed(1)}%`;
}

/** Disk space, at least 1 MB: "84 MB", "2.3 GB". */
export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** A running timer: "0:07", "12:40", "1:02:05". */
export function formatClock(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(t % 60)}` : `${m}:${pad(t % 60)}`;
}

/**
 * The one shortening rule for addresses, transaction ids and hashes: both ends
 * stay visible, since an address's start names its type and the end is what
 * people compare. Do not add CSS truncation on top, which would cut the end
 * again.
 */
export function shorten(value?: string, chars = 12): string {
  if (!value) return "";
  if (value.length <= 2 * chars + 1) return value;
  return `${value.slice(0, chars)}${ELLIPSIS}${value.slice(-chars)}`;
}

export interface ShortParts {
  head: string;
  headExtra: string;
  tailExtra: string;
  tail: string;
}

/**
 * `shorten` in pieces, for views that drop the two `Extra` pieces when space
 * is tight and keep `tight` characters at each end. Null when the value is
 * short enough to show whole.
 */
export function shortenParts(value: string, chars = 12, tight = 6): ShortParts | null {
  if (value.length <= 2 * chars + 1) return null;
  const keep = Math.min(chars, tight);
  const end = value.length;
  return {
    head: value.slice(0, keep),
    headExtra: value.slice(keep, chars),
    tailExtra: value.slice(end - chars, end - keep),
    tail: value.slice(end - keep),
  };
}
