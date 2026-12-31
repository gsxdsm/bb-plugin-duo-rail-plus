import { z } from "zod";
import type { Display } from "./layout";

export const DEFAULT_HOLD_MS = 250;
export const holdDuration = z.number().int().min(100).max(2000);
export function holdMs(value: unknown) {
  return holdDuration.safeParse(value).data ?? DEFAULT_HOLD_MS;
}

export function orderedProviders<T extends {providerId: string}>(items: T[], order: unknown, hidden: unknown) {
  const list = (v: unknown) => typeof v === "string" ? v.split(",").map(id => id.trim()).filter(Boolean) : [];
  const exclude = new Set(list(hidden));
  const ids = [...new Set(list(order))];
  const rank = (item: T) => {
    const index = ids.indexOf(item.providerId);
    return index < 0 ? ids.length : index;
  };
  return items.filter(item => !exclude.has(item.providerId)).sort((a,b) => rank(a) - rank(b));
}

export function railOptions(values: Record<string, unknown>, display: Display) {
  const position = values[display + "Usage"];
  const number = (key: string, fallback: number, min: number, max: number) => {
    const n = values[key];
    return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  return {
    show: values.showUsageRings !== false && position !== "hidden",
    below: position === "below",
    size: number("buttonSize",48,44,72),
    gap: number("buttonGap",6,0,32),
    ringSize: number("ringSize",43,38,64),
    ringGap: number("ringGap",8,0,32),
    margin: number("bottomMargin",8,0,100),
  };
}

// Reference at 3x: the status gauge sits 144px from the edge of a 252px strip.
// Mirror the 6pt correction, reducing it only to keep narrow targets in bounds.
export function railShift(width: number, size: number) {
  return Math.min(6, Math.max(0, (width - Math.max(44, size)) / 2));
}
