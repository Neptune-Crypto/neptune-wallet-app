import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import { useActivityTransactions } from "@/store/history/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { ChartPeriod, PaymentFilter, chartTotals } from "@/utils/activity";
import { formatAxisTick, niceAxis } from "@/utils/chart-axis";
import { useHideAmounts } from "@/utils/hide-amounts";
import { BarChart, ChartTooltip } from "@mantine/charts";
import { Box, Button, Group, ScrollArea, SegmentedControl, Tabs, Text } from "@mantine/core";
import { useLocalStorage } from "@mantine/hooks";
import { IconChartBar } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Rectangle } from "recharts";
import ActivityList from "./component/activity-list";
import NewUtxoTable from "./component/new-utxo-table";

// Bar colours, not text colours: each at least 3:1 on white and against the other.
const SENT_COLOR = "#2b2f5c";
const RECEIVED_COLOR = "#27945a";

const PERIODS: { value: ChartPeriod; label: string }[] = [
  { value: "days", label: "30 days" },
  { value: "months", label: "12 months" },
];

function LegendKey({ color, label }: { color: string; label: string }) {
  return (
    <Group gap={6}>
      <Box w={10} h={10} style={{ borderRadius: 3, backgroundColor: color }} />
      <Text fz={13} c="var(--ink-2)">
        {label}
      </Text>
    </Group>
  );
}

