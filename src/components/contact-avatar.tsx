import { initials } from "@/utils/contact-name";
import { IconUser } from "@tabler/icons-react";

// Away from the status colours (green for received, amber for pending), so
// a person never looks like an event.
const TINTS = [
  { background: "var(--accent-soft)", color: "var(--accent-deep)" },
  { background: "#e3f1f7", color: "#1f5f7a" },
  { background: "#eceef3", color: "#3d4459" },
  { background: "#f3e9fb", color: "#6b3a96" },
];

// Rounded squares, where the direction icons in History are round.
const SHAPE = { borderRadius: 9 };

// Initials on a tint that stays the same for a given name. An address without
// a saved name gets a neutral icon instead.
export default function ContactAvatar({ name }: { name?: string }) {
  if (!name) {
    return (
      <span className="icon-disc" style={SHAPE}>
        <IconUser size={17} />
      </span>
    );
  }
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (
    <span
      className="icon-disc"
      style={{ ...SHAPE, ...TINTS[hash % TINTS.length], fontWeight: 620, fontSize: 13 }}
    >
      {initials(name)}
    </span>
  );
}
