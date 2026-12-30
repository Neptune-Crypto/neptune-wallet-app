import { NETWORKS } from "@/constant";
import { useSettingActionData } from "@/store/settings/hooks";
import { Stack, Text } from "@mantine/core";
import {
  IconChevronRight,
  IconCode,
  IconPlus,
  IconRestore,
  IconShieldLock,
} from "@tabler/icons-react";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import CreatePage from "../create";
import ImportPage from "../import";
import BrandPane from "./component/brand-pane";
import classes from "./onboarding.module.css";

const POINTS = [
  { icon: IconShieldLock, text: "Only you hold the keys" },
  { icon: IconRestore, text: "Your backup is just 18 words" },
  { icon: IconCode, text: "All code is public on GitHub" },
];

export default function HomeScreen() {
  const [activityPage, setActivePage] = useState("");
  const [version, setVersion] = useState("");
  const { network } = useSettingActionData();
  const networkName = NETWORKS.find((item) => item.value === network)?.label ?? network;

  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);

  function onBackFunction() {
    setActivePage("");
  }

  if (activityPage === "create") {
    return <CreatePage onBack={onBackFunction} />;
  }
  if (activityPage === "import") {
    return <ImportPage onBack={onBackFunction} />;
  }
  return (
    <main className={classes.screen}>
      <BrandPane>
        <div>
          <h2>Private, future-proof digital money.</h2>
          <p>Hides who paid whom, and how much. Built to resist quantum computers.</p>
        </div>
        <div className={classes.points}>
          {POINTS.map(({ icon: Icon, text }) => (
            <div key={text}>
              <Icon size={18} />
              {text}
            </div>
          ))}
        </div>
      </BrandPane>
      <div className={classes.formPane}>
        <div className={classes.inner}>
          <h1>Welcome to Proteus Wallet</h1>
          <Stack gap={12}>
            <button
              type="button"
              className={classes.choice}
              data-main
              onClick={() => setActivePage("create")}
            >
              <i>
                <IconPlus size={22} />
              </i>
              <span>
                <b>Create a new wallet</b>
                Start fresh with a new seed phrase.
              </span>
              <IconChevronRight size={20} />
            </button>
            <button
              type="button"
              className={classes.choice}
              onClick={() => setActivePage("import")}
            >
              <i>
                <IconRestore size={22} />
              </i>
              <span>
                <b>Restore from a seed phrase</b>
                For a wallet you already have.
              </span>
              <IconChevronRight size={20} />
            </button>
          </Stack>
          <Text fz={13} c="var(--ink-3)" mt={26}>
            {[networkName, version && `version ${version}`].filter(Boolean).join(" · ")}
          </Text>
        </div>
      </div>
    </main>
  );
}
