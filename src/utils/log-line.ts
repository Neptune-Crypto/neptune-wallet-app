import { Info } from "@/store/types";

export type LogLevel = "TRACE" | "DEBUG" | "INFO" | "WARN" | "ERROR";

export interface LogLine {
  /** "2026-12-29" and "14:31:07", in local time when stamped in UTC; "" when there is none. */
  day: string;
  time: string;
  level: LogLevel | "";
  module: string;
  message: string;
  /** The line without terminal colour codes, as copied to the clipboard. */
  text: string;
}

/** What the log page can show. Each choice includes the more serious lines. */
export const LOG_FILTERS = ["Errors", "Warnings", "Info", "Debug"] as const;
export type LogFilter = (typeof LOG_FILTERS)[number];

const LEVELS: Record<Exclude<LogFilter, "Debug">, LogLine["level"][]> = {
  Errors: ["ERROR"],
  Warnings: ["ERROR", "WARN"],
  Info: ["ERROR", "WARN", "INFO"],
};

/** Debug leaves nothing out. */
export const passesFilter = (line: LogLine, filter: LogFilter) =>
  filter === "Debug" || LEVELS[filter].includes(line.level);

const twoDigits = (value: number) => String(value).padStart(2, "0");

const ANSI = /\u001b\[[0-9;]*m/g;
const HEAD =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z)?\s+(TRACE|DEBUG|INFO|WARN|ERROR)\s+(.*)$/s;
const TARGET = /^(\S+?): (.*)$/s;

/**
 * Splits one line of the backend's log into columns. The backend writes the
 * tracing crate's terminal format: timestamp, level, module path, message.
 * Anything else (a continuation line, say) comes back as a bare message.
 */
export function parseLogLine(raw: string): LogLine {
  const text = raw.replace(ANSI, "").trimEnd();
  const head = HEAD.exec(text);
  if (!head) {
    return { day: "", time: "", level: "", module: "", message: text, text };
  }
  let [, day, time, fraction, utc, level, rest] = head;
  if (utc) {
    const instant = new Date(`${day}T${time}${fraction ?? ""}Z`);
    if (!Number.isNaN(instant.getTime())) {
      // By hand, as date-fns takes too long for thousands of lines.
      const [month, date] = [instant.getMonth() + 1, instant.getDate()].map(twoDigits);
      day = `${instant.getFullYear()}-${month}-${date}`;
      time = [instant.getHours(), instant.getMinutes(), instant.getSeconds()]
        .map(twoDigits)
        .join(":");
    }
  }
  const target = TARGET.exec(rest);
  return {
    day,
    time,
    level: level as LogLevel,
    module: target ? target[1] : "",
    message: target ? target[2] : rest,
    text,
  };
}

/**
 * The first line of a copied log, for whoever helps with it: "Neptune Wallet
 * 4.4.0 (52d94a9), Windows 11 Pro 10.0.26300, x86_64". Unknown parts are left out.
 */
export function logHeading(version: string, commit: string | undefined, system: Info): string {
  // As the backend's os_info crate writes it: {Semantic: [10, 0, 26300]} or
  // {Custom: "10.15.7.1"}. Its other forms hold no number.
  const release = system.version?.Semantic?.join(".") ?? system.version?.Custom;
  const app = ["Neptune Wallet", version, commit && `(${commit})`];
  const os = [system.edition || system.os_type, release];
  return [app, os, [system.architecture]]
    .map((words) => words.filter(Boolean).join(" "))
    .filter(Boolean)
    .join(", ");
}
