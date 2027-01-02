import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  experimental_ProviderIcon as ProviderIcon,
  experimental_useProviders,
  experimental_useRpcQuery,
  useRpc,
  useSdk,
  useSettings,
  type PluginBrowserBbSdk,
} from "@get-bb/plugin-sdk/app";
import { antigravityLogo } from "./app/antigravity";
import { rpcContract, type RingPreferences } from "./shared/contract";
import { orderedProviders, railOptions } from "./shared/plus";
import type { Display } from "./shared/layout";
import { paceColors } from "./pace-colors";
import { planUsageRailStack, type UsageRailMetrics } from "./rail-logic";
import {
  clampPercent,
  fiveHourReading,
  fiveHourRing,
  fiveHourWindow,
  formatCompactDuration,
  paceTick,
  paceLabels,
  normalizeTrackerUsage,
  normalizeWeeklyUsage,
  openCodeMonth,
  recordMonth,
  resetTime,
  ringArc,
  usageHistoryGraph,
  usagePluginUnavailable,
  trackerPreferencesSchema,
  trackerUsageSchema,
  usageRing,
  weeklyRefreshSchema,
  weeklySnapshotSchema,
  type RailUsageItem,
  type RailUsageSnapshot,
  type UsageHistoryGraph,
} from "./usage-ring-logic";

