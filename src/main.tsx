// Self-hosted variable font (single file, weights 100-900) — bundled so it works
// offline and under the Tauri CSP; no network fetch.
import "@fontsource-variable/inter";
import { MantineProvider, type CSSVariablesResolver } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { Notifications } from "@mantine/notifications";
import "@mantine/notifications/styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";
import { HashRouter } from "react-router-dom";
import App from "./App";
import { store } from "./store";
import theme from "./theme";
import { reportUncaughtErrors } from "./utils/report-error";

// Mantine's text colours, matched to the app's ink scale; the dimmed one clears
// WCAG AA on the tinted background. The greys below are the ones Mantine draws
// controls, icons, tooltips and menus with.
const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-text": "#14162c",
    "--mantine-color-dimmed": "#555b70",
    "--mantine-color-error": "#c42b2b",
    "--mantine-color-default-border": "#d9dcea",
    "--mantine-color-placeholder": "#62687f",
    "--mantine-color-black": "#14162c",
    "--mantine-color-gray-9": "#14162c",
    "--mantine-color-gray-7": "#555b70",
    "--mantine-color-gray-6": "#62687f",
    "--mantine-color-gray-2": "#e3e6f0",
  },
  dark: {},
});

reportUncaughtErrors();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Provider store={store}>
      <HashRouter>
        <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver}>
          {/* Only the toasts take clicks, not the empty areas that hold them. */}
          <Notifications
            styles={{
              root: { pointerEvents: "none" },
              notification: { pointerEvents: "auto" },
            }}
          />
          <ModalsProvider>
            <App />
          </ModalsProvider>
        </MantineProvider>
      </HashRouter>
    </Provider>
  </React.StrictMode>
);
