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

// Mantine's own text colors are tuned for a white page. These match the app's
// ink scale; the dimmed one clears WCAG AA on the tinted background.
const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-text": "#14162c",
    "--mantine-color-dimmed": "#555b70",
    "--mantine-color-error": "#c42b2b",
    "--mantine-color-default-border": "#d9dcea",
    "--mantine-color-placeholder": "#676d85",
  },
  dark: {},
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Provider store={store}>
      <HashRouter>
        <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver}>
          {/* paddingTop offsets the toasts from the top via padding (not `top`,
              which broke pointer events on the overlay). It also keeps each of
              the six toast corners 24px tall when empty, so the corners let
              clicks through and only the toasts take them. */}
          <Notifications
            styles={{
              root: { paddingTop: 24, pointerEvents: "none" },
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