const WEEKLY = "weekly-usage";
const TRACKER = "usage-tracker";
const TRACK = ringArc(100) ?? "";
const INNER_RADIUS = 17.4; // Half a unit clear of the pace tick's round cap.
const INNER_TRACK = ringArc(100, INNER_RADIUS) ?? "";
const clock = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export const usageRailCss = `
.bb-duo-usage-ring, .bb-duo-usage-popover {
  font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
}
.bb-duo-usage-stack {
  position: fixed;
  z-index: 47;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  color: var(--foreground);
}
.bb-duo-usage-ring {
  scroll-snap-align: start;
  flex: none;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1;
  border: 0;
  border-radius: 50%;
  padding: 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
  touch-action: pan-y;
  -webkit-tap-highlight-color: transparent;
}
.bb-duo-usage-ring:focus-visible, .bb-duo-usage-popover button:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}
.bb-duo-usage-ring[aria-expanded="true"], .bb-duo-usage-ring:active {
  background: color-mix(in oklab, var(--ink) 8%, transparent);
}
.bb-duo-usage-face { position: relative; max-width: 100%; font-size: 10px; aspect-ratio: 1; }
.bb-duo-usage-face > svg { display: block; width: 100%; height: 100%; }
.bb-duo-usage-track { stroke: color-mix(in oklab, var(--ink) 22%, transparent); }
.bb-duo-usage-tick { stroke: color-mix(in oklab, var(--ink) 78%, var(--canvas)); }
.bb-duo-usage-center, .bb-duo-usage-value {
  position: absolute;
  inset-inline: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  line-height: 1;
}
.bb-duo-usage-center { inset-block: 0 6%; flex-direction: column; gap: 1px; }
.bb-duo-usage-icon { display: flex; align-items: center; justify-content: center; width: 35%; height: 37%; font-weight: 650; }
.bb-duo-usage-icon > * { width: 100%; height: 100%; }
.bb-duo-usage-countdown {
  font-size: 8px;
  font-weight: 600;
  color: var(--muted-foreground);
  white-space: nowrap;
}
.bb-duo-usage-inner { stroke-width: 1.7; }
.bb-duo-usage-inner-track { stroke: var(--foreground); opacity: .13; }
.bb-duo-usage-inner-track[data-empty] { opacity: .45; }
.bb-duo-usage-inner-value { stroke: var(--foreground); opacity: .9; }
.bb-duo-usage-face[data-five-hour] .bb-duo-usage-icon { width: 31.5%; height: 33.3%; }
.bb-duo-usage-face[data-five-hour] .bb-duo-usage-countdown { font-size: 7px; }
.bb-duo-usage-value {
  bottom: -3%;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.bb-duo-usage-popover {
  position: fixed;
  z-index: 48;
  overflow-y: auto;
  overscroll-behavior: contain;
  container: duo-usage / inline-size;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 20px;
  padding: 16px;
  background: var(--popover);
  color: var(--popover-foreground);
  box-shadow: 0 6px 24px color-mix(in oklab, var(--ink) 17%, transparent);
  font-size: 12px;
  line-height: 1.4;
}
.bb-duo-usage-popover h2 { font-size: 14px; display: flex; align-items: center; gap: 8px; margin: 0; font-weight: 650; }
.bb-duo-usage-popover h2 > [aria-hidden] { width: 1em; height: 1em; }
.bb-duo-usage-popover p { margin: 6px 0; overflow-wrap: anywhere; }
.bb-duo-usage-headline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; font-size: 14px; font-weight: 600; }
.bb-duo-usage-headline strong { font-size: 18px; }
.bb-duo-usage-headline small { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--muted-foreground); }
.bb-duo-usage-meter-row { display: flex; align-items: center; gap: 5px; color: var(--muted-foreground); }
.bb-duo-usage-meter { flex: 1; color: var(--popover-foreground); position: relative; height: 6px; margin: 12px 0; background: color-mix(in srgb, currentColor 16%, transparent); border-radius: 6px; }
.bb-duo-usage-meter div { background: var(--pace); border-radius: inherit; height: 100%; }
.bb-duo-usage-meter i { position: absolute; top: -3px; width: 2px; height: 12px; background: currentColor; transform: translateX(-50%); }
.bb-duo-usage-five-hour { margin-top: 16px; }
.bb-duo-usage-popover .bb-duo-usage-five-hour > .bb-duo-usage-history-label { color: inherit; font-weight: 600; }
.bb-duo-usage-popover dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(6rem, 100%), 1fr)); gap: 6px; margin: 10px 0; }
@container duo-usage (min-width: 19rem) {
  .bb-duo-usage-popover dl { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .bb-duo-usage-popover dl div:nth-child(4) { grid-column: 1 / -1; }
}
.bb-duo-usage-popover dl div { background: var(--secondary); border-radius: 10px; padding: 8px 10px; }
.bb-duo-usage-popover dt { color: var(--muted-foreground); font-size: .75rem; }
.bb-duo-usage-popover dd { margin: 0; font-size: 17px; font-weight: 650; overflow-wrap: anywhere; }
.bb-duo-usage-popover ul { margin: 8px 0; padding: 8px 0 0; border-top: 1px solid var(--border); list-style: none; }
.bb-duo-usage-popover li + li { margin-top: 4px; }
.bb-duo-usage-popover footer { display: flex; flex-wrap: wrap; gap: 8px; }
.bb-duo-usage-popover button {
  min-height: 44px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--secondary);
  color: var(--secondary-foreground);
  cursor: pointer;
}
.bb-duo-usage-popover button:disabled { opacity: 0.65; cursor: default; }
.bb-duo-usage-popover [role="alert"] { color: var(--destructive-text); }
.bb-duo-usage-history {
  margin: 8px 0;
  padding-top: 8px;
  border-top: 1px solid var(--border);
}
.bb-duo-usage-history-label {
  margin: 0 0 4px;
  font-size: var(--text-xs, 0.75rem);
  color: var(--muted-foreground);
}
.bb-duo-usage-history svg {
  display: block;
  width: 100%;
  height: auto;
  color: var(--muted-foreground);
  fill: currentColor;
  font-size: 8px;
}
@container duo-usage (max-width: 19rem) {
  .bb-duo-usage-history svg { font-size: 12px; }
  .bb-duo-usage-headline small { width: 100%; }
}
.bb-duo-usage-long-date { display: none; }
@container duo-usage (min-width: 26rem) {
  .bb-duo-usage-long-date { display: inline; }
  .bb-duo-usage-short-date { display: none; }
}
.bb-duo-usage-legend { display: flex; gap: 4px 10px; flex-wrap: wrap; color: var(--muted-foreground); font-size: 10px; }
.bb-duo-usage-legend i { display: inline-block; width: 14px; margin: 0 4px 3px 0; border-top: 2px solid var(--pace); }
.bb-duo-usage-popover .bb-duo-usage-history-note {
  margin: 0;
  font-size: var(--text-xs, 0.75rem);
  color: var(--muted-foreground);
}
`;

