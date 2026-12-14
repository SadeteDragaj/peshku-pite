/* Times on the guest's screens are the hotel's, whatever the phone is set to. */

import { toMs } from "../../lib/time";
import type { HotelLang, HotelOrder } from "./types";

const LOCALE = { en: "en-GB", de: "de-DE" };
const SLOT = 30 * 60_000;
const DAY = 24 * 60 * 60_000;
/** Furthest day offered for a scheduled delivery, however long the stay */
const MAX_DAYS = 14;

const format = (ms: number, locale: string, tz: string | undefined, opts: Intl.DateTimeFormatOptions) => {
  try {
    return new Intl.DateTimeFormat(locale, { ...opts, timeZone: tz || undefined }).format(ms);
  } catch {
    return new Intl.DateTimeFormat(locale, opts).format(ms); // unknown time zone name
  }
};

/** "19:42" */
export const clock = (ms: number, tz?: string) => format(ms, "en-GB", tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const hourOf = (ms: number, tz?: string) => Number(clock(ms, tz).slice(0, 2));
/** "2026-12-14": the hotel's calendar day */
export const dayKey = (ms: number, tz?: string) => format(ms, "en-CA", tz, { year: "numeric", month: "2-digit", day: "2-digit" });

// Browsers don't carry Albanian dates (Chrome answers in English), so they are written here
const SQ_DAYS = ["e diel", "e hënë", "e martë", "e mërkurë", "e enjte", "e premte", "e shtunë"];
const SQ_DAYS_SHORT = ["die", "hën", "mar", "mër", "enj", "pre", "sht"];
const SQ_MONTHS = ["jan", "shk", "mar", "pri", "maj", "qer", "kor", "gus", "sht", "tet", "nën", "dhj"];
function sqDate(ms: number, tz?: string) {
  const [year, month, day] = dayKey(ms, tz).split("-").map(Number);
  return { weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), day, month: SQ_MONTHS[month - 1] };
}

export const weekday = (ms: number, lang: HotelLang, tz?: string) =>
  lang === "sq" ? SQ_DAYS[sqDate(ms, tz).weekday] : format(ms, LOCALE[lang], tz, { weekday: "long" });
/** "Thu 17 Dec", "enj 17 dhj", "Do., 17. Dez." */
export function shortDate(ms: number, lang: HotelLang, tz?: string): string {
  if (lang !== "sq") return format(ms, LOCALE[lang], tz, { weekday: "short", day: "numeric", month: "short" });
  const d = sqDate(ms, tz);
  return `${SQ_DAYS_SHORT[d.weekday]} ${d.day} ${d.month}`;
}

/** "Today", "Tomorrow", then "Wed 16 Dec". */
export function dayName(ms: number, now: number, lang: HotelLang, words: { today: string; tomorrow: string }, tz?: string): string {
  const key = dayKey(ms, tz);
  if (key === dayKey(now, tz)) return words.today;
  if (key === dayKey(now + DAY, tz)) return words.tomorrow;
  return shortDate(ms, lang, tz);
}

export type DayPart = "morning" | "afternoon" | "evening";
export function dayPart(ms: number, tz?: string): DayPart {
  const h = hourOf(ms, tz);
  return h >= 5 && h < 12 ? "morning" : h >= 12 && h < 18 ? "afternoon" : "evening";
}

/** Half-hour delivery times from the kitchen's lead time until check-out, by day. */
export function deliverySlots(now: number, leadMin: number, checkout: number, tz?: string): { day: string; slots: number[] }[] {
  const days = new Map<string, number[]>();
  const last = Math.min(checkout, now + MAX_DAYS * DAY);
  for (let t = Math.ceil((now + leadMin * 60_000) / SLOT) * SLOT; t <= last; t += SLOT) {
    const key = dayKey(t, tz);
    days.set(key, [...(days.get(key) ?? []), t]);
  }
  return [...days].map(([day, slots]) => ({ day, slots }));
}

/** When the guest can expect the order at the door. */
export const expectedMs = (o: HotelOrder, leadMin: number) => (o.deliver_at ? toMs(o.deliver_at) : toMs(o.created_at) + leadMin * 60_000);

/** Received → being prepared → ready → on its way → delivered. */
export function stepOf(o: HotelOrder): 0 | 1 | 2 | 3 | 4 {
  if (o.status === "served") return 4;
  if (o.status === "ready") return o.picked_up_at ? 3 : 2;
  return o.status === "preparing" ? 1 : 0;
}

/** Ordered for later, and the kitchen hasn't had to start yet. */
export const isScheduled = (o: HotelOrder, now: number) => o.status === "pending" && !!o.deliver_at && toMs(o.start_at ?? o.created_at) > now;
