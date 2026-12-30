/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        surface: {
          bg: "var(--surface-bg)",
          grouped: "var(--surface-grouped)",
          elevated: "var(--surface-elevated)",
          "elevated-2": "var(--surface-elevated-2)",
          glass: "var(--surface-glass)",
          "glass-deep": "var(--surface-glass-deep)",
        },
        label: {
          primary: "var(--label-primary)",
          secondary: "var(--label-secondary)",
          tertiary: "var(--label-tertiary)",
          inverse: "var(--label-inverse)",
        },
        separator: {
          DEFAULT: "var(--separator)",
          strong: "var(--separator-strong)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          bright: "var(--accent-bright)",
          muted: "var(--accent-muted)",
          dim: "var(--accent-dim)",
        },
        success: {
          DEFAULT: "var(--success)",
          surface: "var(--success-surface)",
          "surface-2": "var(--success-surface-2)",
        },
        danger: "var(--danger)",
        warning: "var(--warning)",
        info: "var(--info)",
        barbachu: {
          bg: "var(--surface-bg)",
          card: "var(--surface-elevated)",
          card2: "var(--surface-elevated-2)",
          cream: "var(--label-primary)",
          muted: "var(--label-secondary)",
          green: "var(--success-surface)",
          green2: "var(--success-surface-2)",
          gold: "var(--accent)",
          goldb: "var(--accent-bright)",
          goldDark: "var(--accent)",
          goldMuted: "var(--accent-muted)",
          line: "var(--separator)",
          edge: "var(--separator-strong)",
          danger: "var(--danger)",
          warning: "var(--warning)",
          info: "var(--info)",
        },
      },
      borderRadius: {
        pill: "var(--radius-pill)",
        inner: "var(--radius-inner)",
        card: "var(--radius-card)",
        sheet: "var(--radius-sheet)",
      },
      fontFamily: {
        serif: ["Playfair Display", "Iowan Old Style", "Georgia", "serif"],
        sans: ["-apple-system", "SF Pro Text", "DM Sans", "system-ui", "Segoe UI", "Roboto", "sans-serif"],
      },
      fontSize: {
        display: ["var(--type-display)", { lineHeight: "1.12", letterSpacing: "-0.025em" }],
        title: ["var(--type-title)", { lineHeight: "1.2", letterSpacing: "-0.015em" }],
        headline: ["var(--type-headline)", { lineHeight: "1.3", letterSpacing: "-0.01em" }],
        body: ["var(--type-body)", { lineHeight: "1.5" }],
        footnote: ["var(--type-footnote)", { lineHeight: "1.4" }],
        caption: ["var(--type-caption)", { lineHeight: "1.3" }],
      },
    },
  },
  plugins: [],
};
