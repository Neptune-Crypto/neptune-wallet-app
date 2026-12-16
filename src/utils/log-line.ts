import { format } from "date-fns";

export type LogLevel = "TRACE" | "DEBUG" | "INFO" | "WARN" | "ERROR";

export interface LogLine {
  /** Time of day, converted to local time when stamped in UTC; "" when there is none. */
  time: string;
  level: LogLevel | "";
  module: string;
  message: string;
  /** The line without terminal colour codes, as copied to the clipboard. */
  text: string;
}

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
    return { time: "", level: "", module: "", message: text, text };
  }
  const [, day, clock, fraction, utc, level, rest] = head;
  let time = clock;
  if (utc) {
    const instant = new Date(`${day}T${clock}${fraction ?? ""}Z`);
    if (!Number.isNaN(instant.getTime())) time = format(instant, "HH:mm:ss");
  }
  const target = TARGET.exec(rest);
  return {
    time,
    level: level as LogLevel,
    module: target ? target[1] : "",
    message: target ? target[2] : rest,
    text,
  };
}
