import { ReactNode } from "react";

// Button row of a dialog. It stays in view while a tall dialog body scrolls.
export default function DialogFooter({ children }: { children: ReactNode }) {
  return <div className="dialog-footer">{children}</div>;
}
