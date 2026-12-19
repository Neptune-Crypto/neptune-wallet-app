import Amount from "@/components/amount";
import { HistoryUtxo } from "@/store/types";
import { Box, Text } from "@mantine/core";

/**
 * The wallet's coins this transaction moved: those it spent, and those it
 * received or got back as change.
 */
export default function HistoryUtxoCard({
  datas,
  incoming,
}: {
  datas: HistoryUtxo[];
  incoming: boolean;
}) {
  return (
    <Box>
      {datas.map((item, index) => {
        const added = Number(item.amount) > 0;
        return (
          <div className="kv" key={index}>
            <Text c="var(--ink-2)">
              {added ? (incoming ? "Received" : "Back as change") : "Spent"}
            </Text>
            <Amount value={item.amount} signed unit incoming={added} />
          </div>
        );
      })}
    </Box>
  );
}
