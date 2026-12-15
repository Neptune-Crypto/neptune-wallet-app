import { Box, Container, Flex, Text } from "@mantine/core";

export default function WithTitlePageHeader({
  children,
  title,
  subtitle,
  buttons,
}: {
  children: React.ReactNode | React.ReactNode[];
  title: string;
  subtitle?: string;
  /** Right side of the header. A view's single filled button belongs here. */
  buttons?: React.ReactNode;
}) {
  return (
    // The header row starts clear of the fixed window controls (30px), level
    // with the sidebar logo.
    <Container
      fluid
      w={"100%"}
      pt={44}
      style={{ height: "100vh", display: "flex", flexDirection: "column" }}
    >
      {/* Capped and centred, so on a maximised window the two ends of a row
          stay close together. */}
      <Flex
        direction={"column"}
        px={24}
        w={"100%"}
        maw={1168}
        mx={"auto"}
        gap={18}
        style={{ flex: 1, minHeight: 0 }}
      >
        {/* The title line is as tall as a button and the right side centres
            on it, so both sit at one height with or without a subtitle. */}
        <Flex direction={"row"} justify={"space-between"} align={"flex-start"} gap={16}>
          <Box style={{ minWidth: 0 }}>
            <Text component="h1" fw={650} fz={22} lh={"36px"} style={{ letterSpacing: "-0.015em" }}>
              {title}
            </Text>
            {subtitle && (
              <Text fz={13} c="var(--ink-2)" mt={-3}>
                {subtitle}
              </Text>
            )}
          </Box>
          {buttons ? (
            <Flex direction={"row"} align={"center"} gap={10} h={36} style={{ flexShrink: 0 }}>
              {buttons}
            </Flex>
          ) : null}
        </Flex>
        {/* Flex-fill content region: a page gives its scroll area `flex: 1` and
            it fills the remaining height down to one consistent bottom margin. */}
        <Flex direction={"column"} style={{ flex: 1, minHeight: 0, paddingBottom: 24 }}>
          {children}
        </Flex>
      </Flex>
    </Container>
  );
}
