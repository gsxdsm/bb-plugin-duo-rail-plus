import { z } from "zod";

const status = z.enum(["ok", "not_installed", "unauthenticated", "expired", "error"]);
const usageWindow = z.object({
  label: z.string(),
  kind: z.string().nullable(),
  model: z.string().nullable(),
  usedPercent: z.number(),
  resetsAt: z.string().nullable(),
});
type UsageWindow = z.infer<typeof usageWindow>;

const usageSample = z.object({
  at: z.number().finite(),
  usedPercent: z.number().finite(),
});
export type UsageSample = z.infer<typeof usageSample>;

const provider = z.object({
  providerId: z.string(),
  status,
  message: z.string().nullable(),
  planLabel: z.string().nullable(),
  weekly: usageWindow.nullable(),
  scopedWeekly: z.array(usageWindow),
  other: z.array(usageWindow),
  history: z.array(usageSample),
});

export const weeklySnapshotSchema = z.object({
  fetchedAt: z.number().nullable(),
  error: z.string().nullable(),
  providers: z.array(provider),
  hiddenProviders: z.array(z.string()),
}).transform(({ fetchedAt, error, providers, hiddenProviders }) => {
  const hidden = new Set(hiddenProviders);
  return {
    fetchedAt,
    items: providers.filter((item) => item.status !== "not_installed" && !hidden.has(item.providerId)),
    hiddenItems: providers.filter(item => item.status !== "not_installed" && hidden.has(item.providerId)),
    error,
  };
});

export const weeklyRefreshSchema = z.object({ ok: z.boolean() });
export const trackerPreferencesSchema = z.object({ enabledProviderIds: z.array(z.string()) });
export const trackerUsageSchema = z.object({
  fetchedAt: z.string(),
  providers: z.array(z.object({
    id: z.string(),
    name: z.string(),
    status,
    message: z.string().nullable().optional(),
    planLabel: z.string().nullable().optional(),
    windows: z.array(usageWindow.omit({ model: true }).extend({
      kind: usageWindow.shape.kind.optional().transform((kind) => kind ?? null),
      usedPercent: z.number().nullable(),
    })),
  })),
});

export function usagePluginUnavailable(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error &&
    (error.code === "plugin_not_found" || error.code === "plugin_not_running");
}

const trackerProviderIds: Record<string, string> = {
  antigravity: "acp-antigravity",
  claudeCode: "claude-code",
  cursor: "acp-cursor",
  grok: "acp-grok",
  openCode: "acp-opencode",
};

export type RailUsageItem = Omit<z.infer<typeof provider>, "history"> & {
  history: UsageSample[] | null;
  monthlyHistory?: UsageSample[];
  name?: string;
  hiddenBySource?: boolean;
};

export interface RailUsageSnapshot {
  items: RailUsageItem[];
  error: string | null;
}

// Older Weekly Usage snapshots put all Antigravity weeks in scopedWeekly
// and provide no corresponding history. Sample only distinct provider polls.
export function normalizeWeeklyUsage(
  snapshot: z.infer<typeof weeklySnapshotSchema>,
  previous?: RailUsageSnapshot,
): RailUsageSnapshot {
  const { fetchedAt, error } = snapshot;
  const items = [...snapshot.items, ...snapshot.hiddenItems.map(item => ({...item, hiddenBySource:true}))].map((item) => {
    if (item.providerId !== "acp-antigravity" || item.weekly || item.status !== "ok") return item;
    const active = item.scopedWeekly.filter(w => (resetTime(w) ?? 0) > (fetchedAt ?? 0));
    const candidates = active.length ? active : [...item.scopedWeekly];
    const weekly = candidates.sort((a, b) =>
      b.usedPercent - a.usedPercent || (a.model ?? "").localeCompare(b.model ?? "")
    )[0];
    if (!weekly) return item;
    const prior = previous?.items.find(p => p.providerId === item.providerId);
    let history = prior?.weekly && prior.weekly.model === weekly.model &&
      prior.weekly.label === weekly.label && prior.weekly.resetsAt === weekly.resetsAt
      ? prior.history ?? [] : [];
    const last = history.at(-1);
    if (fetchedAt !== null && (!last || fetchedAt > last.at)) {
      if (last && weekly.usedPercent + 5 < last.usedPercent) history = [];
      const sample = { at: fetchedAt, usedPercent: weekly.usedPercent };
      history = [...history.filter(p => p.at >= fetchedAt - WEEK), sample].slice(-1024);
    }
    return { ...item, weekly, scopedWeekly: item.scopedWeekly.filter(w => w !== weekly), history };
  });
  return { items, error };
}

