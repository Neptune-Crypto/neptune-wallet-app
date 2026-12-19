import onboarding from "@/pages/home/onboarding.module.css";
import { IconEye } from "@tabler/icons-react";
import { ReactNode } from "react";

// Lies over a hidden seed phrase; a click anywhere on it shows the words.
export default function SeedCover({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={onboarding.cover} onClick={onClick}>
      <span className={onboarding.coverPill}>
        <IconEye size={20} />
        {children}
      </span>
    </button>
  );
}
