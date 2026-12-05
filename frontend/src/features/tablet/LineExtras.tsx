/* A cart line's add-ons and kitchen notes, in the guest's language. */

import { NOTE_CHIPS } from "./i18n";
import { itemName } from "./pricing";
import { useTablet } from "./store";
import type { CartLine } from "./types";

function useExtras(line: CartLine) {
  const lang = useTablet((s) => s.lang);
  const options = (line.item.option_groups ?? [])
    .flatMap((g) => g.options)
    .filter((o) => (line.optionIds ?? []).includes(o.id))
    .map((o) => itemName(o, lang));
  const addons = [...options, ...line.item.addons.filter((a) => line.addonIds.includes(a.id)).map((a) => `+ ${itemName(a, lang)}`)];
  const notes = [...line.chips.map((id) => NOTE_CHIPS.find((c) => c.id === id)?.[lang] ?? id), line.note.trim()].filter(
    Boolean,
  );
  return { addons, notes };
}

/** One line: "+ Salsa · “pa qepë”". */
export function LineExtras({ line, className = "text-[13px]" }: { line: CartLine; className?: string }) {
  const { addons, notes } = useExtras(line);
  if (!addons.length && !notes.length) return null;
  return (
    <span className={`leading-snug text-guest-muted ${className}`}>
      {[...addons, ...(notes.length ? [`“${notes.join(", ")}”`] : [])].join(" · ")}
    </span>
  );
}

/** Size and add-ons as text, the kitchen note as an amber chip (review screen). */
export function LineDetails({ line }: { line: CartLine }) {
  const { addons, notes } = useExtras(line);
  const parts = [line.size, ...addons].filter(Boolean);
  return (
    <>
      {parts.length > 0 && <span className="text-[15px] leading-snug text-guest-muted">{parts.join(" · ")}</span>}
      {notes.length > 0 && (
        <span className="self-start rounded-lg bg-guest-warn-tint px-2.5 py-1 text-sm font-semibold text-guest-warn">
          “{notes.join(", ")}”
        </span>
      )}
    </>
  );
}