export default function HistoryPage() {
  const [section, setSection] = useState("activity");
  // The coins are drawn when their tab first opens. After that the tab stays
  // mounted, to keep the selection.
  const [utxosOpened, setUtxosOpened] = useState(false);
  const [chosenType, setHistoryType] = useState("All");
  const navigate = useNavigate();
  const accountId = useCurrentWalledId();
  // Set by "See payments" on another page. One for an own address is ignored
  // while another account is active.
  const asked = useLocation().state as PaymentFilter | null;
  const filter = asked?.own && asked.own.accountId !== accountId ? null : asked;
  // A contact's payments are sent and an own address's nearly always received,
  // so the choice between the two is left out.
  const historyType = filter ? "All" : chosenType;
  const [showChart, setShowChart] = useLocalStorage({
    key: "history-chart",
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  const [storedPeriod, setPeriod] = useLocalStorage<ChartPeriod>({
    key: "history-chart-period",
    defaultValue: "days",
    getInitialValueInEffect: false,
  });
  const period = PERIODS.find(({ value }) => value === storedPeriod) ?? PERIODS[0];
  const entries = useActivityTransactions();
  const bars = useMemo(
    () => (showChart ? chartTotals(entries, period.value) : []),
    [showChart, entries, period.value]
  );
  const [amountsHidden] = useHideAmounts();

  // Series order is bottom-to-top of the stack: Sent on the bottom, Received on top.
  const series = [
    ...(historyType !== "Received" ? [{ name: "Sent", color: SENT_COLOR }] : []),
    ...(historyType !== "Sent" ? [{ name: "Received", color: RECEIVED_COLOR }] : []),
  ];

  // The scale fits the tallest stack of the series shown.
  const axis = niceAxis(
    Math.max(
      0,
      ...bars.map((bar) =>
        series.reduce((sum, item) => sum + bar[item.name as "Sent" | "Received"], 0)
      )
    )
  );

  // Rounded top corners on whichever segment ends a bar's stack, and 2 px of
  // the panel between segments, taken from the lower one so a small segment on
  // top still shows.
  const barShape = (name: string) => {
    const above = series.slice(series.findIndex((item) => item.name === name) + 1);
    return (props: any) => {
      const covered = above.some((item) => props.payload[item.name]);
      const gap = covered ? Math.min(2, Math.max(0, props.height - 1)) : 0;
      return (
        <Rectangle
          {...props}
          y={props.y + gap}
          height={props.height - gap}
          radius={covered ? 0 : [3, 3, 0, 0]}
        />
      );
    };
  };

  const valueFormatter = (value: number) =>
    new Intl.NumberFormat("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(
      Number(value)
    );

  return (
    <WithTitlePageHeader title="History">
      <Tabs
        value={section}
        onChange={(value) => {
          setSection(value ?? "activity");
          if (value === "utxos") setUtxosOpened(true);
        }}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="activity">Activity</Tabs.Tab>
          <Tabs.Tab value="utxos">UTXOs</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="activity" className="page-tab-panel">
          <ScrollArea
            type="auto"
            scrollbarSize={8}
            style={{ flex: 1, minHeight: 0, marginRight: -24 }}
            styles={{ viewport: { paddingRight: 24 } }}
          >
            <ActivityList
              historyType={historyType}
              filter={filter}
              onClearFilter={() => navigate("/history", { replace: true })}
              controls={
                <>
                  {!filter && (
                    <SegmentedControl
                      aria-label="Show"
                      data={["All", "Received", "Sent"]}
                      value={historyType}
                      onChange={setHistoryType}
                    />
                  )}
                  <Button
                    variant={showChart ? "light" : "default"}
                    leftSection={<IconChartBar size={16} />}
                    aria-pressed={showChart}
                    onClick={() => setShowChart(!showChart)}
                  >
                    Chart
                  </Button>
                </>
              }
            >
              {showChart && (
                <div className="panel" style={{ padding: "14px 18px 10px" }}>
                  <Group justify="space-between" mb={20}>
                    <SegmentedControl
                      size="xs"
                      aria-label="Chart period"
                      data={PERIODS}
                      value={period.value}
                      onChange={(value) => setPeriod(value as ChartPeriod)}
                    />
                    <Group gap="lg">
                      {historyType !== "Sent" && (
                        <LegendKey color={RECEIVED_COLOR} label="Received" />
                      )}
                      {historyType !== "Received" && <LegendKey color={SENT_COLOR} label="Sent" />}
                    </Group>
                  </Group>
                  {amountsHidden ? (
                    <Text c="var(--ink-2)" py={14}>
                      The chart is not shown while amounts are hidden.
                    </Text>
                  ) : bars.length > 0 ? (
                    <BarChart
                      h={200}
                      data={bars}
                      type="stacked"
                      yAxisLabel="NPT"
                      styles={{ axisLabel: { fill: "var(--ink-2)" } }}
                      // 30 day labels don't all fit: drop overlapping middle ticks but
                      // always keep both ends (the oldest day and "Today") anchored.
                      // The tooltip has every date, and the year of a month.
                      xAxisProps={{
                        interval: "preserveStartEnd",
                        tickFormatter: (label: string) =>
                          period.value === "months" ? label.slice(0, 3) : label,
                      }}
                      maxBarWidth={36}
                      yAxisProps={{
                        domain: [0, axis.max],
                        ticks: axis.ticks,
                        interval: 0,
                        tickFormatter: formatAxisTick,
                        width: 56,
                      }}
                      barProps={(item) => ({ shape: barShape(item.name) })}
                      dataKey="label"
                      valueFormatter={valueFormatter}
                      series={series}
                      tooltipProps={{
                        // Recharts lists tooltip rows in series order (bottom-to-top). Reverse
                        // them so the tooltip reads top-to-bottom, matching the stacked column.
                        content: ({ label, payload }: any) =>
                          payload && payload.length ? (
                            <ChartTooltip
                              label={label}
                              payload={[...payload].reverse()}
                              series={series}
                              valueFormatter={valueFormatter}
                            />
                          ) : null,
                      }}
                    />
                  ) : (
                    <Text c="var(--ink-2)" py={14}>
                      No activity in the last {period.label}.
                    </Text>
                  )}
                </div>
              )}
            </ActivityList>
          </ScrollArea>
        </Tabs.Panel>
        <Tabs.Panel value="utxos" className="page-tab-panel">
          <ScrollArea
            type="auto"
            scrollbarSize={8}
            style={{ flex: 1, minHeight: 0, marginRight: -24 }}
            styles={{ viewport: { paddingRight: 24 } }}
          >
            <Text c="var(--ink-2)" mb="md" maw={640}>
              Your balance is made up of individual coins called UTXOs (unspent transaction
              outputs). Select any below to spend them in a specific transaction.
            </Text>
            {utxosOpened && <NewUtxoTable />}
          </ScrollArea>
        </Tabs.Panel>
      </Tabs>
    </WithTitlePageHeader>
  );
}
