import { clear_logs } from "@/commands/log";
import EmptyTable from "@/components/empty-table";
import { useBuildInfo, useVersion } from "@/store/about/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useLogs } from "@/store/log/hooks";
import { queryLogMessages } from "@/store/log/log-slice";
import { useSettingActionData } from "@/store/settings/hooks";
import { formatDayHeading } from "@/utils/format";
import {
  LOG_FILTERS,
  LogFilter,
  logHeading,
  LogLine,
  parseLogLine,
  passesFilter,
} from "@/utils/log-line";
import { useTailScroll } from "@/utils/use-tail-scroll";
import { Button, CopyButton, Flex, ScrollArea, SegmentedControl, TextInput } from "@mantine/core";
import { IconArrowDown, IconCheck, IconCopy, IconSearch } from "@tabler/icons-react";
import { memo, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import classes from "./log.module.css";

const NOTHING_TO_SHOW: Record<LogFilter, string> = {
  Errors: "No errors",
  Warnings: "No warnings or errors",
  Info: "No messages",
  Debug: "No messages",
};

// The height of a line that does not wrap, as log.module.css makes it.
const LINE_HEIGHT = 25.5;

// Memoized so a new line leaves the rows above alone.
const LogRow = memo(function LogRow({ line }: { line: LogLine }) {
  return (
    <div className={classes.line} data-level={line.level || undefined}>
      <span className={classes.time}>{line.time}</span>
      <span className={classes.level}>{line.level}</span>
      <span className={classes.module} title={line.module}>
        {line.module}
      </span>
      <span className={classes.message}>{line.message}</span>
    </div>
  );
});

// The lines under a heading for each day.
function rowsByDay(lines: [string, LogLine][]) {
  const rows: ReactNode[] = [];
  let lastDay = "";
  for (const [key, line] of lines) {
    // Only a later day: a clock set back must not repeat a heading.
    if (line.day > lastDay) {
      lastDay = line.day;
      rows.push(
        <div key={lastDay} className={`list-heading section-label ${classes.day}`}>
          {formatDayHeading(new Date(`${lastDay}T00:00:00`))}
        </div>
      );
    }
    rows.push(<LogRow key={key} line={line} />);
  }
  return rows;
}

// The log viewer, rendered as the "Logs" tab inside Settings. It manages its own
// polling and stays at the newest line, unless the user has scrolled up.
export function LogView() {
  const dispatch = useAppDispatch();
  const logs = useLogs();
  const [filter, setFilter] = useState<LogFilter>("Info");
  const details = filter === "Debug";
  const [query, setQuery] = useState("");
  const { system } = useSettingActionData();
  const version = useVersion();
  const commit = useBuildInfo()?.commit;

  useEffect(() => {
    // Fetch immediately, as the interval's first tick is only after 1s.
    dispatch(queryLogMessages(details));
    const timerId = setInterval(() => {
      dispatch(queryLogMessages(details));
    }, 1000);
    return () => clearInterval(timerId);
  }, [dispatch, details]);

  // Each line with its key: the raw text, numbered when it repeats. A line already
  // parsed keeps both, so it is not parsed again and its row can skip rendering.
  const parsed = useRef(new Map<string, LogLine>());
  const lines = useMemo(() => {
    const next = new Map<string, LogLine>();
    (logs ?? []).forEach((raw, index) => {
      const key = next.has(raw) ? `${raw} ${index}` : raw;
      next.set(key, parsed.current.get(key) ?? parseLogLine(raw));
    });
    parsed.current = next;
    return [...next];
  }, [logs]);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return lines.filter(
      ([, line]) =>
        passesFilter(line, filter) && (needle === "" || line.text.toLowerCase().includes(needle))
    );
  }, [lines, filter, query]);
  const keys = useMemo(() => shown.map(([key]) => key), [shown]);
  const scroll = useTailScroll(keys, classes.line, LINE_HEIGHT);
  const { viewport, list, above, below, from, to, atEnd, onScroll, toEnd } = scroll;
  const rows = useMemo(() => rowsByDay(shown.slice(from, to)), [shown, from, to]);

  function emptyMessage() {
    if (lines.length > 0 && query.trim() !== "") return "Nothing matches the search";
    return NOTHING_TO_SHOW[filter];
  }

  return (
    <>
      <Flex direction="row" justify="space-between" align="center" gap={12} mb={12} wrap="wrap">
        <Flex direction="row" align="center" gap={10}>
          <SegmentedControl
            aria-label="Show"
            data={[...LOG_FILTERS]}
            value={filter}
            onChange={(value) => setFilter(value as LogFilter)}
          />
          <TextInput
            w={240}
            aria-label="Search the log"
            placeholder="Search"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </Flex>
        <Flex direction="row" align="center" gap={10}>
          <CopyButton
            value={[
              logHeading(version, commit, system),
              ...shown.map(([, line]) => line.text),
            ].join("\n")}
            timeout={2000}
          >
            {({ copied, copy }) => (
              // As wide as "Copied" needs, so that the click moves nothing.
              <Button
                variant="default"
                miw={108}
                leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                disabled={shown.length === 0}
                onClick={copy}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            )}
          </CopyButton>
          <Button
            variant="default"
            disabled={lines.length === 0}
            onClick={async () => {
              await clear_logs();
              dispatch(queryLogMessages(details));
            }}
          >
            Clear
          </Button>
        </Flex>
      </Flex>
      <div className={classes.frame}>
        <ScrollArea
          className="panel panel-clip"
          type="auto"
          scrollbarSize={8}
          viewportRef={viewport}
          onScrollPositionChange={onScroll}
          style={{ flex: 1, minHeight: 0 }}
        >
          <div className={classes.view} ref={list}>
            <div ref={above} />
            {rows}
            <div ref={below} />
            {shown.length === 0 && <EmptyTable message={emptyMessage()} />}
          </div>
        </ScrollArea>
        {!atEnd && (
          <Button
            className={classes.newest}
            size="xs"
            radius="xl"
            leftSection={<IconArrowDown size={15} />}
            onClick={toEnd}
          >
            Newest
          </Button>
        )}
      </div>
    </>
  );
}

export default LogView;
