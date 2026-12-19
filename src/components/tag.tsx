import { ReactNode } from "react";

interface TagProps {
  children: ReactNode;
  tone?: "accent" | "warning" | "positive" | "negative";
  icon?: ReactNode;
}

// Small status or type label, such as "Active", "Generation", "Awaiting confirmation".
export default function Tag({ children, tone, icon }: TagProps) {
  return (
    <span className="tag" data-tone={tone}>
      {icon}
      {children}
    </span>
  );
}
