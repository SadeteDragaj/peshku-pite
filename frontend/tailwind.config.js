/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Tablio platform (screens that aren't a restaurant's own): white, charcoal, lime as a fill only
        tablio: {
          bg: "#F5F5F2",
          card: "#FFFFFF",
          ink: "#1D1F21",
          muted: "#62676C",
          line: "#E3E4E1",
          lime: "#C8F135",
          error: "#B42318",
          "error-tint": "#FDECEA",
        },
        // Guest app (Tablio design). The accent is the restaurant's (CSS variables set by
        // GuestTheme), lime by default; everything else is platform-fixed.
        guest: {
          bg: "#F5F5F2",
          card: "#FFFFFF",
          chip: "#EEEFEC",
          line: "#E3E4E1",
          ink: "#16181A",
          muted: "#5E6368",
          faint: "#8D9196",
          accent: "var(--g-accent, #C8F135)",
          "accent-ink": "var(--g-accent-ink, #16181A)",
          "accent-tint": "var(--g-accent-tint, #F1FBD4)",
          // allergen labels: "contains" (amber) and "free from / diet" (green)
          warn: "#8A5300",
          "warn-tint": "#FDF0CF",
          ok: "#1F7A45",
          "ok-tint": "#DDF3E4",
          error: "#B42318",
          "error-tint": "#FDECEA",
        },
        // Order status colours: platform-fixed, never themeable
        status: {
          new: "#2F6FDE",
          preparing: "#E39B12",
          ready: "#23955A",
          bill: "#7A55D6",
          alert: "#D93D3D",
        },
        // The tenant's own colours (GET /api/tenant/config → CSS variables, lib/tenantConfig.tsx).
        // Nothing restaurant-specific is written here; the fallbacks are the Tablio platform look.
        tenant: {
          primary: "var(--color-primary, #1D1F21)",
          secondary: "var(--color-secondary, #62676C)",
          accent: "var(--color-accent, #C8F135)",
          "accent-ink": "var(--color-accent-ink, #16181A)",
        },
      },
      fontFamily: {
        // TenantProvider sets --font-family / --g-font-display to the restaurant's heading font
        display: ["var(--font-family, var(--g-font-display, 'Outfit Variable'))", "system-ui", "sans-serif"],
        sans: ["'DM Sans Variable'", "system-ui", "sans-serif"],
      },
      keyframes: {
        "pip-ring": {
          "0%": { transform: "scale(1)", opacity: "0.55" },
          "100%": { transform: "scale(1.35)", opacity: "0" },
        },
        "pip-in": {
          "0%": { transform: "translateY(12px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        "pip-fade": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
      },
      animation: {
        "pip-ring": "pip-ring 2.2s ease-out infinite",
        "pip-in": "pip-in 220ms ease-out",
        "pip-fade": "pip-fade 200ms ease-out",
      },
    },
  },
  plugins: [],
};
