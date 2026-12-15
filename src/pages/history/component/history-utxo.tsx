import Amount from "@/components/amount";
import { HistoryUtxo } from "@/store/types";
import { Table } from "@mantine/core";

export default function HistoryUtxoCard({ datas }: { datas: HistoryUtxo[] }) {
  const rows = datas.map((item, index) => (
    <Table.Tr key={index}>
      <Table.Td>{Number(item.id).toLocaleString("en-US")}</Table.Td>
      <Table.Td ta="right">
        <Amount value={item.amount} signed incoming={Number(item.amount) > 0} fw={620} />
      </Table.Td>
    </Table.Tr>
  ));

  return (
    <Table verticalSpacing={9} horizontalSpacing={0} highlightOnHover={false}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>ID</Table.Th>
          <Table.Th ta="right">Amount (NPT)</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>{rows}</Table.Tbody>
    </Table>
  );
}
