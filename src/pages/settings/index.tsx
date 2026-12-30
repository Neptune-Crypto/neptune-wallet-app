import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import { useUpdate } from "@/components/update/update-context";
import UpdateDot from "@/components/update/update-dot";
import { useAppDispatch } from "@/store/hooks";
import { querySettingActionData } from "@/store/settings/settings-slice";
import { ScrollArea, Tabs } from "@mantine/core";
import { useEffect, useState } from "react";
import { AboutView } from "../about";
import { LogView } from "../log";
import SettingList from "./component/setting-list";
export default function SettingsPage() {
  const dispatch = useAppDispatch();
  const update = useUpdate();
  const [activeTab, setActiveTab] = useState<string | null>("general");
  useEffect(() => {
    dispatch(querySettingActionData());
  }, []);
  return (
    <WithTitlePageHeader title="Settings">
      <Tabs
        value={activeTab}
        onChange={setActiveTab}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="general">General</Tabs.Tab>
          <Tabs.Tab value="logs">Logs</Tabs.Tab>
          <Tabs.Tab value="about" rightSection={update.status === "available" && <UpdateDot />}>
            About
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="general" className="page-tab-panel">
          <ScrollArea
            type="auto"
            scrollbarSize={8}
            style={{ flex: 1, minHeight: 0, marginRight: -24 }}
            styles={{ viewport: { paddingRight: 24 } }}
          >
            <SettingList />
          </ScrollArea>
        </Tabs.Panel>
        {/* keepMounted={false}: LogView must mount when the tab opens, not hidden at
            page load: its scroll-to-bottom needs real layout heights, and this also
            stops the 1s log polling while on the other tabs. */}
        <Tabs.Panel value="logs" className="page-tab-panel" keepMounted={false}>
          <LogView />
        </Tabs.Panel>
        <Tabs.Panel value="about" className="page-tab-panel">
          <AboutView />
        </Tabs.Panel>
      </Tabs>
    </WithTitlePageHeader>
  );
}
