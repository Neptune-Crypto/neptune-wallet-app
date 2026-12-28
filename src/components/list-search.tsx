import { searchShown } from "@/utils/list-search";
import { Flex, Text, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";

interface ListSearchProps {
  query: string;
  onChange: (query: string) => void;
  found: number;
  total: number;
  /** What the list holds, for one and for several. */
  noun: [string, string];
}

// The search field and entry count above a list of named addresses, shown once
// the list is long enough to need them.
export default function ListSearch({ query, onChange, found, total, noun }: ListSearchProps) {
  if (!searchShown(total, query)) return null;
  return (
    <Flex justify="space-between" align="center" gap={16} mb={12}>
      <TextInput
        w={340}
        aria-label={`Search ${noun[1]}`}
        placeholder="Search name or address"
        leftSection={<IconSearch size={16} />}
        value={query}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <Text fz={13} c="var(--ink-2)" style={{ whiteSpace: "nowrap" }}>
        {query.trim() ? `${found} of ${total}` : total} {noun[total === 1 ? 0 : 1]}
      </Text>
    </Flex>
  );
}