type UsageSource = {
  pluginId: typeof WEEKLY | typeof TRACKER;
  snapshot: RailUsageSnapshot;
  fetchedAt: number | null;
};

async function loadUsage(plugins: PluginBrowserBbSdk["plugins"], signal: AbortSignal, previous?: RailUsageSnapshot): Promise<UsageSource | null> {
  try {
    const snapshot = await plugins.callRpc({
      pluginId: WEEKLY, method: "usage_snapshot", input: {}, outputSchema: weeklySnapshotSchema, signal,
    });
    return { pluginId: WEEKLY, fetchedAt: snapshot.fetchedAt, snapshot: normalizeWeeklyUsage(snapshot, previous) };
  } catch (error) {
    if (signal.aborted || !usagePluginUnavailable(error)) throw error;
  }

  try {
    const [usage, preferences] = await Promise.all([
      plugins.callRpc({ pluginId: TRACKER, method: "getUsage", outputSchema: trackerUsageSchema, signal }),
      plugins.callRpc({ pluginId: TRACKER, method: "getPreferences", outputSchema: trackerPreferencesSchema, signal }),
    ]);
    return { pluginId: TRACKER, fetchedAt: Date.parse(usage.fetchedAt), snapshot: normalizeTrackerUsage(usage, preferences) };
  } catch (error) {
    if (signal.aborted || !usagePluginUnavailable(error)) throw error;
    return null;
  }
}

