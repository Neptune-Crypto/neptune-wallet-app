import classes from "./update-dot.module.css";

/** Marks the way to an available update: Settings in the sidebar, then the About tab. */
export default function UpdateDot() {
  return <span role="img" aria-label="Update available" className={classes.dot} />;
}
