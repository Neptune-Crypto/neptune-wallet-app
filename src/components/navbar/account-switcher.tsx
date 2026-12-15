import { useAppDispatch } from "@/store/hooks";
import { useCurrentWalledId, useWallets } from "@/store/wallet/hooks";
import { queryWallets } from "@/store/wallet/wallet-slice";
import { useSwitchAccount } from "@/utils/use-switch-account";
import { Box, Group, Menu, Text, UnstyledButton } from "@mantine/core";
import { IconCheck, IconChevronDown } from "@tabler/icons-react";
import { useEffect } from "react";
import classes from "./navbar.module.css";

// Active-account indicator + switcher, shown at the top of the sidebar so the
// current account is visible on every page and can be changed from anywhere.
export default function AccountSwitcher() {
  const wallets = useWallets();
  const currentWalletID = useCurrentWalledId();
  const dispatch = useAppDispatch();
  const current = wallets.find((w) => w.id === currentWalletID);

  // Ensure the account list is loaded even if the user lands on a non-wallet page.
  useEffect(() => {
    dispatch(queryWallets());
  }, [dispatch]);

  const { switchAccount: changeWallet } = useSwitchAccount();

  return (
    <Box px={12}>
      <Menu shadow="md" width="target" position="bottom" withinPortal>
        <Menu.Target>
          <UnstyledButton className={classes.accountSwitcher}>
            <Group gap={8} wrap="nowrap">
              <Text size="sm" fw={560} truncate style={{ flex: 1, minWidth: 0 }}>
                {current?.name ?? "—"}
              </Text>
              <IconChevronDown size={16} style={{ flexShrink: 0, opacity: 0.7 }} />
            </Group>
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown>
          {wallets.map((w) => (
            <Menu.Item
              key={w.id}
              onClick={() => changeWallet(w)}
              rightSection={w.id === currentWalletID ? <IconCheck size={16} /> : undefined}
            >
              {w.name}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    </Box>
  );
}
