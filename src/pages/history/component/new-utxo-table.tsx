import Amount from "@/components/amount";
import EmptyTable from "@/components/empty-table";
import InfoHint from "@/components/info-hint";
import MonoText from "@/components/mono-text";
import { queryAvailableUtxosList, utxosKey } from "@/store/history/history-slice";
import { useAvailableUtxos, useLoadingAvailableUtxos, useUtxosFor } from "@/store/history/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { UtxoItem } from "@/store/types";
import { useCurrentWalledId } from "@/store/wallet/hooks";
import { bigNumberPlusToString } from "@/utils/common";
import { formatDay, formatExact } from "@/utils/format";
import { useListRefresh } from "@/utils/use-list-refresh";
import { useRowsShown } from "@/utils/use-rows-shown";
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
import { IconArrowUpRight } from "@tabler/icons-react";
import { createContext, memo, useCallback, useContext, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import ListFrame from "./list-frame";

// As wide as "Yesterday, 04:44", the longest text, so that rows added later do
// not shift the columns.
function DayCell({ timestamp }: { timestamp: number }) {
  return (
    <Tooltip label={formatExact(timestamp)}>
      <Text span display="inline-block" miw={114}>
        {formatDay(timestamp)}
      </Text>
    </Tooltip>
  );
}

interface CoinRowProps extends UtxoItem {
  selected: boolean;
  showLock: boolean;
  onToggle: (id: string) => void;
}

// Takes the coin's fields as props: a refresh makes a new object for every coin,
// and memo then still sees which rows are unchanged.
const CoinRow = memo(function CoinRow({ selected, showLock, onToggle, ...coin }: CoinRowProps) {
  return (
    <Table.Tr>
      <Table.Td>
        <Checkbox
          aria-label="Select row"
          disabled={coin.locked}
          styles={{ input: { cursor: coin.locked ? "not-allowed" : "pointer" } }}
          checked={selected}
          onChange={() => onToggle(coin.id)}
        />
      </Table.Td>
      <Table.Td className="wide-only">
        {Number(coin.confirm_height).toLocaleString("en-US")}
      </Table.Td>
      <Table.Td ta="right">
        <Amount value={coin.amount} fw={620} />
      </Table.Td>
      <Table.Td>
        <MonoText value={coin.hash} chars={8} copyLabel="Copy hash" />
      </Table.Td>

      {/* Only rendered when locked coins are shown at all: with the default
          filter every visible row is spendable and the column would be noise.
          Expired locks keep a past release_date but locked=false, so key off
          the flag and stale dates never show. */}
      {showLock && (
        <Table.Td>
          {coin.locked && coin.release_date ? (
            <DayCell timestamp={coin.release_date} />
          ) : (
            <Text span fz={13} c="var(--ink-3)">
              Not locked
            </Text>
          )}
        </Table.Td>
      )}
      <Table.Td>
        <DayCell timestamp={coin.confirm_timestamp} />
      </Table.Td>
    </Table.Tr>
  );
});

interface CoinTableState {
  /** The rows to draw. */
  coins: UtxoItem[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  allSelected: boolean;
  someSelected: boolean;
  onToggleAll: () => void;
}

// Mantine's Table draws every cell again when it renders. The parts that change
// read this instead of props, so that the table around them does not render.
const CoinTableContext = createContext<CoinTableState | null>(null);

function SelectAllCoins() {
  const { allSelected, someSelected, onToggleAll } = useContext(CoinTableContext)!;
  return (
    <Checkbox
      // Keeps this header as high as those of the other tables.
      my={-2}
      aria-label="Select all coins"
      styles={{ input: { cursor: "pointer" } }}
      checked={allSelected}
      indeterminate={someSelected && !allSelected}
      onChange={onToggleAll}
    />
  );
}

function CoinRows({ showLock }: { showLock: boolean }) {
  const { coins, selectedIds, onToggle } = useContext(CoinTableContext)!;
  return coins.map((coin) => (
    <CoinRow
      key={coin.id}
      {...coin}
      selected={selectedIds.has(coin.id)}
      showLock={showLock}
      onToggle={onToggle}
    />
  ));
}

const CoinTable = memo(function CoinTable({ showLock }: { showLock: boolean }) {
  return (
    <Table stickyHeader>
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={46}>
            <SelectAllCoins />
          </Table.Th>
          <Table.Th className="wide-only">Block</Table.Th>
          <Table.Th ta="right">Amount (NPT)</Table.Th>
          <Table.Th>Hash</Table.Th>
          {showLock && (
            // Without the hint button's name, which a screen reader would repeat for every cell.
            <Table.Th aria-label="Locked until">
              <Flex align="center" gap={4}>
                Locked until
                <InfoHint
                  topic="Locked until"
                  hint="Time-locked coins cannot be spent or selected until this date has passed."
                />
              </Flex>
            </Table.Th>
          )}
          <Table.Th>Confirmed</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        <CoinRows showLock={showLock} />
      </Table.Tbody>
    </Table>
  );
});

function totalOf(coins: UtxoItem[]): string {
  return coins.reduce((sum, coin) => bigNumberPlusToString(sum, coin.amount), "0");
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

  const [containLocked, setContainLocked] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const toggle = useCallback((id: string) => {
    setSelectedIds((last) => {
      const next = new Set(last);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const listKey = utxosKey({ addressId, sortType, containLocked });
  useListRefresh(`${serverUrl} ${listKey}`, () => {
    dispatch(queryAvailableUtxosList({ serverUrl, addressId, sortType, containLocked }));
  });
  const { shown, more } = useRowsShown(listKey, availableUtxos.length);

  function navigateToSend() {
    // Pass the full selected UTXOs (id + amount) so the Send page has their
    // values directly, instead of re-looking them up from the store there.
    navigate("/send", { state: selectedCoins });
  }

  // From all coins, not only the rows shown.
  const selectedCoins = availableUtxos.filter((coin) => selectedIds.has(coin.id));
  const selectable = availableUtxos.filter((coin) => !coin.locked);
  const allSelected = selectable.length > 0 && selectable.every((coin) => selectedIds.has(coin.id));
  const totalAmount = useMemo(() => totalOf(availableUtxos), [availableUtxos]);
  const utxoCount = availableUtxos.length;

  return (
    <Flex direction={"column"} gap={12} flex={1} mih={0}>
      <div>
        {/* A selection takes the place of the introduction, two lines high, so
            nothing moves. */}
        <Flex align="center" gap={14} h={44} mb={6}>
          {selectedCoins.length > 0 ? (
            <>
              <Text c="var(--ink-2)">
                {selectedCoins.length} selected, worth{" "}
                <Text span fw={620} c="var(--ink)">
                  <Amount value={totalOf(selectedCoins)} unit />
                </Text>
              </Text>
              <Button
                size="xs"
                leftSection={<IconArrowUpRight size={15} />}
                onClick={navigateToSend}
              >
                Send selected
              </Button>
              <Button size="xs" variant="subtle" ml={-8} onClick={() => setSelectedIds(new Set())}>
                Clear
              </Button>
            </>
          ) : (
            <Text c="var(--ink-2)" maw={640}>
              Your balance is made up of individual coins called UTXOs (unspent transaction
              outputs). Select any below to spend them in a specific transaction.
            </Text>
          )}
        </Flex>
        <Flex justify="space-between" align="center" mih={36} gap={16}>
          <Text c="var(--ink-2)">
            {utxoCount > 0 && (
              <>
                {utxoCount} {utxoCount === 1 ? "coin" : "coins"}, worth{" "}
                <Text span fw={620} c="var(--ink)">
                  <Amount value={totalAmount} unit />
                </Text>
              </>
            )}
          </Text>
          <Flex align="center" gap={18} style={{ flexShrink: 0 }}>
            <Switch
              label="Include locked"
              labelPosition="left"
              checked={containLocked}
              onChange={(event) => {
                setContainLocked(event.currentTarget.checked);
              }}
            />
            {utxoCount > 0 && (
              <Flex align="center" gap={8}>
                <Text c="var(--ink-2)" className="wide-only">
                  Sort by
                </Text>
                <SegmentedControl
                  aria-label="Sort by"
                  data={[
                    { value: "Amount", label: "Amount" },
                    { value: "Date", label: "Confirmed" },
                  ]}
                  value={sortType}
                  onChange={setSortType}
                />
              </Flex>
            )}
          </Flex>
        </Flex>
      </div>
      <ListFrame list={listKey}>
        <Box pos="relative" mih={120}>
          {/* A refresh of the same list keeps its rows in view. For another account,
              order or filter, the old rows stay covered until the new list arrives. */}
          <LoadingOverlay
            visible={loading && (availableUtxos.length === 0 || utxosFor !== listKey)}
            zIndex={10}
            overlayProps={{ radius: 14, blur: 2 }}
          />
          {availableUtxos.length > 0 ? (
            <CoinTableContext.Provider
              value={{
                coins: availableUtxos.slice(0, shown),
                selectedIds,
                onToggle: toggle,
                allSelected,
                someSelected: selectedCoins.length > 0,
                onToggleAll: () =>
                  setSelectedIds(new Set(allSelected ? [] : selectable.map((coin) => coin.id))),
              }}
            >
              <CoinTable showLock={containLocked} />
            </CoinTableContext.Provider>
          ) : (
            !loading && <EmptyTable message="No coins yet" />
          )}
          {more}
        </Box>
      </ListFrame>
    </Flex>
  );
}
