import { initials } from "@/utils/contact-name";
import { IconUser } from "@tabler/icons-react";

const TINTS = [
  { background: "var(--accent-soft)", color: "var(--accent-deep)" },
  { background: "#e6f3ee", color: "#17694a" },
  { background: "#fdf0df", color: "#8a5200" },
  { background: "#f3e9fb", color: "#6b3a96" },
];

// Initials on a tint that stays the same for a given name. An address without
// a saved name gets a neutral icon instead.
export default function ContactAvatar({ name }: { name?: string }) {
  if (!name) {
    return (
      <span className="icon-disc">
        <IconUser size={17} />
      </span>
    );
  }
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (
    <span
      className="icon-disc"
      style={{ ...TINTS[hash % TINTS.length], fontWeight: 620, fontSize: 13 }}
    >
      {initials(name)}
    </span>
  );
}