function isTrackerWeeklyWindow(window: UsageWindow) {
  return window.kind === "weekly" || /week|seven day|7 day|7-day/i.test(window.label);
}

export function normalizeTrackerUsage(
  usage: z.infer<typeof trackerUsageSchema>,
  preferences: z.infer<typeof trackerPreferencesSchema>,
): RailUsageSnapshot {
  const enabled = new Set(preferences.enabledProviderIds);
  return {
    error: null,
    items: usage.providers.flatMap((item) => {
      if (item.status === "not_installed" || !enabled.has(item.id)) return [];
      const windows = item.windows.flatMap((window) => window.usedPercent === null
        ? []
        : [{ ...window, usedPercent: window.usedPercent, model: null }]);
      const weeklyWindows = windows.filter(isTrackerWeeklyWindow);
      return [{
        providerId: Object.hasOwn(trackerProviderIds, item.id) ? trackerProviderIds[item.id] : item.id,
        name: item.name,
        status: item.status,
        message: item.message ?? null,
        planLabel: item.planLabel ?? null,
        weekly: weeklyWindows[0] ?? null,
        scopedWeekly: weeklyWindows.slice(1),
        other: windows.filter((window) => !isTrackerWeeklyWindow(window)),
        history: null,
      }];
    }),
  };
}

export const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export function formatCompactDuration(ms: number) {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}

export function resetTime(window: UsageWindow) {
  const reset = window.resetsAt === null ? NaN : Date.parse(window.resetsAt);
  return Number.isFinite(reset) ? reset : null;
}

const fiveHourLabel = /(?<![\w.])(?:5|five)[\s_-]*(?:h|hrs?|hours?)\b|\bcurrent session\b/i;
const longerLabel = /\b(?:daily|days?|weekly|weeks?|monthly|months?)\b/i;

function isFiveHourWindow({ kind, label }: UsageWindow) {
  if (kind === "five-hour") return true;
  if (kind !== null && ["daily", "weekly", "monthly"].includes(kind)) return false;
  return fiveHourLabel.test(label) && !longerLabel.test(label);
}

/** Usage Tracker sends no model, only labels such as "Claude/GPT 5-hour" beside "Claude/GPT Weekly". */
function windowModel({ model, label }: UsageWindow) {
  return (model ?? label.replace(fiveHourLabel, "").replace(longerLabel, "").replace(/\b(?:limit|usage|window)\b/gi, ""))
    .trim().toLowerCase();
}

/** The 5-hour limit to feature: the one for the weekly limit's model, otherwise the one with least left. */
export function fiveHourWindow(item: RailUsageItem): UsageWindow | null {
  if (item.status !== "ok") return null;
  const windows = item.other.filter(isFiveHourWindow);
  const weekly = item.weekly;
  const sameModel = weekly ? windows.filter((window) => windowModel(window) === windowModel(weekly)) : [];
  return (sameModel.length ? sameModel : windows).reduce<UsageWindow | null>(
    (least, window) => least === null || window.usedPercent > least.usedPercent ? window : least,
    null,
  );
}

export function fiveHourReading(window: UsageWindow, now: number) {
  const remaining = 100 - clampPercent(window.usedPercent);
  const reset = resetTime(window);
  const minutes = reset === null ? 0 : Math.max(1, Math.round((reset - now) / MINUTE));
  const tone: "healthy" | "warning" | "critical" = remaining <= 10 ? "critical" : remaining <= 25 ? "warning" : "healthy";
  return {
    remaining, left: Math.round(remaining), reset, tone,
    expired: reset !== null && reset <= now,
    // The rings' compact duration drops the minutes, which matter in a window this short.
    countdown: [minutes >= 60 && `${Math.floor(minutes / 60)}h`, minutes % 60 > 0 && `${minutes % 60}m`].filter(Boolean).join(" "),
  };
}

/** The gauge's inner arc: none when the gauge already shows this window, or its reset has passed. */
export function fiveHourRing(item: RailUsageItem, now: number) {
  const window = fiveHourWindow(item);
  if (window === null || window === usageRing(item, now).window) return null;
  const reading = fiveHourReading(window, now);
  return reading.expired ? null : reading;
}

