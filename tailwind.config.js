/** @type {import('tailwindcss').Config} */

// Plain neutrals for legacy utilities across the workspace.
const graphite = {
  50: "#fafafa", 100: "#f4f4f5", 200: "#e4e4e7", 300: "#d4d4d8", 400: "#a1a1aa",
  500: "#71717a", 600: "#52525b", 700: "#3f3f46", 800: "#27272a", 900: "#18181b", 950: "#0a0a0a",
};
// Accent utilities that predate the shared workspace tokens: monochrome, like the black and white accents.
const ink = {
  50: "#f5f5f5", 100: "#ededed", 200: "#d9d9d9", 300: "#c4c4c4", 400: "#a3a3a3",
  500: "#6b6b6b", 600: "#262626", 700: "#1a1a1a", 800: "#171717", 900: "#111111", 950: "#0a0a0a",
};

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        // Legacy gray and cool accent utilities share the workspace palette.
        slate: graphite, gray: graphite, zinc: graphite, neutral: graphite,
        violet: ink, purple: ink, indigo: ink, fuchsia: ink, blue: ink, sky: ink, cyan: ink,
        panel: "var(--workspace-panel)",
        raised: "var(--workspace-raised)",
        line: "var(--workspace-line)",
        ink: "var(--workspace-ink)",
        secondary: "var(--workspace-secondary)",
        muted: "var(--workspace-muted)",
        accent: "var(--workspace-accent)",
        tint: "var(--workspace-tint)",
        primary: "var(--workspace-accent-strong)",
        canvas: { light: "#fafafa", dark: "#0a0a0a" },
        card: { light: "#ffffff", dark: "#141414" },
        inset: { light: "#f1f1f2", dark: "#1c1c1c" },
        pill: { black: "#171717", border: "#e7e7e9" },
      },
      fontFamily: {
        sans: ["Geist", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
        mono: ["'Geist Mono'", "ui-monospace", "SFMono-Regular", "monospace"],
        serif: ["Newsreader", "Georgia", "serif"],
      },
      // Two weights carry the hierarchy; 600 is the rare emphasis.
      fontWeight: { light: "400", normal: "400", medium: "500", semibold: "500", bold: "500", extrabold: "600", black: "600" },
      letterSpacing: { tighter: "-0.02em", tight: "-0.01em", wide: "0", wider: "0.01em", widest: "0.01em" },
      boxShadow: {
        "2xs": "0 1px 2px rgba(0,0,0,0.04)",
        xs: "0 1px 2px rgba(0,0,0,0.04)",
        sm: "0 1px 2px rgba(0,0,0,0.05)",
        DEFAULT: "0 1px 2px rgba(0,0,0,0.05)",
        md: "0 2px 8px rgba(0,0,0,0.05)",
        lg: "0 8px 24px rgba(0,0,0,0.06)",
        xl: "0 12px 32px rgba(0,0,0,0.08)",
        "2xl": "0 16px 48px rgba(0,0,0,0.10)",
        tactile: "0 1px 2px rgba(0,0,0,0.05)",
        card: "0 1px 2px rgba(0,0,0,0.04)",
        floating: "0 8px 24px rgba(0,0,0,0.06)",
        innerPill: "none",
      },
      borderRadius: { "2xl": "0.75rem", "3xl": "0.875rem", "4xl": "1rem", "5xl": "1.125rem" },
      transitionProperty: { all: "color, background-color, border-color, opacity, transform, box-shadow" },
      transitionTimingFunction: { DEFAULT: "cubic-bezier(0.22, 1, 0.36, 1)" },
      transitionDuration: { DEFAULT: "150ms" },
    },
  },
  plugins: [],
};
