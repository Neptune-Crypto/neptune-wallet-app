import RustySessionStore from "@/commands/store";
import { lockWallet } from "@/store/auth/auth-slice";
import { useAuth } from "@/store/auth/hooks";
import { useSending } from "@/store/execution/hooks";
import { useAppDispatch } from "@/store/hooks";
import { formatClock } from "@/utils/format";
import { notify } from "@/utils/notify";
import { useNow } from "@/utils/use-now";
import { Box, Flex, Group, Image, Loader, Space, UnstyledButton } from "@mantine/core";
import { IconLock } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { bottomLinkdata, linkdata } from "../../routers";
import { LinksGroup } from "../base/navbar-links-group";
import SyncBlockCard from "../card/sync-block-card";
import { useUpdate } from "../update/update-context";
import UpdateDot from "../update/update-dot";
import AccountSwitcher from "./account-switcher";
import classes from "./navbar.module.css";

// Shown on the Send item, so a send in progress is visible from every page.
function SendTimer({ startedAt }: { startedAt: number }) {
  const now = useNow();
  return (
    <span className={classes.sendTimer} aria-label="Sending in progress">
      <Loader size={12} color="#fff" />
      {formatClock((now - startedAt) / 1000)}
    </span>
  );
}

function Navbar() {
  const [active, setActive] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { hasPassword } = useAuth();
  const sending = useSending();
  const update = useUpdate();

  async function handleLock() {
    try {
      await dispatch(lockWallet()).unwrap();
    } catch (error: any) {
      notify.error(error, "The wallet is still unlocked.", "Couldn't lock wallet", {
        id: "lock-error",
      });
    }
  }
  useEffect(() => {
    if (location && location.pathname) {
      setActive(location.pathname);
      RustySessionStore.set("currentPage", location.pathname);
    }
  }, [location]);
  useEffect(() => {
    navigateChange();
  }, []);

  async function navigateChange() {
    let currentPage = await RustySessionStore.get("currentPage");
    if (currentPage && currentPage !== location.pathname) {
      navigate(currentPage);
    } else if (!currentPage) {
      navigate("/wallet");
    }
  }

  const renderLinks = (items: typeof linkdata) =>
    items.map((item) => (
      <LinksGroup
        active={active}
        changeActive={function (active: string): void {
          setActive(active);
        }}
        {...item}
        key={item.label}
        badge={item.href === "/settings" && update.status === "available" && <UpdateDot />}
        rightSection={
          item.href === "/send" && sending ? <SendTimer startedAt={sending.startedAt} /> : undefined
        }
      />
    ));
  const links = renderLinks(linkdata);
  const bottomLinks = renderLinks(bottomLinkdata);

  return (
    <Box>
      <Group visibleFrom="sm">
        <nav data-tauri-drag-region className={classes.navbar}>
          <Space data-tauri-drag-region h={44} />
          <Flex justify={"center"} align={"center"}>
            {/* N monogram (white-filled SVG — crisp at any DPI; the app name stays
                on the lock screen and window title). Purely decorative — no click
                handler, and drag-region so this strip stays draggable. */}
            <Image
              src={"/neptune-logo.svg?v=3"}
              alt=""
              data-tauri-drag-region
              w={44}
              h={44}
              fit="contain"
            />
          </Flex>
          <Space data-tauri-drag-region h={16} />
          <AccountSwitcher />
          <Space h={16} />
          <div data-tauri-drag-region className={`${classes.navbarMain} ${classes.links}`}>
            {links}
          </div>
          <div className={classes.links}>{bottomLinks}</div>
          <div className={classes.footer}>
            <SyncBlockCard />
            {hasPassword && (
              <div className={classes.lockWrap}>
                <UnstyledButton className={classes.lockButton} onClick={handleLock}>
                  <IconLock size={16} />
                  Lock wallet
                </UnstyledButton>
              </div>
            )}
          </div>
        </nav>
      </Group>
    </Box>
  );
}

export default Navbar;