export function paceLabels(delta: number) {
  const magnitude = Number(Math.abs(delta).toFixed(1));
  const unit = magnitude === 1 ? "pt" : "pts";
  const crossed = (magnitude === 5 || magnitude === 10) && delta > magnitude;
  return {
    summary: magnitude === 0 ? "On pace"
      : `${crossed ? ">" : ""}${magnitude} ${unit} ${delta < 0 ? "behind" : "ahead of"} pace`,
    balance: `${crossed ? "<" : ""}${magnitude === 0 ? "" : delta < 0 ? "+" : "−"}${magnitude} ${unit}`,
  };
}

export function usageRing(item: RailUsageItem, now: number, monthly = false) {
  if (item.status !== "ok") return { window: null, value: "!", tone: null, status: item.message ?? {
    unauthenticated: "Sign in to see usage.",
    expired: "Provider sign-in expired.",
    error: "Provider usage could not be loaded.",
    not_installed: "Provider is not installed.",
  }[item.status] };

  const window = item.weekly ?? item.other.reduce<UsageWindow | null>(
    (highest, candidate) => highest === null || candidate.usedPercent > highest.usedPercent ? candidate : highest,
    null,
  );
  if (window === null) return { window, value: "—", tone: null, status: "No usage limit reported." };

  const used = clampPercent(window.usedPercent);
  const remaining = 100 - used;
  const reset = resetTime(window);
  const countdown = reset === null ? null : formatCompactDuration(reset - now);
  const period = monthly && reset !== null ? reset - billingStart(reset) : WEEK;
  const timeLeft = item.weekly !== null && reset !== null && reset > now && (!monthly || reset - now <= period) ? reset - now : null;
  const expectedRemaining = timeLeft === null ? null : clampPercent(100 * timeLeft / period);
  const elapsed = expectedRemaining === null ? null : (100 - expectedRemaining) / 100;
  const delta = expectedRemaining === null ? null : expectedRemaining - remaining;
  const pace = delta === null ? "Pace unavailable" : delta > 10 ? "Well ahead of pace"
    : delta > 5 ? "Ahead of pace" : delta < -5 ? "Under pace" : "On pace";
  // Keep the absolute usage fallback only when there is no weekly clock.
  const tone: "healthy" | "warning" | "critical" = delta === null
    ? used >= 90 ? "critical" : used >= 75 ? "warning" : "healthy"
    : delta > 10 ? "critical" : delta > 5 ? "warning" : "healthy";

  const projected = elapsed !== null && elapsed >= 0.02 ? used / elapsed : null;
  return {
    window, value: String(Math.round(remaining)), used, remaining, reset, countdown, tone, pace,
    expectedRemaining, delta,
    projected,
    earlyBy: projected !== null && projected > 100 ? period * (1 - 100 / projected) : null,
    dailyBudget: timeLeft === null ? null : remaining / Math.max(timeLeft / DAY, 1 / 24),
  };
}

function point(percentage: number, radius: number) {
  const angle = (135 + 270 * clampPercent(percentage) / 100) * Math.PI / 180;
  return { x: 25 + radius * Math.cos(angle), y: 25 + radius * Math.sin(angle) };
}

