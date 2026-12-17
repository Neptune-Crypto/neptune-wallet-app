import { clear_logs, set_log_level } from "@/commands/log";
import EmptyTable from "@/components/empty-table";
import { LOG_LEVELS } from "@/constant";
import { useAppDispatch } from "@/store/hooks";
import { useLogs } from "@/store/log/hooks";
import { queryLogMessages } from "@/store/log/log-slice";
import { useSettingActionData } from "@/store/settings/hooks";
import { querySettingActionData } from "@/store/settings/settings-slice";
import { LogLine, parseLogLine } from "@/utils/log-line";
import { notify } from "@/utils/notify";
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
import { IconCheck, IconCopy, IconSearch } from "@tabler/icons-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import classes from "./log.module.css";

const LEVEL_FILTERS: Record<string, string | null> = {
  All: null,
  Warnings: "WARN",
  Errors: "ERROR",
};

// Memoized so appended lines leave the rows above alone. Rows are keyed by
// index, so lines rolling off the front of a full log re-render them all.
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

// The log viewer, rendered as the "Logs" tab inside Settings. It manages its own
// polling and tails the latest output: it jumps to the bottom instantly as new
// lines arrive, unless the user has scrolled up.
export function LogView() {
  const dispatch = useAppDispatch();
  const logs = useLogs();
  const viewport = useRef<HTMLDivElement>(null);
  const [followTail, setFollowTail] = useState(true);
  const [levelFilter, setLevelFilter] = useState("All");
  const [query, setQuery] = useState("");
  const { logLevel } = useSettingActionData();

  async function changeLogLevel(value: string | null) {
    if (!value) return;
    try {
      await set_log_level(value);
      dispatch(querySettingActionData());
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change log level");
    }
  }
  // Ref mirror so the ResizeObserver callback below always sees the current value.
  const followTailRef = useRef(true);
  followTailRef.current = followTail;

  // Jump straight to the bottom. No smooth animation, which is slow to travel the
  // full height of a long log on open.
  const scrollToBottom = () => viewport.current?.scrollTo({ top: viewport.current.scrollHeight });

  useEffect(() => {
    // Fetch immediately on open (the interval's first tick is only after 1s).
    dispatch(queryLogMessages());
    const timerId = setInterval(() => {
      dispatch(queryLogMessages());
    }, 1000);
    return () => clearInterval(timerId);
  }, [dispatch]);

  // Tail-follow must survive timing races (tab opens before logs arrive, flex
  // layout settling, line wrapping): observe the viewport and its content, and
  // re-pin to the bottom whenever their size changes while following.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (followTailRef.current) {
        scrollToBottom();
      }
    });
    observer.observe(el);
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild);
    }
    return () => observer.disconnect();
  }, []);

  // A line already parsed keeps its object, so it is not parsed again and its
  // row can skip rendering.
  const parsed = useRef(new Map<string, LogLine>());
  const lines = useMemo(() => {
    const next = new Map<string, LogLine>();
    const result = (logs ?? []).map((raw) => {
      const line = parsed.current.get(raw) ?? parseLogLine(raw);
      next.set(raw, line);
      return line;
    });
    parsed.current = next;
    return result;
  }, [logs]);
  const shown = useMemo(() => {
    const level = LEVEL_FILTERS[levelFilter];
    const needle = query.trim().toLowerCase();
    return lines.filter(
      (line) =>
        (!level || line.level === level) &&
        (needle === "" || line.text.toLowerCase().includes(needle))
    );
  }, [lines, levelFilter, query]);

  // While following the tail, stay pinned to the bottom as new lines arrive.
  useEffect(() => {
    if (followTail) {
      scrollToBottom();
    }
  }, [shown, followTail]);

  const handleScroll = ({ y }: { x: number; y: number }) => {
    const el = viewport.current;
    if (!el) return;
    const atBottom = el.scrollHeight - (y + el.clientHeight) < 20;
    setFollowTail(atBottom);
  };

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
            aria-label="Filter the log"
            placeholder="Filter"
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
          <CopyButton value={shown.map((line) => line.text).join("\n")} timeout={2000}>
            {({ copied, copy }) => (
              <Button
                variant="default"
                leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                disabled={shown.length === 0}
                onClick={copy}
              >
                {copied ? "Copied" : "Copy all"}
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
      <ScrollArea
        className="panel panel-clip"
        type="auto"
        scrollbarSize={8}
        viewportRef={viewport}
        onScrollPositionChange={handleScroll}
        style={{ flex: 1, minHeight: 0 }}
      >
        <div className={classes.view}>
          {shown.map((line, index) => (
            <LogRow key={index} line={line} />
          ))}
          {shown.length === 0 && (
            <EmptyTable
              message={lines.length === 0 ? "The log is empty" : "Nothing matches the search"}
            />
          )}
        </div>
      </ScrollArea>
    </>
  );
}

export default LogView;
