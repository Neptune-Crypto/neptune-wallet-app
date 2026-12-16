import { createTheme, MantineColorsTuple, rem } from "@mantine/core";
const myColor: MantineColorsTuple = [
  "#edefff",
  "#d9dbfa",
  "#b1b4ec",
  "#868bde",
  "#6268d3",
  "#535acf",
  "#3e46ca",
  "#3038b4",
  "#2832a2",
  "#1d2a90",
];
const FONT_FAMILY = "'Inter Variable', 'Segoe UI', system-ui, sans-serif";
// Geist Mono is bundled (app.css); the rest only cover a failed load.
const FONT_FAMILY_MONOSPACE =
  "'Geist Mono Variable', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

const theme = createTheme({
  // Pointer cursor on all checkboxes, radios and switches (they're clickable
  // controls, so the cursor should say so — e.g. the contact-select and UTXO
  // tables). Mantine defaults to the plain arrow.
  cursorType: "pointer",
  // Inter (self-hosted variable font, imported in main.tsx) for all Mantine
  // components; app.css applies the same stack to non-Mantine text.
  fontFamily: FONT_FAMILY,
  fontFamilyMonospace: FONT_FAMILY_MONOSPACE,
  headings: {
    fontFamily: FONT_FAMILY,
    sizes: {
      h1: { fontSize: rem(36) },
    },
  },
  primaryColor: "myColor",
  // Four corner radii: 8 for controls, 12 for notes and menus, 14 for panels
  // and the content area, 16 for dialogs and the lock card.
  defaultRadius: "md",
  colors: {
    myColor,
    // or replace default theme color
    blue: [
      "#eef3ff",
      "#dee2f2",
      "#bdc2de",
      "#98a0ca",
      "#7a84ba",
      "#6672b0",
      "#5c68ac",
      "#4c5897",
      "#424e88",
      "#364379",
    ],
    // Deeper than Mantine's red from shade 6 up, so white text on a filled
    // button and red text on white both clear 4.5:1.
    red: [
      "#fdecec",
      "#fbd9d9",
      "#f5b3b3",
      "#ee8b8b",
      "#e56666",
      "#d94545",
      "#c42b2b",
      "#ab2424",
      "#931e1e",
      "#7a1717",
    ],
  },
  components: {
    Notification: {
      styles: {
        // Mantine dims the message to gray-6 under a title, which fails AA on
        // the white toast.
        description: {
          color: "var(--mantine-color-gray-7)",
        },
      },
    },
    Modal: {
      defaultProps: {
        centered: true,
        radius: 16,
        overlayProps: { color: "#0f1028", backgroundOpacity: 0.46, blur: 0 },
      },
      styles: {
        header: {
          padding: "20px 24px 6px",
          minHeight: 0,
        },
        body: {
          padding: "10px 24px 20px",
        },
        title: {
          fontWeight: 650,
          fontSize: 17,
        },
      },
    },
    // 13px is the smallest size for text that is read or operated, so the
    // lines under a field and the small controls are set to it.
    InputWrapper: {
      vars: () => ({
        error: { "--input-error-size": rem(13) },
        description: { "--input-description-size": rem(13) },
      }),
      // Help that runs to two or three lines gets room to be read.
      styles: {
        description: { lineHeight: 1.45 },
      },
    },
    // Small fields and their option lists, as small buttons below.
    Input: {
      vars: (_theme: any, props: any) => ({
        wrapper: props.size === "xs" ? { "--input-fz": rem(13) } : {},
      }),
    },
    // A Select's option list takes its vars from the Select key.
    Select: {
      vars: (_theme: any, props: any) => {
        const fz = props.size === "xs" ? { "--combobox-option-fz": rem(13) } : {};
        return { options: fz, dropdown: fz };
      },
    },
    // Three button levels: filled for the one main action of a view or dialog,
    // "default" (outlined) for the rest, "subtle" for minor text actions.
    Button: {
      // Marks filled buttons, which carry no variant attribute when filled is
      // the default, so app.css can fade them when disabled.
      classNames: (_theme: any, props: any) => ({
        root: !props.variant || props.variant === "filled" ? "btn-filled" : undefined,
      }),
      vars: (_theme: any, props: any) => {
        const root: Record<string, string> = {};
        if (props.size === "xs" || props.size === "compact-xs") {
          root["--button-fz"] = rem(13);
        }
        return { root };
      },
      styles: {
        root: { fontWeight: 560 },
      },
    },
    // Small corners, so a checkbox never reads as a round radio button.
    Checkbox: {
      defaultProps: {
        radius: 4,
      },
    },
    ActionIcon: {
      defaultProps: {
        variant: "subtle",
        color: "gray",
      },
    },
    Table: {
      defaultProps: {
        verticalSpacing: 14,
        horizontalSpacing: 18,
        // Rows tint under the pointer only where a click does something; the
        // accounts table turns it on.
        highlightOnHover: false,
      },
    },
    SegmentedControl: {
      defaultProps: {
        radius: 8,
      },
      vars: (_theme: any, props: any) => ({
        root: props.size === "xs" ? { "--sc-font-size": rem(13) } : {},
      }),
      styles: {
        root: { backgroundColor: "var(--line-2)" },
        // 18px lines make the control as tall as a button beside it (36px).
        label: { fontWeight: 560, lineHeight: "18px" },
      },
    },
    // Six weights: 400 text, 500 labels, tabs and the sidebar, 560 controls and
    // names, 620 headings and figures, 650 titles and big totals, and 450 for
    // the unit beside a figure.
    Tabs: {
      styles: {
        tab: { fontWeight: 500 },
      },
    },
    Menu: {
      defaultProps: {
        radius: 12,
        shadow: "lg",
      },
      styles: {
        item: { borderRadius: 8, fontWeight: 560 },
      },
    },
    Tooltip: {
      defaultProps: {
        withArrow: true,
        // Long enough not to flash as the pointer crosses an icon.
        openDelay: 300,
      },
    },
    Text: {
      styles: () => ({
        root: {
          wordWrap: "break-word",
          // 400 (regular) keeps tables and body copy light. Cells that set an
          // explicit `fw` keep it.
          fontWeight: 400,
          fontSize: "14px",
        },
      }),
    },
  },
});

export default theme;