export function ringArc(percentage: number, radius = 22) {
  if (percentage <= 0) return null;
  const start = point(0, radius);
  const end = point(percentage, radius);
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${percentage > 200 / 3 ? 1 : 0} 1 ${end.x} ${end.y}`;
}

export function paceTick(percentage: number) {
  const start = point(percentage, 19.5);
  const end = point(percentage, 24.5);
  return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

const HISTORY_WIDTH = 280;
const HISTORY_HEIGHT = 100;

export type UsageHistoryGraph =
  | { kind: "hidden" }
  | { kind: "unavailable"; reason: string }
  | { kind: "collecting"; message: string }
  | {
      kind: "ready";
      start: number;
      reset: number;
      width: number;
      height: number;
      nowX: number;
      points: { at: number; x: number; y: number }[];
      path: string;
      estimate: string;
      gaps: string;
      area: string;
      lastDay: number | null;
    };

export function usageHistoryGraph(item: RailUsageItem, now: number, monthly = false): UsageHistoryGraph {
  if (item.status !== "ok" || item.weekly === null) return { kind: "hidden" };
  const canEstimate = monthly || item.providerId === "acp-antigravity";
  if (!canEstimate && item.history === null) return { kind: "unavailable", reason: "Usage history unavailable." };

  const reset = resetTime(item.weekly);
  if (reset === null) return { kind: "unavailable", reason: "Usage history unavailable (reset time unknown)." };

  const start = monthly ? billingStart(reset) : reset - WEEK;
  if (monthly && (now < start || now >= reset)) return {kind:"unavailable", reason:"Waiting for the current billing cycle."};
  const end = Math.min(now, reset);
  const interpolate = canEstimate && start <= now && now < reset;
  const points = (item.history ?? [])
    .filter((sample) => sample.at >= start && sample.at <= end)
    .sort((a, b) => a.at - b.at);
  if (interpolate && points.length === 0) {
    points.push({ at: now, usedPercent: item.weekly.usedPercent });
  }
  if (!interpolate && points.length < 2) return { kind: "collecting", message: "Collecting usage history…" };

  const x = (at: number) => ((at - start) / (reset - start)) * HISTORY_WIDTH;
  // Remaining quota falls from 100% at the top to 0% at the bottom.
  const samples = points.map(({ at, usedPercent }) => ({ at, x: x(at), y: clampPercent(usedPercent) }));
  const first = samples[0];
  const last = samples[samples.length - 1];
  const move = (sample: typeof first) => `${sample.x.toFixed(1)},${sample.y.toFixed(1)}`;
  // Keep the full-allowance assumption out of measured samples and daily stats.
  const estimate = interpolate && first.at > start ? `M0,0 L${move(first)}` : "";
  let path = `M${move(first)}`;
  let gaps = "";
  let area = path;
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1];
    const current = samples[i];
    const line = ` L${move(current)}`;
    // Weekly Usage normally samples every ten minutes.
    if (current.at - previous.at > 30 * MINUTE) {
      gaps += `M${move(previous)}${line}`;
      path += ` M${move(current)}`;
    } else {
      path += line;
    }
    area += line;
  }
  area += ` V${HISTORY_HEIGHT} H${first.x} Z`;
  const yesterday = [...samples].reverse().find(sample => sample.at <= now - DAY);
  const lastDay = yesterday && now - DAY - yesterday.at <= 30 * MINUTE && now - last.at <= 30 * MINUTE
    ? last.y - yesterday.y : null;
  return {
    kind: "ready", start, reset, width: HISTORY_WIDTH, height: HISTORY_HEIGHT,
    nowX: Math.min(HISTORY_WIDTH, Math.max(0, x(now))),
    points: samples, path, estimate, gaps, area, lastDay,
  };
}

export function openCodeMonth(item: RailUsageItem) {
  if (item.providerId !== "acp-opencode" || item.status !== "ok") return undefined;
  return item.other.find(w => w.kind === "monthly" || /\bmonthly\b/i.test(w.label));
}

// OpenCode reports the next billing reset. Clamp the previous anniversary
// to the last day of its month (e.g. March 31 -> February 28).
export function billingStart(reset: number) {
  const date = new Date(reset);
  const day = date.getUTCDate();
  date.setUTCDate(0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime();
}

export function recordMonth(item: RailUsageItem, at: number, storage?: Pick<Storage, "getItem" | "setItem">) {
  const window = openCodeMonth(item);
  const reset = window && resetTime(window);
  if (!window || !reset || !Number.isFinite(at) || at >= reset || at < billingStart(reset)) return [];
  const key = "bb-plugin:duo-rail-plus:opencode-month";
  let points: UsageSample[] = [];
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? "null");
    if (saved?.reset === reset && saved.plan === item.planLabel) {
      points = z.array(usageSample).parse(saved.points).filter(p => p.at >= billingStart(reset) && p.at < at);
    }
  } catch { /* A missing or malformed cache starts a new series. */ }
  const last = points.at(-1);
  if (!last || at - last.at >= 10 * MINUTE || last.usedPercent !== window.usedPercent) {
    points.push({at, usedPercent: window.usedPercent});
    try {
      storage?.setItem(key, JSON.stringify({reset, plan: item.planLabel, points: points.slice(-5000)}));
    } catch { /* A full or blocked cache should not hide the graph. */ }
  }
  return points;
}
