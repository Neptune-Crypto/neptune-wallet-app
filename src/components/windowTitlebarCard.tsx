import { useCurrentPlatform } from "@/store/settings/hooks";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import "./titlebar.css";

type Glyph = "minimise" | "maximise" | "restore" | "close";

// Windows draws its own caption buttons with these glyphs: Segoe Fluent Icons
// on Windows 11, Segoe MDL2 Assets on Windows 10.
const SEGOE: Record<Glyph, string> = {
  minimise: "",
  maximise: "",
  restore: "",
  close: "",
};

// The same shapes for Linux, which has neither font.
const PATHS: Record<Glyph, string> = {
  minimise: "M0 5.5h10",
  maximise: "M.5.5h9v9h-9z",
  restore: "M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2",
  close: "M.5.5l9 9M9.5.5l-9 9",
};

function CaptionGlyph({ glyph, windows }: { glyph: Glyph; windows: boolean }) {
  if (windows) return <span aria-hidden>{SEGOE[glyph]}</span>;
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d={PATHS[glyph]} fill="none" stroke="currentColor" />
    </svg>
  );
}

function CaptionButtons({ windows }: { windows: boolean }) {
  const [maximised, setMaximised] = useState(false);
  const [focused, setFocused] = useState(true);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let live = true;
    const readMaximised = () =>
      appWindow
        .isMaximized()
        .then((value) => live && setMaximised(!!value))
        .catch(() => {});
    readMaximised();
    const stops = [
      appWindow.onResized(readMaximised),
      appWindow.onFocusChanged(({ payload }) => setFocused(payload)),
    ];
    return () => {
      live = false;
      stops.forEach((stop) => stop.then((unlisten) => unlisten()).catch(() => {}));
    };
  }, []);

  const appWindow = getCurrentWindow();
  return (
    <div data-tauri-drag-region className="titlebar" data-inactive={!focused || undefined}>
      <button
        type="button"
        className="titlebar-button"
        aria-label="Minimise"
        onClick={() => appWindow.minimize()}
      >
        <CaptionGlyph glyph="minimise" windows={windows} />
      </button>
      <button
        type="button"
        className="titlebar-button"
        aria-label={maximised ? "Restore" : "Maximise"}
        onClick={() => appWindow.toggleMaximize()}
      >
        <CaptionGlyph glyph={maximised ? "restore" : "maximise"} windows={windows} />
      </button>
      <button
        type="button"
        className="titlebar-button"
        id="titlebar-close"
        aria-label="Close"
        onClick={() => appWindow.close()}
      >
        <CaptionGlyph glyph="close" windows={windows} />
      </button>
    </div>
  );
}

export default function WindowTitlebarCard() {
  const platform = useCurrentPlatform();

  if (platform == "windows" || platform == "linux") {
    return <CaptionButtons windows={platform == "windows"} />;
  } else if (platform == "android" || platform == "ios") {
    return (
      <div
        style={{
          position: "fixed",
          top: 0,
          height: "20px",
          width: "100%",
          zIndex: "1000",
          backgroundColor: "rgba(110, 111, 113, 0.5)",
        }}
      ></div>
    );
  } else {
    return (
      <div
        data-tauri-drag-region
        style={{
          position: "fixed",
          top: 0,
          height: "20px",
          width: "100%",
          zIndex: "1000",
        }}
      ></div>
    );
  }
}
