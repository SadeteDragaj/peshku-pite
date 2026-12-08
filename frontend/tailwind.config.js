/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Nothing restaurant-specific is written here.
        // Tablio platform – "Modern Editorial": stone and sand paper, warm ink, a deep olive.
        // CSS variables (index.css): light everywhere, a dark set on staff screens (.staff-dark).
        tablio: {
          "bg": "rgb(var(--t-bg) / <alpha-value>)",
          "card": "rgb(var(--t-card) / <alpha-value>)",
          "chip": "rgb(var(--t-chip) / <alpha-value>)",
          "ink": "rgb(var(--t-ink) / <alpha-value>)",
          "muted": "rgb(var(--t-muted) / <alpha-value>)",
          "faint": "rgb(var(--t-faint) / <alpha-value>)",
          "line": "rgb(var(--t-line) / <alpha-value>)",
          "line-strong": "rgb(var(--t-line-strong) / <alpha-value>)",
          "on": "rgb(var(--t-on) / <alpha-value>)",
          "olive": "rgb(var(--t-olive) / <alpha-value>)",
          "olive-ink": "rgb(var(--t-olive-ink) / <alpha-value>)",
          "olive-tint": "rgb(var(--t-olive-tint) / <alpha-value>)",
          "error": "rgb(var(--t-error) / <alpha-value>)",
          "error-tint": "rgb(var(--t-error-tint) / <alpha-value>)",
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
          bg: "rgb(var(--t-bg) / <alpha-value>)",
          card: "rgb(var(--t-card) / <alpha-value>)",
          chip: "rgb(var(--t-chip) / <alpha-value>)",
          line: "rgb(var(--t-line) / <alpha-value>)",
          ink: "rgb(var(--t-ink) / <alpha-value>)",
          muted: "rgb(var(--t-muted) / <alpha-value>)",
          faint: "rgb(var(--t-faint) / <alpha-value>)",
          on: "rgb(var(--t-on) / <alpha-value>)",
          accent: "var(--g-accent, #3F4A3A)",
          "accent-ink": "var(--g-accent-ink, #F8F5F0)",
          "accent-tint": "var(--g-accent-tint, #DFE3D6)",
          // The one main action per screen: the restaurant's primary colour (olive by default)
          action: "var(--color-primary, #3F4A3A)",
          "action-ink": "var(--color-primary-ink, #F8F5F0)",
          // allergen labels: "contains" (amber) and "free from / diet" (sage)
          warn: "rgb(var(--t-warn) / <alpha-value>)",
          "warn-tint": "rgb(var(--t-warn-tint) / <alpha-value>)",
          ok: "rgb(var(--t-ok) / <alpha-value>)",
          "ok-tint": "rgb(var(--t-ok-tint) / <alpha-value>)",
          error: "rgb(var(--t-error) / <alpha-value>)",
          "error-tint": "rgb(var(--t-error-tint) / <alpha-value>)",
        },
        // Order status colours: muted, platform-fixed, never themeable by a restaurant (lifted in dark).
        // *-tint is the pill background, *-deep the text on it.
        // sage = ready, warm amber = preparing, soft terracotta = late / needs attention.
        status: {
          new: "rgb(var(--t-s-new) / <alpha-value>)",
          "new-tint": "rgb(var(--t-s-new-tint) / <alpha-value>)",
          "new-deep": "rgb(var(--t-s-new-deep) / <alpha-value>)",
          preparing: "rgb(var(--t-s-preparing) / <alpha-value>)",
          "preparing-tint": "rgb(var(--t-s-preparing-tint) / <alpha-value>)",
          "preparing-deep": "rgb(var(--t-s-preparing-deep) / <alpha-value>)",
          ready: "rgb(var(--t-s-ready) / <alpha-value>)",
          "ready-tint": "rgb(var(--t-s-ready-tint) / <alpha-value>)",
          "ready-deep": "rgb(var(--t-s-ready-deep) / <alpha-value>)",
          bill: "rgb(var(--t-s-bill) / <alpha-value>)",
          "bill-tint": "rgb(var(--t-s-bill-tint) / <alpha-value>)",
          "bill-deep": "rgb(var(--t-s-bill-deep) / <alpha-value>)",
          alert: "rgb(var(--t-s-alert) / <alpha-value>)",
          "alert-tint": "rgb(var(--t-s-alert-tint) / <alpha-value>)",
          "alert-deep": "rgb(var(--t-s-alert-deep) / <alpha-value>)",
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
      // Guest corners follow the restaurant's style (--g-r-*, set inside .kiosk); staff screens
      // never set them, so they keep these defaults.
      borderRadius: {
        card: "var(--g-r-card, 24px)",
        sheet: "var(--g-r-sheet, 32px)",
        "g-lg": "var(--g-r-lg, 26px)",
        "g-md": "var(--g-r-md, 20px)",
        "g-sm": "var(--g-r-sm, 16px)",
        pill: "var(--g-r-pill, 9999px)",
      },
      boxShadow: {
        soft: "var(--g-shadow-soft, 0 1px 2px rgb(var(--t-shadow) / .04), 0 14px 34px -18px rgb(var(--t-shadow) / .28))",
        lift: "var(--g-shadow-lift, 0 2px 4px rgb(var(--t-shadow) / .05), 0 30px 70px -28px rgb(var(--t-shadow) / .45))",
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
