import { ActionIcon, Menu } from "@mantine/core";
import {
  IconDots,
  IconFileImport,
  IconKey,
  IconPencil,
  IconSwitchHorizontal,
  IconTrash,
} from "@tabler/icons-react";

// Items are in order of use, one line each; anything an item needs to explain
// is said in the dialog it opens. The destructive item sits last, set apart.
export default function ActionMenu({
  isCurrentWallet,
  switchWallet,
  renameWallet,
  removeWallet,
  exportWallet,
  importRandomness,
}: {
  isCurrentWallet: boolean;
  switchWallet: () => void;
  renameWallet: () => void;
  removeWallet: () => void;
  exportWallet: () => void;
  importRandomness: () => void;
}) {
  return (
    <Menu width={236} position="bottom-end">
      <Menu.Target>
        <ActionIcon aria-label="Account actions">
          <IconDots size={17} />
        </ActionIcon>
      </Menu.Target>

      <Menu.Dropdown>
        <Menu.Item
          disabled={isCurrentWallet}
          leftSection={<IconSwitchHorizontal size={17} />}
          onClick={switchWallet}
        >
          Switch to this account
        </Menu.Item>
        <Menu.Item leftSection={<IconPencil size={17} />} onClick={renameWallet}>
          Rename
        </Menu.Item>
        <Menu.Item leftSection={<IconKey size={17} />} onClick={exportWallet}>
          View seed phrase
        </Menu.Item>
        <Menu.Item leftSection={<IconFileImport size={17} />} onClick={importRandomness}>
          Import randomness file
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item color="red" leftSection={<IconTrash size={17} />} onClick={removeWallet}>
          Delete account
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
