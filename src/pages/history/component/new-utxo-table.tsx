import Amount from "@/components/amount";
import EmptyTable from "@/components/empty-table";
import MonoText from "@/components/mono-text";
import { queryAvailableUtxosList, utxosKey } from "@/store/history/history-slice";
import { useAvailableUtxos, useLoadingAvailableUtxos, useUtxosFor } from "@/store/history/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { bigNumberPlusToString } from "@/utils/common";
import { formatDay, formatExact } from "@/utils/format";
import {
  Box,
  Button,
  Checkbox,
  Flex,
  LoadingOverlay,
  SegmentedControl,
  Switch,
  Table,
  Text,
  Tooltip,
} from "@mantine/core";
import { IconArrowUpRight, IconInfoCircle } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

function DayCell({ timestamp }: { timestamp: number }) {
  return (
    <Tooltip label={formatExact(timestamp)} withArrow openDelay={300}>
      <Text span>{formatDay(timestamp)}</Text>
    </Tooltip>
  );
}

export default function NewUtxoTable() {
  const loading = useLoadingAvailableUtxos();
  const utxosFor = useUtxosFor();
  const availableUtxos = useAvailableUtxos();
  const navigate = useNavigate();
  const [sortType, setSortType] = useState<string>("Amount");

  const addressId = useCurrentWalledId();
  const { serverUrl } = useSettingActionData();
  const dispatch = useAppDispatch();

  const latestBlock = useLatestBlock();
  const syncedBlock = useSyncedBlock();
  const [containLocked, setContainLocked] = useState(false);

  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  useEffect(() => {
    if (latestBlock && syncedBlock && latestBlock <= syncedBlock) {
      dispatch(queryAvailableUtxosList({ serverUrl, addressId, sortType, containLocked }));
    }
  }, [latestBlock, syncedBlock, addressId, containLocked]);

  useEffect(() => {
    dispatch(queryAvailableUtxosList({ serverUrl, addressId, sortType, containLocked }));
  }, [sortType, serverUrl]);
  const rows =
    availableUtxos &&
    availableUtxos.map((element) => (
      <Table.Tr key={element.id}>
        <Table.Td>
          <Checkbox
            aria-label="Select row"
            disabled={element.locked}
            styles={{ input: { cursor: element.locked ? "not-allowed" : "pointer" } }}
            checked={selectedRows.includes(element.id)}
            onChange={(event) =>
              setSelectedRows(
                event.currentTarget.checked
                  ? [...selectedRows, element.id]
                  : selectedRows.filter((position) => position !== element.id)
              )
            }
          />
        </Table.Td>
        <Table.Td className="wide-only">
          {Number(element.confirm_height).toLocaleString("en-US")}
        </Table.Td>
        <Table.Td ta="right">
          <Amount value={element.amount} fw={620} />
        </Table.Td>
        <Table.Td>
          <MonoText value={element.hash} chars={8} copyLabel="Copy hash" />
        </Table.Td>

        {/* Only rendered when locked coins are shown at all: with the default
            filter every visible row is spendable and the column would be noise.
            Expired locks keep a past release_date but locked=false, so key off
            the flag and stale dates never show. */}
        {containLocked && (
          <Table.Td>
            {element.locked && element.release_date ? (
              <DayCell timestamp={element.release_date} />
            ) : (
              <Text span fz={13} c="var(--ink-3)">
                Not locked
              </Text>
            )}
          </Table.Td>
        )}
        <Table.Td>
          <DayCell timestamp={element.confirm_timestamp} />
        </Table.Td>
      </Table.Tr>
    ));

  function navigateToSend() {
    // Pass the full selected UTXOs (id + amount) so the Send page has their
    // values directly, instead of re-looking them up from the store there.
    const selected = (availableUtxos ?? []).filter((u) => selectedRows.includes(u.id));
    navigate("/send", { state: selected });
  }

  const selectableIds = (availableUtxos ?? []).filter((u) => !u.locked).map((u) => u.id);
  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedRows.includes(id));
  const totalAmount = (availableUtxos ?? []).reduce(
    (sum, u) => bigNumberPlusToString(sum, u.amount),
    "0"
  );
  const utxoCount = availableUtxos?.length ?? 0;
  // Same summation as the totals line above, filtered to the selected rows.
  const selectedTotal = (availableUtxos ?? [])
    .filter((u) => selectedRows.includes(u.id))
    .reduce((sum, u) => bigNumberPlusToString(sum, u.amount), "0");

  return (
    <Flex direction={"column"} gap={12}>
      <Flex direction={"row"} justify={"space-between"} align={"center"} mih={36} gap={16}>
        <Flex direction={"row"} align={"center"} gap={14}>
          {selectedRows.length > 0 ? (
            <>
              <Text c="var(--ink-2)">
                {selectedRows.length} selected, worth{" "}
                <Text span fw={620} c="var(--ink)">
                  <Amount value={selectedTotal} unit />
                </Text>
              </Text>
              <Button
                size="xs"
                leftSection={<IconArrowUpRight size={15} />}
                onClick={navigateToSend}
              >
                Send selected
              </Button>
            </>
          ) : (
            utxoCount > 0 && (
              <Text c="var(--ink-2)">
                {utxoCount} {utxoCount === 1 ? "UTXO" : "UTXOs"}, worth{" "}
                <Text span fw={620} c="var(--ink)">
                  <Amount value={totalAmount} unit />
                </Text>
              </Text>
            )
          )}
        </Flex>
        <Flex justify={"end"} align={"center"} gap={18}>
          <Switch
            label="Include locked"
            labelPosition="left"
            checked={containLocked}
            onChange={(event) => {
              setContainLocked(event.currentTarget.checked);
            }}
          />
          {utxoCount > 0 && (
            <Flex direction={"row"} align={"center"} gap={8}>
              <Text c="var(--ink-2)">Sort by</Text>
              <SegmentedControl
                size="xs"
                aria-label="Sort by"
                data={["Amount", "Date"]}
                value={sortType}
                onChange={setSortType}
              />
            </Flex>
          )}
        </Flex>
      </Flex>
      <Box pos="relative" className="panel panel-clip" mih={120} style={{ overflowX: "auto" }}>
        {/* A refresh of the same list keeps its rows; another account's or
            order's rows stay hidden until the new list arrives. */}
        <LoadingOverlay
          visible={
            loading &&
            (availableUtxos.length === 0 ||
              utxosFor !== utxosKey({ addressId, sortType, containLocked }))
          }
          zIndex={10}
          overlayProps={{ radius: 14, blur: 2 }}
        />
        {availableUtxos && availableUtxos.length > 0 ? (
          <Table stickyHeaderOffset={0} stickyHeader>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={46}>
                  <Checkbox
                    aria-label="Select all UTXOs"
                    styles={{ input: { cursor: "pointer" } }}
                    checked={allSelected}
                    indeterminate={selectedRows.length > 0 && !allSelected}
                    onChange={() => setSelectedRows(allSelected ? [] : selectableIds)}
                  />
                </Table.Th>
                <Table.Th className="wide-only">Block</Table.Th>
                <Table.Th ta="right">Amount (NPT)</Table.Th>
                <Table.Th>Hash</Table.Th>
                {containLocked && (
                  <Table.Th>
                    <Flex align="center" gap={4}>
                      Locked until
                      <Tooltip
                        label="Time-locked coins can't be spent or selected until this date has passed."
                        multiline
                        w={240}
                        withArrow
                        position="top"
                      >
                        <IconInfoCircle size={14} color="var(--ink-3)" style={{ cursor: "help" }} />
                      </Tooltip>
                    </Flex>
                  </Table.Th>
                )}
                <Table.Th>Confirmed</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>{rows}</Table.Tbody>
          </Table>
        ) : (
          // "UTXOs", not "transactions": this tab lists coins, matching the tab
          // label and the explainer above it.
          !loading && <EmptyTable message="No UTXOs yet" />
        )}
      </Box>
    </Flex>
  );
}
