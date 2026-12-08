/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Tablio platform – "Modern Editorial": stone and sand paper, warm ink, a deep olive.
        // Staff screens use these; nothing restaurant-specific is written here.
        tablio: {
          bg: "#EDE8E1",
          card: "#F8F5F0",
          chip: "#E4DDD3",
          ink: "#26291F",
          muted: "#6B665D",
          faint: "#958D81",
          line: "#D8CFC4",
          olive: "#3F4A3A",
          "olive-ink": "#F8F5F0",
          "olive-tint": "#DFE3D6",
          error: "#9E3B2A",
          "error-tint": "#F3DED6",
        },
        // Kitchen display: dark, high-contrast, warm. Status colours are the muted ones, lifted
        // for a dark background: sage = ready, amber = preparing, terracotta = late.
        kitchen: {
          bg: "#121311",
          column: "#191A17",
          card: "#22241F",
          raised: "#2D2F29",
          line: "#383B33",
          ink: "#F3EEE4",
          muted: "#ABA496",
          faint: "#78736A",
          new: "#93A9C2",
          preparing: "#D8A54F",
          ready: "#93B487",
          late: "#DC7C61",
          note: "#E8C07A",
        },
        // Guest app. The accent and the main action are the restaurant's (CSS variables set by
        // TenantProvider), olive by default; everything else is platform-fixed.
        guest: {
          bg: "#EDE8E1",
          card: "#F8F5F0",
          chip: "#E4DDD3",
          line: "#D8CFC4",
          ink: "#26291F",
          muted: "#6B665D",
          faint: "#958D81",
          accent: "var(--g-accent, #3F4A3A)",
          "accent-ink": "var(--g-accent-ink, #F8F5F0)",
          "accent-tint": "var(--g-accent-tint, #DFE3D6)",
          // The one main action per screen: the restaurant's primary colour (olive by default)
          action: "var(--color-primary, #3F4A3A)",
          "action-ink": "var(--color-primary-ink, #F8F5F0)",
          // allergen labels: "contains" (amber) and "free from / diet" (sage)
          warn: "#7F5514",
          "warn-tint": "#F1E4C8",
          ok: "#466140",
          "ok-tint": "#DFE6D5",
          error: "#9E3B2A",
          "error-tint": "#F3DED6",
        },
        // Order status colours: muted, platform-fixed, never themeable.
        // sage = ready, warm amber = preparing, soft terracotta = late / needs attention.
        status: {
          new: "#5B7490",
          preparing: "#B9862F",
          ready: "#5F8257",
          bill: "#866A8E",
          alert: "#B0573F",
        },
        // The tenant's own colours (GET /api/tenant/config → CSS variables, lib/tenantConfig.tsx).
        tenant: {
          primary: "var(--color-primary, #3F4A3A)",
          secondary: "var(--color-secondary, #6B665D)",
          accent: "var(--color-accent, #3F4A3A)",
          "accent-ink": "var(--color-accent-ink, #F8F5F0)",
        },
      },
      fontFamily: {
        // Guest headings: the restaurant's font (TenantProvider sets --font-family), Fraunces by default
        display: ["var(--font-family, var(--g-font-display, 'Fraunces Variable'))", "Georgia", "serif"],
        // Tablio's own headings (staff screens, landing, sign-in): always Fraunces
        serif: ["'Fraunces Variable'", "Georgia", "serif"],
        sans: ["'Manrope Variable'", "system-ui", "sans-serif"],
      },
      borderRadius: {
        card: "24px",
        sheet: "32px",
      },
      boxShadow: {
        soft: "0 1px 2px rgba(38,41,31,.04), 0 14px 34px -18px rgba(38,41,31,.28)",
        lift: "0 2px 4px rgba(38,41,31,.05), 0 30px 70px -28px rgba(38,41,31,.45)",
      },
      transitionTimingFunction: {
        silk: "cubic-bezier(.22,1,.36,1)",
      },
      letterSpacing: {
        label: "0.2em",
      },
      keyframes: {
        "pip-ring": {
          "0%": { transform: "scale(1)", opacity: "0.55" },
          "100%": { transform: "scale(1.35)", opacity: "0" },
        },
        "pip-in": {
          "0%": { transform: "translateY(24px) scale(.985)", opacity: "0" },
          "100%": { transform: "none", opacity: "1" },
        },
        "pip-fade": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "sheet-up": {
          "0%": { transform: "translateY(100%)" },
          "100%": { transform: "translateY(0)" },
        },
        "slide-in": {
          "0%": { transform: "translateX(100%)" },
          "100%": { transform: "translateX(0)" },
        },
        enter: {
          "0%": { transform: "translateY(14px)", opacity: "0" },
          "100%": { transform: "none", opacity: "1" },
        },
        bump: {
          "0%": { transform: "scale(1)" },
          "35%": { transform: "scale(1.12)" },
          "100%": { transform: "scale(1)" },
        },
      },
      animation: {
        "pip-ring": "pip-ring 2.2s ease-out infinite",
        "pip-in": "pip-in 520ms cubic-bezier(.22,1,.36,1)",
        "pip-fade": "pip-fade 420ms cubic-bezier(.22,1,.36,1)",
        "sheet-up": "sheet-up 560ms cubic-bezier(.22,1,.36,1)",
        "slide-in": "slide-in 520ms cubic-bezier(.22,1,.36,1)",
        enter: "enter 700ms cubic-bezier(.22,1,.36,1) both",
        bump: "bump 520ms cubic-bezier(.22,1,.36,1)",
      },
    },
  },
  plugins: [],
};
