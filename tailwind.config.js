/** @type {import('tailwindcss').Config} */

// Tinted neutrals for legacy utilities across the workspace.
const graphite = {
  50: "#f8fbf8", 100: "#edf3ef", 200: "#d2e0d7", 300: "#c3d8cd", 400: "#9fb9ab",
  500: "#567064", 600: "#3e594e", 700: "#30473d", 800: "#23382f", 900: "#1a2b25", 950: "#101b18",
};
// Mint accents for utilities that predate the shared workspace tokens.
const ink = {
  50: "#e8f6ee", 100: "#d8eee2", 200: "#bde9d4", 300: "#a5e4cd", 400: "#92d4ba",
  500: "#4ea582", 600: "#246e53", 700: "#1b5b44", 800: "#154737", 900: "#173b30", 950: "#10271e",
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
        primary: "#246e53",
        canvas: { light: "#edf3ef", dark: "#101b18" },
        card: { light: "#f8fbf8", dark: "#1a2b25" },
        inset: { light: "#e2ebe5", dark: "#23382f" },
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
