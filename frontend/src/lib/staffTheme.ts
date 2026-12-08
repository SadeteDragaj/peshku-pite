/* Light / dark for staff screens. The choice ("system" follows the device) is remembered per
 * browser. While a staff screen is mounted it puts .staff-dark on <html> (index.css swaps the
 * colour variables); the guest app never mounts it, so it always stays light. */

import { useEffect, useState } from "react";
import { create } from "zustand";

export type ThemePref = "light" | "dark" | "system";
const KEY = "tablio-staff-theme";

const stored = (): ThemePref => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "system";
  } catch {
    return "system";
  }
};

interface ThemeState {
  pref: ThemePref;
  set: (pref: ThemePref) => void;
}

export const useThemePref = create<ThemeState>((set) => ({
  pref: stored(),
  set: (pref) => {
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      /* private mode: just for this visit */
    }
    set({ pref });
  },
}));

const media = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

/** "light" or "dark" after applying "system". */
export function useResolvedTheme(): "light" | "dark" {
  const pref = useThemePref((s) => s.pref);
  const [systemDark, setSystemDark] = useState(() => !!media()?.matches);
  useEffect(() => {
    const m = media();
    if (!m) return;
    const on = () => setSystemDark(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return pref === "dark" || (pref === "system" && systemDark) ? "dark" : "light";
}

const META_LIGHT = "#EDE8E1";
const META_DARK = "#141512";

/** Call once in a staff shell: applies the theme to the page while the shell is mounted. */
export function useStaffThemeRoot(): "light" | "dark" {
  const theme = useResolvedTheme();
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("staff-dark", theme === "dark");
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute("content", theme === "dark" ? META_DARK : META_LIGHT);
    return () => {
      root.classList.remove("staff-dark");
      meta?.setAttribute("content", META_LIGHT);
    };
  }, [theme]);
  return theme;
}

/** Cycle light → dark → system. */
export const nextPref = (p: ThemePref): ThemePref => (p === "light" ? "dark" : p === "dark" ? "system" : "light");
export const PREF_LABEL: Record<ThemePref, string> = { light: "E çelët", dark: "E errët", system: "Si pajisja" };
