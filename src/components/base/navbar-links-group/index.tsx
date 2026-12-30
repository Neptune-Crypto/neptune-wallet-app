import { Box, Collapse, Group, Text, UnstyledButton } from "@mantine/core";
import { ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import classes from "./index.module.css";

interface LinksGroupProps {
  icon: React.FC<any>;
  label: string;
  href?: string;
  active: string;
  initiallyOpened?: boolean;
  links?: { label: string; link: string; icon?: React.FC<any> }[];
  changeActive: (active: string) => void;
  /** Shown right after the label. */
  badge?: ReactNode;
  /** Shown at the end of the row. */
  rightSection?: ReactNode;
}

export function LinksGroup({
  icon: Icon,
  label,
  href,
  initiallyOpened,
  links,
  active,
  changeActive: changeActive,
  badge,
  rightSection,
}: LinksGroupProps) {
  const hasLinks = Array.isArray(links) && links.length > 0;
  const [opened, setOpened] = useState(initiallyOpened || false);
  const navigate = useNavigate();
  const items = (hasLinks ? links : []).map((link) => (
    <Text<"a">
      component="a"
      className={classes.link}
      data-active={link.link === active || undefined}
      href={link.link}
      key={link.label}
      onClick={(event) => {
        // Navigate from anywhere on the full-width link, not just the label.
        // The whole row shows hover/pointer styling, so the whole row must be clickable.
        event.preventDefault();
        changeActive(link.link);
        navigate(link.link);
      }}
    >
      <Box style={{ display: "flex", alignItems: "center" }}>
        {link.icon && <link.icon size={18} />}
        <Box ml="md">
          <Text fz={"md"} fw={500}>
            {link.label}
          </Text>
        </Box>
      </Box>
    </Text>
  ));

  function onClickLink() {
    if (hasLinks) {
      setOpened((o) => !o);
    } else if (href) {
      changeActive(href);
      navigate(href);
    }
  }
  return (
    <>
      <UnstyledButton
        className={classes.control}
        onClick={onClickLink}
        data-active={href === active || undefined}
      >
        <Group justify="space-between" gap={0} wrap="nowrap">
          <Box style={{ display: "flex", alignItems: "center" }}>
            <Icon size={18} />
            <Text fw={500} ml="md" mr="xs" style={{ fontSize: 14 }}>
              {label}
            </Text>
            {badge}
          </Box>
          {rightSection}
        </Group>
      </UnstyledButton>
      {hasLinks ? <Collapse in={opened}>{items}</Collapse> : null}
    </>
  );
}
