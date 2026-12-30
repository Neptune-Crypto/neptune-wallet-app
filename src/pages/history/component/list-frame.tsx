import ListEnd from "@/components/list-end";
import { Flex, ScrollArea } from "@mantine/core";
import { ReactNode, useLayoutEffect, useRef } from "react";

/**
 * The frame of a list: as high as its rows, up to the room left on the page.
 * Only what is inside scrolls: `top`, then the rows. It goes back to the start
 * for a new `list` key, and when `top` is added.
 */
export default function ListFrame({
  list,
  top,
  children,
}: {
  list: string;
  top?: ReactNode;
  children: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const hasTop = !!top;

  useLayoutEffect(() => {
    viewport.current?.scrollTo({ top: 0 });
  }, [list]);

  useLayoutEffect(() => {
    if (hasTop) viewport.current?.scrollTo({ top: 0 });
  }, [hasTop]);

  return (
    <Flex direction="column" flex={1} mih={0}>
      <ScrollArea.Autosize
        className="panel panel-clip"
        mah="100%"
        type="auto"
        scrollbarSize={8}
        viewportRef={viewport}
      >
        {top}
        {children}
        <ListEnd />
      </ScrollArea.Autosize>
    </Flex>
  );
}
