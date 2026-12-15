import Amount from "@/components/amount";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import TxOutputs from "@/components/tx-outputs";
import { MerageHistory } from "@/store/types";
import { formatExact } from "@/utils/format";
import { FocusTrap, Modal, ScrollArea, Text } from "@mantine/core";
import { IconClock } from "@tabler/icons-react";
import HistoryUtxoCard from "./history-utxo";

export interface ActivityDetail {
  history: MerageHistory;
  /** The row's title, e.g. "Received" or "Sent to Alice". */
  title: string;
  pending: boolean;
}

interface Props {
  detail: ActivityDetail | null;
  opened: boolean;
  onClose: () => void;
}

export default function DetailModal({ detail, opened, onClose }: Props) {
  const history = detail?.history;
  const incoming = !!history && !history.changeAmount.startsWith("-");
  const hasOutputs =
    !!history &&
    ((history.outputs && history.outputs.length > 0) ||
      (history.batchOutput && history.batchOutput.length > 0));

  return (
    <Modal
      opened={opened}
      size="lg"
      onClose={onClose}
      title={detail?.title ?? "Activity details"}
      scrollAreaComponent={ScrollArea.Autosize}
    >
      <FocusTrap.InitialFocus />
      {history && (
        <>
          <Text fz={26} fw={680} mb={2}>
            <Amount value={history.changeAmount} signed unit incoming={incoming} />
          </Text>
          {detail.pending && (
            <Tag tone="warning" icon={<IconClock size={13} />}>
              Awaiting confirmation
            </Tag>
          )}
          <div style={{ marginTop: 12, borderTop: "1px solid var(--line-2)", paddingTop: 6 }}>
            {history.timestamp ? (
              <div className="kv">
                <Text c="var(--ink-2)">{detail.pending ? "Sent" : "Time"}</Text>
                <Text>{formatExact(history.timestamp)}</Text>
              </div>
            ) : null}
            {history.height ? (
              <div className="kv">
                <Text c="var(--ink-2)">Block</Text>
                <Text>{history.height.toLocaleString("en-US")}</Text>
              </div>
            ) : null}
            {history.fee ? (
              <div className="kv">
                <Text c="var(--ink-2)">Network fee</Text>
                <Amount value={history.fee} unit />
              </div>
            ) : null}
            {history.priorityFee ? (
              <div className="kv">
                <Text c="var(--ink-2)">Priority fee</Text>
                <Amount value={history.priorityFee} unit />
              </div>
            ) : null}
            {history.txid ? (
              <div className="kv">
                <Text c="var(--ink-2)">Transaction ID</Text>
                <MonoText value={history.txid} copyLabel="Copy transaction ID" />
              </div>
            ) : null}
          </div>
          {hasOutputs && (
            <>
              <div className="section-label" style={{ margin: "16px 0 8px" }}>
                Outputs
              </div>
              <TxOutputs outputs={history.outputs ?? []} batchOutput={history.batchOutput} />
            </>
          )}
          {history.utxos.length > 0 && (
            <>
              <div className="section-label" style={{ margin: "16px 0 4px" }}>
                UTXO changes
              </div>
              <HistoryUtxoCard datas={history.utxos} />
            </>
          )}
        </>
      )}
    </Modal>
  );
}
