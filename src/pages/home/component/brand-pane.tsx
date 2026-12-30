import { ReactNode } from "react";
import classes from "../onboarding.module.css";

/** The navy side of the welcome page and the wizards. */
export default function BrandPane({ wizard, children }: { wizard?: boolean; children: ReactNode }) {
  return (
    <div className={classes.brandPane} data-wizard={wizard || undefined} data-tauri-drag-region>
      <div className={classes.brandName}>
        <img src="/neptune-logo.svg" width={44} height={44} alt="" />
        Neptune Cash
      </div>
      {children}
    </div>
  );
}