export function useUsage(active: boolean) {
  const rpc = useRpc<typeof rpcContract>();
  const readPrefs = experimental_useRpcQuery({ contract:rpcContract, method:"rings.get", input:{} });
  const prefs = readPrefs.data;
  const save = async (next: RingPreferences) => {
    await rpc.call("rings.set", next);
    await readPrefs.refetch();
  };
  const sdk = useSdk();
  const [source, setSource] = useState<UsageSource | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const previousWeekly = useRef<RailUsageSnapshot | undefined>(undefined);
  const scope = useRef<{ actions: AbortController; read: AbortController | null } | null>(null);

  const read = useCallback(async () => {
    const session = scope.current;
    if (session === null || document.visibilityState !== "visible") return false;

    session.read?.abort();
    const request = new AbortController();
    session.read = request;
    setNow(Date.now());
    try {
      const next = await loadUsage(sdk.plugins, request.signal, previousWeekly.current);
      if (request.signal.aborted) return false;
      const opencode = next?.snapshot.items.find(item => openCodeMonth(item));
      if (opencode && next?.fetchedAt) {
        let storage: Storage | undefined;
        try { storage = window.localStorage; } catch { /* Storage disabled. */ }
        opencode.monthlyHistory = recordMonth(opencode, next.fetchedAt, storage);
      }
      previousWeekly.current = next?.pluginId === WEEKLY ? next.snapshot : undefined;
      setNow(Date.now());
      setLoaded(true);
      setSource(next);
      setReadError(null);
      return next !== null;
    } catch {
      if (!request.signal.aborted) setReadError("Could not update usage. Showing the last available readings.");
      return false;
    } finally {
      request.abort();
      if (session.read === request) session.read = null;
    }
  }, [sdk]);

  useLayoutEffect(() => {
    if (!active) return;
    const session: NonNullable<typeof scope.current> = { actions: new AbortController(), read: null };
    scope.current = session;
    const refresh = () => {
      if (document.visibilityState === "visible") void read();
      else session.read?.abort();
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      scope.current = null;
      session.read?.abort();
      session.actions.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, read]);

  return {
    prefs, save,
    loading: !source && !readError && !readPrefs.error && !loaded,
    items: source?.snapshot.items ?? [],
    error: readPrefs.error?.message ?? readError ?? source?.snapshot.error ?? null,
    canHide: !!prefs,
    now,
    async refresh() {
      const signal = scope.current?.actions.signal;
      if (!signal || !source) return;
      if (source.pluginId === WEEKLY) {
        const { ok } = await sdk.plugins.callRpc({
          pluginId: WEEKLY, method: "usage_refresh", input: {}, outputSchema: weeklyRefreshSchema, signal,
        });
        if (!ok) throw new Error("Could not refresh usage.");
      }
      if (!signal.aborted && !await read()) throw new Error("Could not refresh usage.");
    },
    async hide(providerId: string) {
      if (!prefs) return;
      await save({...prefs, hidden: [...new Set([...prefs.hidden, providerId])]});
    },
  };
}

type ProviderEntry = ReturnType<typeof experimental_useProviders>["providers"][number];

export function ProviderMark({ item, entry }: { item: RailUsageItem; entry: ProviderEntry | undefined }) {
  if (["opencode", "acp-opencode"].includes(item.providerId)) {
    // Monochrome artwork from https://opencode.ai/brand
    return <svg viewBox="0 0 240 300" aria-hidden="true" fill="currentColor" style={{filter:"grayscale(1) contrast(3)"}}>
      <path d="M180 240H60V120H180V240Z" fillOpacity=".25" />
      <path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" />
    </svg>;
  }
  if (["antigravity", "acp-antigravity", "acp-antigravity-acp"].includes(item.providerId)) {
    return <img src={antigravityLogo} alt="" aria-hidden="true" />;
  }
  if (["muse", "muse-code", "acp-muse-code"].includes(item.providerId)) {
    // The Muse Code registry icon has two paths. Center just the M without the prompt chevron.
    // https://github.com/agentclientprotocol/registry/blob/main/muse-code/icon.svg
    return (
      <svg viewBox="4.64 2 20 20" fill="#2583FF" aria-hidden="true">
        <path d="M9.12 5.39C9.87 5.39 10.39 5.85 10.39 6.72C10.39 7.59 10.23 8.77 10.02 10.34C9.88 11.54 9.65 13.08 9.54 13.76C9.77 13.32 10.3 12.31 10.39 12.11C11.5 9.87 12.67 7.87 13.01 7.33C13.45 6.6 13.9 6.32 14.47 6.32C15.21 6.32 15.62 6.91 15.62 7.87C15.62 8.62 15.51 9.95 15.36 11.34C15.29 11.95 15.18 13.21 15.1 14.05C15.82 12.77 17.15 10.41 17.69 9.59C18.15 8.87 18.62 8.41 19.29 8.41C19.88 8.41 20.46 8.78 20.43 9.8C20.36 11.31 20.15 14.53 20.05 16.01C20.85 14.83 21.55 13.7 21.9 13.12C22.23 12.57 22.55 12.11 23.15 12.11C23.66 12.11 24 12.45 24 13.02C24 13.59 23.59 14.29 23.23 14.92C22.87 15.55 22.16 16.59 21.73 17.13C21.32 17.65 21.03 17.97 20.75 18.18C20.41 18.46 20.06 18.61 19.54 18.61C19.08 18.61 18.7 18.46 18.44 18.18C18.16 17.89 18.03 17.46 18.01 16.94C18 16.41 18.06 15.44 18.15 14.58C18.23 13.57 18.33 12.61 18.4 11.96C17.68 13.28 16.17 16 15.49 17.07C14.83 18.12 14.52 18.48 13.82 18.48C13.11 18.48 12.82 17.99 12.8 17.23C12.79 16.41 13.39 11.58 13.61 9.88C13.24 10.64 12.43 12.34 11.93 13.36C11.42 14.41 10.55 16.17 9.94 17.2C9.5 17.94 8.98 18.48 8.24 18.48C7.5 18.48 7.16 17.9 7.16 17.08C7.16 16.26 7.3 15.05 7.57 13.39C7.66 12.79 8.17 9.58 8.4 8.16C8.08 8.66 7.6 9.42 7.27 9.87C6.9 10.37 6.6 10.57 6.18 10.57C5.93 10.57 5.72 10.45 5.57 10.31C5.39 10.14 5.28 9.9 5.28 9.64C5.28 9.27 5.38 8.95 5.87 8.29C6.37 7.58 6.95 6.82 7.45 6.3C8.02 5.71 8.51 5.39 9.12 5.39Z" />
      </svg>
    );
  }
  if (entry) return <ProviderIcon providerKind="agent" provider={entry} aria-hidden />;
  return <span aria-hidden>{(item.name ?? item.providerId).slice(0, 1).toUpperCase()}</span>;
}

function percent(value: number) {
  return `${Math.round(value)}%`;
}

const fullDate = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const dayLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function UsageHistorySection({ graph, busy, period }: { graph: UsageHistoryGraph; busy: boolean; period: string }) {
  if (graph.kind === "hidden") return null;
  if (graph.kind !== "ready") return (
    <p className="bb-duo-usage-history-note" aria-busy={busy}>
      {graph.kind === "collecting" ? graph.message : graph.reason}
    </p>
  );
  const { width, height, points, nowX } = graph;
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <div className="bb-duo-usage-history" aria-busy={busy}>
      <div className="bb-duo-usage-history-label">{points.length === 1 ? "Estimated since reset" : `History since ${clock.format(first.at)} · ${formatCompactDuration(last.at - first.at)}`}</div>
      <svg viewBox="-38 -19 326 143" role="img"
        aria-label={`${period} quota remaining: ${percent(100 - last.y)} against even pace.${graph.estimate || graph.gaps ? " Dotted segments are estimates." : ""}`}>
        {[0, 50, 100].map(y => <g key={y}>
          <line y1={y} y2={y} x2={width} stroke="currentColor" opacity=".25" strokeDasharray={y === 50 ? "2 3" : undefined} />
          <text x="-5" y={y + 3} textAnchor="end">{100 - y}%</text>
        </g>)}
        <line x2={width} y2={height} stroke="currentColor" strokeDasharray="4 4" opacity=".8" />
        <line x1={nowX} x2={nowX} y2={height} stroke="currentColor" />
        <text x={Math.min(nowX, width - 12)} y="-6" textAnchor="middle">Now</text>
        <g color="var(--pace)">
          {graph.estimate && <path d={graph.estimate} fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeDasharray="0.1 4" />}
          <path d={graph.area} fill="currentColor" opacity=".11" />
          <path d={graph.path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path d={graph.gaps} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="0.1 4" />
          {points.map(({ x, y }, i) => {
            if (i !== 0 && i !== points.length - 1 && points.length > 36) return null;
            return <circle key={i} cx={x} cy={y} r={i === 0 ? 4 : 2.8}
              fill="currentColor" stroke="var(--popover)" strokeWidth="1.25" />;
          })}
        </g>
        {[graph.start, (graph.start + graph.reset) / 2, graph.reset].map((at, i) => (
          <text key={at} y="116" x={i * width / 2} textAnchor={i === 0 ? "start" : i === 1 ? "middle" : "end"}>
            <tspan className="bb-duo-usage-short-date">{dayLabel.format(at)}</tspan>
            <tspan className="bb-duo-usage-long-date">{fullDate.format(at)}</tspan>
          </text>
        ))}
      </svg>
      <div className="bb-duo-usage-legend">
        <span><i />{period} left</span>
        {(graph.estimate || graph.gaps) && <span><i style={{ borderTopStyle: "dotted" }} />Interpolated</span>}
        <span><i style={{ borderTop: "1px dashed currentColor" }} />Even pace</span>
        <span><b style={{ color: "var(--pace)" }}>●</b> First reading</span>
      </div>
    </div>
  );
}

type FiveHourWindow = NonNullable<ReturnType<typeof fiveHourWindow>>;

function FiveHourSection({ id, window, now, colors }: {
  id: string;
  window: FiveHourWindow;
  now: number;
  colors: ReturnType<typeof paceColors>;
}) {
  const { left, reset, tone, expired, countdown } = fiveHourReading(window, now);
  return (
    <div role="group" aria-labelledby={id} className="bb-duo-usage-five-hour" style={{ "--pace": colors[tone] } as CSSProperties}>
      <p id={id} className="bb-duo-usage-history-label">5-hour limit{window.model && ` · ${window.model}`}</p>
      {expired ? <p>Reset passed, waiting for a new reading</p> : <>
        <div className="bb-duo-usage-headline">
          <strong>{left}% left</strong>
          {reset !== null && <small>Resets {timeOfDay.format(reset)} · in {countdown}</small>}
        </div>
        <div className="bb-duo-usage-meter" aria-hidden><div style={{ width: left + "%" }} /></div>
      </>}
    </div>
  );
}

export function UsageDetails({
  id, item, entry, name, metrics, top, source, dismiss, colors,
}: {
  colors: ReturnType<typeof paceColors>;
  id: string;
  item: RailUsageItem;
  entry: ProviderEntry | undefined;
  name: string;
  metrics: UsageRailMetrics;
  top: number;
  source: ReturnType<typeof useUsage>;
  dismiss: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<"refresh" | "hide" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [item.providerId]);

  const month = openCodeMonth(item);
  const [showMonth, setShowMonth] = useState(false);
  const monthly = !!month && (showMonth || !item.weekly);
  const selected = monthly ? {...item, weekly: month, history: item.monthlyHistory ?? []} : item;
  const reading = usageRing(selected, source.now, monthly);
  const labels = reading.window && reading.delta !== null ? paceLabels(reading.delta) : null;
  const graph = usageHistoryGraph(selected, source.now, monthly);
  const bottom = metrics.viewportTop + metrics.viewportHeight - Math.max(12, metrics.safeAreaBottom);
  const firstTop = metrics.viewportTop + 12;
  const panelTop = Math.max(firstTop, Math.min(top, bottom - 620));
  const safeEdge = metrics.railWidth + 12;
  const fiveHour = fiveHourWindow(item);
  const fiveHourSection = fiveHour && <FiveHourSection id={`${id}-five-hour`} window={fiveHour} now={source.now} colors={colors} />;
  const secondary = [...(monthly && item.weekly ? [item.weekly] : []), ...item.scopedWeekly, ...item.other].filter((window) => window !== reading.window && window !== fiveHour);
  return (
    <section
      ref={panel}
      id={id}
      role="dialog"
      aria-labelledby={`${id}-heading`}
      tabIndex={-1}
      data-bb-duo-usage-popover=""
      className="bb-duo-usage-popover"
      style={{
        ...{ "--pace": reading.tone ? colors[reading.tone] : "currentColor" },
        [metrics.railSide]: safeEdge,
        top: panelTop,
        maxHeight: bottom - panelTop,
        width: `min(30rem, ${metrics.viewportWidth - safeEdge - 12}px)`,
      }}
    >
      <h2 id={`${id}-heading`}><ProviderMark item={item} entry={entry} />{name} usage</h2>
      {item.planLabel && <p>{item.planLabel}</p>}
      {month && item.weekly && <div role="group" aria-label="Usage period" style={{display:"flex",gap:6}}>
        {["Weekly", "Monthly"].map((label, index) => {
          const chosen = monthly === (index === 1);
          return <button key={label} type="button" aria-pressed={chosen} onClick={() => setShowMonth(index === 1)}
            style={{flex:1, padding:8, borderRadius:9, fontWeight:600, background:chosen ? "var(--secondary)" : "transparent", color:chosen ? "var(--foreground)" : "var(--muted-foreground)"}}>{label}</button>;
        })}
      </div>}
      {/* Without a weekly limit the headline can be this same window: show it once, as the 5-hour section. */}
      {reading.window && reading.window === fiveHour ? fiveHourSection : reading.window ? (
        <>
          <p className="bb-duo-usage-history-label">{reading.window.label} · {100 - Math.round(reading.remaining)}% used</p>
          <div className="bb-duo-usage-headline">
            <strong>{reading.value}% left</strong>
            {selected.weekly && <span style={{ color: "var(--pace)" }}>{reading.pace.toLowerCase()}</span>}
            <small>{reading.reset === null ? "Reset unavailable" : `Resets ${monthly ? fullDate.format(reading.reset) : clock.format(reading.reset)} · in ${reading.countdown}`}</small>
          </div>
          <div className="bb-duo-usage-meter-row" aria-hidden>
            <div className="bb-duo-usage-meter">
              <div style={{ width: reading.remaining + "%" }} />
              {reading.expectedRemaining !== null && <i style={{ left: reading.expectedRemaining + "%" }} />}
            </div>
            {reading.value}% left
          </div>
          {labels && <p style={{ color: "var(--pace)" }}>
            {labels.summary}
            {reading.earlyBy !== null &&
              ` · At this rate you’d run out ~${formatCompactDuration(reading.earlyBy)} before reset`}
          </p>}
          {/* After the pace line, which is about the weekly limit. */}
          {fiveHourSection}
          {labels && <dl>
            <div><dt>vs. pace</dt><dd style={{ color: "var(--pace)" }}>{labels.balance}</dd></div>
            <div><dt>Daily budget</dt><dd>{reading.dailyBudget?.toFixed(1)}%/day</dd></div>
            <div><dt>At reset</dt><dd>{reading.projected === null ? "—" : percent(clampPercent(100 - reading.projected)) + " left"}</dd></div>
            {graph.kind === "ready" && graph.lastDay !== null &&
              <div><dt>Used last 24h</dt><dd>{graph.lastDay > 0 ? "+" : ""}{Number(graph.lastDay.toFixed(1))} pts</dd></div>}
          </dl>}
          <UsageHistorySection period={monthly ? "Monthly" : "Weekly"} graph={graph} busy={busy === "refresh"} />
        </>
      ) : <p>{reading.status}</p>}
      {item.status === "ok" && secondary.length > 0 && (
        <ul aria-label="Other usage windows">
          {secondary.map((window, index) => {
            const reset = resetTime(window);
            return <li key={index}>
              {window.label}{window.model && !window.label.includes(window.model) && ` (${window.model})`} · {percent(clampPercent(window.usedPercent))} used
              {reset !== null && ` · ${formatCompactDuration(reset - source.now)}`}
            </li>;
          })}
        </ul>
      )}
      {source.error && <p role="status">{source.error}</p>}
      {actionError && <p role="alert">{actionError}</p>}
      <footer>
        <button type="button" disabled={busy !== null} onClick={async () => {
          setBusy("refresh");
          setActionError(null);
          try {
            await source.refresh();
          } catch {
            setActionError("Could not refresh usage.");
          } finally {
            setBusy(null);
          }
        }}>{busy === "refresh" ? "Refreshing…" : "Refresh"}</button>
        {source.canHide && <button type="button" disabled={busy !== null} onClick={async () => {
          setBusy("hide");
          setActionError(null);
          try {
            await source.hide(item.providerId);
            dismiss();
          } catch {
            setActionError("Could not hide provider.");
          } finally {
            setBusy(null);
          }
        }}>Hide from rail</button>}
      </footer>
    </section>
  );
}

export function UsageStack({ metrics, layout, source }: {
  metrics: UsageRailMetrics;
  layout: NonNullable<ReturnType<typeof planUsageRailStack>>;
  source: ReturnType<typeof useUsage>;
}) {
  const { providers } = experimental_useProviders();
  const { values } = useSettings();
  const colors = paceColors(values ?? {});
  const dialogId = useId();
  const [selection, setSelection] = useState<{ id: string; button: HTMLButtonElement } | null>(null);
  const selected = source.items.find((item) => item.providerId === selection?.id);
  useEffect(() => {
    if (selection && !selected) setSelection(null);
  }, [selection, selected]);
  const entries = new Map(providers.map((entry) => [entry.id, entry]));
  const nameOf = (item: RailUsageItem) => entries.get(item.providerId)?.displayName ?? item.name ?? item.providerId;

  useEffect(() => {
    if (!selection || !selected) return;
    const controller = new AbortController();
    document.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Element && !event.target.closest(".bb-duo-usage-ring, [data-bb-duo-usage-popover]")) {
        setSelection(null);
      }
    }, { capture: true, signal: controller.signal });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        setSelection(null);
        selection.button.focus({ preventScroll: true });
      }
    }, { signal: controller.signal });
    return () => controller.abort();
  }, [selection, selected]);

  return <>
    <section
      aria-label="Provider usage"
      className="bb-duo-usage-stack"
      onScroll={() => setSelection(null)}
      style={{
        left: layout.left, top: layout.top, width: layout.width, gap: layout.gap,
        maxHeight: layout.scrollable ? Math.floor((layout.maxHeight + layout.gap) / (layout.width + layout.gap)) * (layout.width + layout.gap) - layout.gap : layout.maxHeight, overflowY: layout.scrollable ? "auto" : "hidden",
      }}
    >
      {source.items.map((item) => {
        const reading = usageRing(item, source.now);
        const name = nameOf(item);
        const opened = item === selected;
        const arc = reading.window ? ringArc(reading.remaining) : null;
        const fiveHour = fiveHourRing(item, source.now);
        // From the rounded value, so "0% left" leaves no round-cap dot.
        const innerArc = fiveHour && ringArc(fiveHour.left, INNER_RADIUS);
        const innerColor = fiveHour && fiveHour.tone !== "healthy" ? { stroke: colors[fiveHour.tone] } : undefined;
        const label = reading.window ? [
          name, reading.window.label, `${reading.value}% left`, item.weekly && reading.pace, reading.countdown && `resets in ${reading.countdown}`,
          fiveHour && `5-hour limit ${fiveHour.left}% left`,
        ].filter(Boolean).join(", ") : `${name}, ${reading.status}`;
        return (
          <button key={item.providerId} type="button" className="bb-duo-usage-ring"
            style={{ height: layout.width }}
            aria-label={label} aria-expanded={opened} aria-controls={opened ? dialogId : undefined}
            onClick={(event) => setSelection(opened ? null : { id: item.providerId, button: event.currentTarget })}
          >
            <span className="bb-duo-usage-face" data-tone={reading.tone} data-five-hour={fiveHour ? "" : undefined} style={{ width: layout.ringSize }} aria-hidden>
              <svg viewBox="0 0 50 50" aria-hidden="true" fill="none" strokeWidth="3.8" strokeLinecap="round">
                <path className="bb-duo-usage-track" d={TRACK} />
                {arc && <path stroke={reading.tone ? colors[reading.tone] : undefined} d={arc} />}
                {values?.showTicks !== false && reading.window && reading.expectedRemaining !== null &&
                  <line className="bb-duo-usage-tick" strokeWidth="1.5" {...paceTick(reading.expectedRemaining)} />}
                {fiveHour && <path className="bb-duo-usage-inner bb-duo-usage-inner-track" d={INNER_TRACK}
                  data-empty={innerArc ? undefined : ""} style={innerArc ? undefined : innerColor} />}
                {innerArc && <path className="bb-duo-usage-inner bb-duo-usage-inner-value" d={innerArc} style={innerColor} />}
              </svg>
              <span className="bb-duo-usage-center">
                <span className="bb-duo-usage-icon"><ProviderMark item={item} entry={entries.get(item.providerId)} /></span>
                {values?.showCountdown !== false && reading.window && reading.countdown && <span className="bb-duo-usage-countdown">{reading.countdown}</span>}
              </span>
              <span className="bb-duo-usage-value">{reading.value}</span>
            </span>
          </button>
        );
      })}
    </section>
    {selected && selection && (
      <UsageDetails colors={colors} key={selected.providerId} id={dialogId} item={selected} entry={entries.get(selected.providerId)}
        name={nameOf(selected)} metrics={metrics} top={selection.button.getBoundingClientRect().top}
        source={source} dismiss={() => setSelection(null)}
      />
    )}
  </>;
}

export function ringVisible(item: RailUsageItem, prefs?: RingPreferences) {
  return !!prefs && !prefs.hidden.includes(item.providerId) && (!item.hiddenBySource || prefs.order.includes(item.providerId));
}

export function DuoUsageRailOverlay({ metrics, display }: { metrics: UsageRailMetrics | null; display: Display }) {
  const source = useUsage(planUsageRailStack(metrics, 1) !== null);
  const { values } = useSettings();
  const items = orderedProviders(source.items.filter(item => ringVisible(item, source.prefs)), source.prefs?.order ?? []);
  const layout = planUsageRailStack(metrics, items.length, railOptions(values ?? {}, display));
  return metrics && layout ? createPortal(<UsageStack metrics={metrics} layout={layout} source={{...source, items}} />, document.body) : null;
}
