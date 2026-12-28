import { NETWORKS } from "@/constant";
import { useSettingActionData } from "@/store/settings/hooks";
import { Button, Stack, Text } from "@mantine/core";
import { IconCode, IconDownload, IconPlus, IconRestore, IconShieldLock } from "@tabler/icons-react";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import CreatePage from "../create";
import ImportPage from "../import";
import classes from "./onboarding.module.css";

const POINTS = [
  {
    icon: IconShieldLock,
    title: "Only you hold the keys",
    text: "They are made and kept on this computer.",
  },
  {
    icon: IconRestore,
    title: "Your backup fits on paper",
    text: "18 words bring your money back.",
  },
  {
    icon: IconCode,
    title: "Built in the open",
    text: "Open source: every line of code is on GitHub.",
  },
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
      <div className={classes.brandPane} data-tauri-drag-region>
        <div className={classes.brandName}>
          <img src="/neptune-logo.svg" width={44} height={44} alt="" />
          Neptune Cash
        </div>
        <div>
          <h2>Private, future-proof digital money.</h2>
          <p>Hides who paid whom, and how much. Built to resist quantum computers.</p>
        </div>
        <div className={classes.points}>
          {POINTS.map(({ icon: Icon, title, text }) => (
            <div key={title}>
              <Icon size={18} />
              <span>
                <b>{title}</b>
                {text}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className={classes.formPane}>
        <div className={classes.inner}>
          <h1>Welcome to Neptune Wallet</h1>
          <p className={classes.lead}>
            Have pen and paper ready: a new wallet comes with 18 words to write down.
          </p>
          <Stack gap={12}>
            <Button
              size="lg"
              fz={15}
              leftSection={<IconPlus size={18} />}
              onClick={() => setActivePage("create")}
            >
              Create a new wallet
            </Button>
            <Button
              size="lg"
              fz={15}
              variant="default"
              leftSection={<IconDownload size={18} />}
              onClick={() => setActivePage("import")}
            >
              Restore from a seed phrase
            </Button>
          </Stack>
          <Text fz={13} c="var(--ink-3)" mt={26}>
            {[networkName, version && `version ${version}`].filter(Boolean).join(" · ")}
          </Text>
        </div>
      </div>
    </main>
  );
}
