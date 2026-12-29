import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock, useSyncedBlock } from "@/store/sync/hooks";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { Flex } from "@mantine/core";
import { useEffect } from "react";
import AddAccountButton from "./component/add-account-button";
import BalanceCard from "./component/balanceCard";
import SentNote from "./component/sent-note";
import WalletTable from "./component/walletTable";

export default function WalletPage() {
  const { serverUrl } = useSettingActionData();
  const dispatch = useAppDispatch();
  const latestBlock = useLatestBlock();
  const syncedBlock = useSyncedBlock();
  useEffect(() => {
    dispatch(queryWallets());
    dispatch(queryWalletBalance({ serverUrl }));
  }, [dispatch, serverUrl]);

  useEffect(() => {
    if (latestBlock && syncedBlock && latestBlock === syncedBlock) {
      dispatch(queryWalletBalance({ serverUrl }));
    }
  }, [latestBlock, syncedBlock]);

  return (
    <WithTitlePageHeader title="Wallet" buttons={<AddAccountButton />}>
      {/* A wider gap than inside either block, so the active account and the
          list of accounts read as two groups. */}
      <Flex direction={"column"} style={{ width: "100%", flex: 1, minHeight: 0 }} gap={28}>
        <div>
          <BalanceCard />
          <SentNote />
        </div>
        <WalletTable />
      </Flex>
    </WithTitlePageHeader>
  );
}
