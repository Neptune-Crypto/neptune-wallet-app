import { delete_cache } from "@/commands/config";
import DialogFooter from "@/components/dialog-footer";
import EmptyTable from "@/components/empty-table";
import { NETWORKS } from "@/constant";
import { useAppDispatch } from "@/store/hooks";
import { useCacheFiles } from "@/store/settings/hooks";
import { queryDiskCacheFiles } from "@/store/settings/settings-slice";
import { BlockCacheFile } from "@/store/types";
import { notify } from "@/utils/notify";
import { Button, FocusTrap, Modal, ScrollArea, Table, Text } from "@mantine/core";
import { useEffect, useState } from "react";

export default function BlockCacheModal({ opened, close }: { opened: boolean; close: () => void }) {
  const cacheFiles = useCacheFiles();
  const dispatch = useAppDispatch();
  useEffect(() => {
    if (opened) {
      dispatch(queryDiskCacheFiles());
    }
  }, [dispatch, opened]);
  const rows =
    cacheFiles && cacheFiles.map((item, index) => <ChacheFileItem key={index} item={item} />);
  return (
    <Modal
      opened={opened}
      onClose={close}
      title="Block cache"
      scrollAreaComponent={ScrollArea.Autosize}
    >
      <FocusTrap.InitialFocus />
      <Text c="var(--ink-2)" mb={8}>
        Downloaded blocks kept on disk. A deleted file is downloaded again when a sync needs it.
      </Text>
      {cacheFiles && cacheFiles.length > 0 ? (
        <Table horizontalSpacing={0} verticalSpacing={9} highlightOnHover={false}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Network</Table.Th>
              <Table.Th>Blocks</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>{rows}</Table.Tbody>
        </Table>
      ) : (
        <EmptyTable message="No cache files" />
      )}
      <DialogFooter>
        <Button variant="default" onClick={close}>
          Close
        </Button>
      </DialogFooter>
    </Modal>
  );
}

function ChacheFileItem({ item }: { item: BlockCacheFile }) {
  const dispatch = useAppDispatch();
  const [loading, setLoading] = useState(false);
  async function deleteCache() {
    setLoading(true);
    try {
      await delete_cache(item.path);
      dispatch(queryDiskCacheFiles());
      notify.success("Cache file deleted");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't delete cache file");
    }
    setLoading(false);
  }
  return (
    <Table.Tr>
      <Table.Td>
        {NETWORKS.find((network) => network.value === item.network)?.label ?? item.network}
      </Table.Td>
      <Table.Td>
        {item.range && item.range.length > 1
          ? `${item.range[0].toLocaleString("en-US")} to ${item.range[1].toLocaleString("en-US")}`
          : "Unknown"}
      </Table.Td>
      <Table.Td ta="right">
        <Button variant="default" size="xs" loading={loading} onClick={() => deleteCache()}>
          Delete
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}
