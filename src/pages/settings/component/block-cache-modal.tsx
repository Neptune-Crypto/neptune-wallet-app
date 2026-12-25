import { delete_cache } from "@/commands/config";
import DialogFooter from "@/components/dialog-footer";
import EmptyTable from "@/components/empty-table";
import { useAppDispatch } from "@/store/hooks";
import { useCacheFiles } from "@/store/settings/hooks";
import { queryDiskCacheFiles } from "@/store/settings/settings-slice";
import { BlockCacheFile } from "@/store/types";
import { formatSize } from "@/utils/format";
import { notify } from "@/utils/notify";
import { Button, FocusTrap, Modal, ScrollArea, Table, Text } from "@mantine/core";
import { useEffect, useState } from "react";

export default function BlockCacheModal({ opened, close }: { opened: boolean; close: () => void }) {
  const files = useCacheFiles();
  const dispatch = useAppDispatch();
  const [deletingAll, setDeletingAll] = useState(false);
  useEffect(() => {
    if (opened) {
      dispatch(queryDiskCacheFiles());
    }
  }, [dispatch, opened]);

  async function deleteFiles(paths: string[]) {
    try {
      await delete_cache(paths);
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't delete the blocks");
    }
    // After an error too, as some files may be gone.
    await dispatch(queryDiskCacheFiles());
  }

  async function deleteAll() {
    setDeletingAll(true);
    await deleteFiles(files.map((file) => file.path));
    setDeletingAll(false);
  }

  return (
    <Modal
      opened={opened}
      onClose={close}
      title="Block cache"
      scrollAreaComponent={ScrollArea.Autosize}
    >
      <FocusTrap.InitialFocus />
      {files.length > 0 ? (
        <>
          <Text c="var(--ink-2)" mb={8}>
            Downloaded blocks, {formatSize(files.reduce((sum, file) => sum + file.size, 0))} on
            disk. Deleting them does not affect your coins or history. The wallet downloads them
            again when a scan needs them.
          </Text>
          <Table horizontalSpacing={0} verticalSpacing={9}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Blocks</Table.Th>
                <Table.Th ta="right">Size</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {files.map((file) => (
                <CacheFileRow
                  key={file.path}
                  file={file}
                  disabled={deletingAll}
                  onDelete={() => deleteFiles([file.path])}
                />
              ))}
            </Table.Tbody>
          </Table>
        </>
      ) : (
        <EmptyTable message="No blocks on disk" />
      )}
      <DialogFooter>
        {files.length > 0 && (
          <Button variant="default" loading={deletingAll} onClick={deleteAll}>
            Delete all
          </Button>
        )}
        <Button onClick={close}>Close</Button>
      </DialogFooter>
    </Modal>
  );
}

function CacheFileRow({
  file,
  disabled,
  onDelete,
}: {
  file: BlockCacheFile;
  disabled: boolean;
  onDelete: () => Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  const blocks = `${file.range[0].toLocaleString("en-US")} to ${(file.range[1] - 1).toLocaleString("en-US")}`;
  async function deleteFile() {
    setLoading(true);
    await onDelete();
    setLoading(false);
  }
  return (
    <Table.Tr>
      <Table.Td>{blocks}</Table.Td>
      <Table.Td ta="right" style={{ fontVariantNumeric: "tabular-nums" }}>
        {formatSize(file.size)}
      </Table.Td>
      <Table.Td ta="right">
        <Button
          variant="default"
          size="xs"
          aria-label={`Delete blocks ${blocks}`}
          loading={loading}
          disabled={disabled}
          onClick={deleteFile}
        >
          Delete
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}
