import { clear_logs, set_log_level } from "@/commands/log";
import EmptyTable from "@/components/empty-table";
import { LOG_LEVELS } from "@/constant";
import { useBuildInfo, useVersion } from "@/store/about/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useLogs } from "@/store/log/hooks";
import { queryLogMessages } from "@/store/log/log-slice";
import { useSettingActionData } from "@/store/settings/hooks";
import { querySettingActionData } from "@/store/settings/settings-slice";
import { formatDayHeading } from "@/utils/format";
import { logHeading, LogLine, parseLogLine } from "@/utils/log-line";
import { notify } from "@/utils/notify";
import { useTailScroll } from "@/utils/use-tail-scroll";
import {
  Button,
  CopyButton,
  Flex,
  ScrollArea,
  SegmentedControl,
  Select,
  Text,
  TextInput,
} from "@mantine/core";
import { IconArrowDown, IconCheck, IconCopy, IconSearch } from "@tabler/icons-react";
import { memo, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import classes from "./log.module.css";

const LEVEL_FILTERS: Record<string, string | null> = {
  All: null,
  Warnings: "WARN",
  Errors: "ERROR",
};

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
  const [levelFilter, setLevelFilter] = useState("All");
  const [query, setQuery] = useState("");
  const { logLevel, system } = useSettingActionData();
  const version = useVersion();
  const commit = useBuildInfo()?.commit;

  async function changeLogLevel(value: string | null) {
    if (!value) return;
    try {
      await set_log_level(value);
      dispatch(querySettingActionData());
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change log level");
    }
  }

  useEffect(() => {
    // Fetch immediately on open (the interval's first tick is only after 1s).
    dispatch(queryLogMessages());
    const timerId = setInterval(() => {
      dispatch(queryLogMessages());
    }, 1000);
    return () => clearInterval(timerId);
  }, [dispatch]);

  // Each line with its key: the raw text, numbered when it repeats. A line already
  // parsed keeps both, so it is not parsed again and its row can skip rendering.
  const parsed = useRef(new Map<string, LogLine>());
  const lines = useMemo(() => {
    const next = new Map<string, LogLine>();
    (logs ?? []).forEach((raw, index) => {
      const key = next.has(raw) ? `${index} ${raw}` : raw;
      next.set(key, parsed.current.get(key) ?? parseLogLine(raw));
    });
    parsed.current = next;
    return [...next];
  }, [logs]);
  const shown = useMemo(() => {
    const level = LEVEL_FILTERS[levelFilter];
    const needle = query.trim().toLowerCase();
    return lines.filter(
      ([, line]) =>
        (!level || line.level === level) &&
        (needle === "" || line.text.toLowerCase().includes(needle))
    );
  }, [lines, levelFilter, query]);
  const rows = useMemo(() => rowsByDay(shown), [shown]);

  const { viewport, list, atEnd, onScroll, toEnd } = useTailScroll(shown, classes.line);

  function emptyMessage() {
    if (lines.length === 0) return "The log is empty";
    if (query.trim() !== "") return "Nothing matches the search";
    return `No ${levelFilter.toLowerCase()}`;
  }

  return (
    <>
      <Flex direction="row" justify="space-between" align="center" gap={12} mb={12} wrap="wrap">
        <Flex direction="row" align="center" gap={10}>
          <SegmentedControl
            aria-label="Show"
            data={Object.keys(LEVEL_FILTERS)}
            value={levelFilter}
            onChange={setLevelFilter}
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
          <Flex direction="row" align="center" gap={8} mr={6}>
            <Text c="var(--ink-2)">Record</Text>
            <Select
              aria-label="Log level to record"
              w={120}
              allowDeselect={false}
              data={LOG_LEVELS}
              value={logLevel || null}
              onChange={changeLogLevel}
            />
          </Flex>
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
              dispatch(queryLogMessages());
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
            {rows}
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
