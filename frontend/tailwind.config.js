/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      // Peshku i Pitë palette – taken from the logo (teal fish, orange fins,
      // deep-teal lettering on a cream disc) and the blue mosaic wall.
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
        brand: {
          cream: "#F3EAD8",
          paper: "#FFFDF8",
          sand: "#E9DFC8",
          chip: "#E6DCC5",
          inset: "#F8F1E3",
          line: "#DCD0B5",
          line2: "#D3C6A8",
          hair: "#ECE3CF",
          ink: "#183A3D",
          ink2: "#24504F",
          muted: "#4A6260",
          muted2: "#55696A",
          faint: "#7E8A84",
          orange: "#E9963F",
          "orange-deep": "#A8521A",
          "orange-tint": "#FBE5C8",
          teal: "#2F8C83",
          "teal-deep": "#237A72",
          "teal-tint": "#D8EBE6",
          tile: "#2C5491",
          chart: "#14907F", // teal for data marks – chroma/contrast validated on paper
          amber: "#F2B63C",
          red: "#E0503A",
        },
      },
      fontFamily: {
        // Guest screens set --g-font-display to the restaurant's heading font (tablet/fonts.ts)
        display: ["var(--g-font-display, 'Outfit Variable')", "system-ui", "sans-serif"],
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
