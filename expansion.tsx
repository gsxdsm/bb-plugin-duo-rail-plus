// bb-plugin-duo-rail — frontend entry.
//
// On a folded iPhone Duo the cover screen keeps a side rail beside the camera.
// iOS reports it to the bb WebView as a left or right safe-area inset, and the
// bb shell pads its content by that inset, so the chat stops short of the
// rail. This plugin detects the rail and, when expanded, rewrites the shell's
// safe-area insets: the side inset drops to zero so the chat fills the rail,
// and the top inset grows into a strip that holds the status bar and camera.
//
// Pieces:
// - a content script that detects the rail and owns every DOM change;
// - an app overlay that feeds plugin settings to that script;
//
// The bb iOS app reports the window layout on window.bb.native.windowLayout:
// the vertical bar's edge and behavior, and the system occlusions (camera,
// status bar) in window points. With it, the rail comes from the vertical bar
// itself and the camera clearance comes from the occluded block.
// When the app's "Status bar at top" setting turns the vertical bar off, iOS
// moves the status bar to the top and removes the rail, so the plugin stands
// down. Older bb apps fall back to inset detection and cameraAreaHeight.
//
// Apps that advertise the "rail-expansion" capability expand natively: the
// expand/restore controls send `set-rail-expanded`, the app turns the vertical
// bar off (status bar to the top, rail inset removed) or back on, and the CSS
// expansion is not used. The plugin keeps the rail side while the inset is
// gone and restores native on unload.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useButtonHold } from "./app/thread-scrub";
import { useStoredLayout } from "./app/stored-layout";
import { mountTextSize, parseTextSize, setTextSize, setTextSizeDevice } from "./app/text-size";
import { displayFor } from "./shared/layout";
import { useIsCompactViewport } from "./components/ui/hooks/use-compact-viewport";
import { Icon } from "./components/ui/icon";
import {
  definePluginApp,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import {
  computeTopRow,
  isIOSWebKit,
  isUnfoldedWindow,
  reachesStatus,
  planPanelToggle,
  planTopRowHeaders,
  statusBottom,
  NativeRailController,
  resolveRailSide,
  statusRegionStart,
  topBandStatusOcclusions,
  supportsNativeRailExpansion,
  type Rect,
  type Side,
  type UsageRailMetrics,
  type WindowLayout,
  viewportWithoutFocusZoom,
} from "./rail-logic";
import { usageRailCss } from "./usage-rings";

type Mode = "auto" | "manual" | "off";

interface DuoState {
  mode: Mode;
  restoreButton: HTMLDivElement | null;
  showUsageRings: boolean;
  usageRail: UsageRailMetrics | null;
  /** Height of the camera + status bar block at the top of the rail. */
  cameraAreaHeight: number;
  /** The window layout the bb app reports, or null for older apps and browsers. */
  windowLayout: WindowLayout | null;
  /** Bottom of the occluded block at the top of the rail, measured from the app's occlusions. */
  measuredCameraBlock: number | null;
  /** Points kept clear on the rail side; 0 lets the chat fill the rail. */
  sideInset: number;
  /** The last Expand or Restore tap, kept on this device. Reset when the layout setting changes. */
  override: boolean | null;
  /** The side the rail is on, or null when no rail is detected. */
  railSide: Side | null;
  /** The app has the vertical bar off (status bar at the top) at our request. */
  nativeExpanded: boolean;
  /** Native expansion failed; fall back to the CSS expansion. */
  nativeFailed: boolean;
}

const DEFAULT_CAMERA_AREA_HEIGHT = 240;
const TOGGLE_SIZE = 36;
const EXTERNAL_OVERLAY = [
  '[role="dialog"]:not([data-state="closed"], [data-bb-duo-usage-popover])',
  '[role="alertdialog"]:not([data-state="closed"])',
  '[data-vaul-drawer]:not([data-state="closed"])',
  '[data-persistent-drawer-backdrop][data-state="open"]',
].join(", ");
const ATTR_RAIL = "data-bb-duo-rail";
const ATTR_EXPANDED = "data-bb-duo-rail-expanded";
const VAR_SIDE = "--bb-duo-side-inset";
/** Unfolded + status bar at the top: bb's thread header moves up into the status row. */
const ATTR_TOP_ROW = "data-bb-duo-top-row";
const ATTR_TOP_ROW_HEADER = "data-bb-duo-top-row-header";
const VAR_ROW_HEIGHT = "--bb-duo-top-row-height";
const VAR_ROW_RESERVE = "--bb-duo-top-row-reserve";
const VAR_PANEL_TOGGLE_TOP = "--bb-duo-panel-toggle-top";
const VAR_PANEL_TOGGLE_RIGHT = "--bb-duo-panel-toggle-right";
/** Split mode: the title group's width in the status row, and the header's two-line height. */
const VAR_TITLE_WIDTH = "--bb-duo-top-row-title";
const VAR_SPLIT_HEIGHT = "--bb-duo-top-row-split";
/** Offset that vertically centres bb's normal-height rows (sidebar header, toggle) on the status row. */
const VAR_ROW_OFFSET = "--bb-duo-top-row-offset";
/** Marks bb panels on the right that reach the status region; they start below it. */
const ATTR_STATUS_CLEAR = "data-bb-duo-status-clear";
const VAR_STATUS_BOTTOM = "--bb-duo-status-bottom";
/** The rail's scrolling list, shortened so Restore has a free slot above Settings. */
const ATTR_RAIL_ROOM = "data-bb-duo-rail-room";
const ROW_TOGGLE_SIZE = 36;
const SETTINGS_GAP = 24;

// ---------------------------------------------------------------------------
// Store shared by the content script, the settings bridge and the action.

const EXPANSION_KEY = "bb-plugin:duo-rail-plus:expansion";

/** The last Expand or Restore tap, and the layout setting it was made under. */
function readExpansion(): Pick<DuoState, "mode" | "override"> | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(EXPANSION_KEY) ?? "null") as { mode?: unknown; expanded?: unknown } | null;
    return typeof saved?.expanded === "boolean" ? { mode: parseMode(saved.mode), override: saved.expanded } : null;
  } catch {
    return null;
  }
}

function choose(expanded: boolean) {
  setState({ override: expanded });
  try {
    window.localStorage.setItem(EXPANSION_KEY, JSON.stringify({ mode: state.mode, expanded }));
  } catch {
    // Storage disabled: the choice lasts until the app restarts.
  }
}

function forgetExpansion() {
  try {
    window.localStorage.removeItem(EXPANSION_KEY);
  } catch {
    // Nothing was saved either.
  }
}

let state: DuoState = {
  mode: "off",
  restoreButton: null,
  showUsageRings: true,
  usageRail: null,
  cameraAreaHeight: DEFAULT_CAMERA_AREA_HEIGHT,
  windowLayout: null,
  measuredCameraBlock: null,
  sideInset: 0,
  override: null,
  railSide: null,
  nativeExpanded: false,
  nativeFailed: false,
  // Applied before the settings arrive, so the chat starts as it was left.
  ...readExpansion(),
};
const listeners = new Set<() => void>();

function setState(patch: Partial<Omit<DuoState, "usageRail">>) {
  const next = { ...state, ...patch };
  if (
    next.restoreButton === state.restoreButton &&
    next.mode === state.mode &&
    next.showUsageRings === state.showUsageRings &&
    next.cameraAreaHeight === state.cameraAreaHeight &&
    next.windowLayout === state.windowLayout &&
    next.measuredCameraBlock === state.measuredCameraBlock &&
    next.sideInset === state.sideInset &&
    next.override === state.override &&
    next.railSide === state.railSide &&
    next.nativeExpanded === state.nativeExpanded &&
    next.nativeFailed === state.nativeFailed
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const usageListeners = new Set<() => void>();

function subscribeUsageRail(listener: () => void) {
  usageListeners.add(listener);
  return () => usageListeners.delete(listener);
}

function getUsageRail() {
  return state.usageRail;
}

function publishUsageRail(next: UsageRailMetrics | null) {
  const previous = state.usageRail;
  if (next === null ? previous === null : previous !== null &&
    next.railSide === previous.railSide &&
    next.railWidth === previous.railWidth &&
    next.controlsBottom === previous.controlsBottom &&
    next.stackBottom === previous.stackBottom &&
    next.centre === previous.centre &&
    next.viewportWidth === previous.viewportWidth &&
    next.viewportTop === previous.viewportTop &&
    next.viewportHeight === previous.viewportHeight &&
    next.safeAreaBottom === previous.safeAreaBottom) return;
  state = { ...state, usageRail: next };
  for (const listener of usageListeners) listener();
}

function getState() {
  return state;
}

/** The block to keep clear at the top of the rail, in page points. */
function railBlockHeight(s: DuoState): number {
  return s.measuredCameraBlock ?? s.cameraAreaHeight;
}

/** The side to expand into, or null to leave bb's layout alone. */
function expandedSide(s: DuoState): Side | null {
  return wantsExpansion(s) ? s.railSide : null;
}

function wantsExpansion(s: DuoState) {
  return s.override ?? s.mode === "auto";
}

export function expandChat() {
  if (state.railSide) choose(true);
}

function parseMode(value: unknown): Mode {
  return value === "manual" || value === "auto" ? value : "off";
}

function parseCameraAreaHeight(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(400, Math.max(0, Math.round(value)))
    : DEFAULT_CAMERA_AREA_HEIGHT;
}

interface NativeBridge {
  windowLayout?: unknown;
  capabilities?: unknown;
  request?: (kind: string, payload: unknown) => Promise<unknown>;
  subscribe?: (listener: (event: unknown) => void) => () => void;
}

const LAST_SIDE_KEY = "bb-plugin:duo-rail-plus:last-side";

function readLastSide(): Side | null {
  try {
    const raw = window.localStorage.getItem(LAST_SIDE_KEY);
    return raw === "left" || raw === "right" ? raw : null;
  } catch {
    return null;
  }
}

function writeLastSide(side: Side) {
  try {
    window.localStorage.setItem(LAST_SIDE_KEY, side);
  } catch {
    // Storage disabled: the side is still kept for this session.
  }
}

function nativeBridge(): NativeBridge | null {
  const root = (window as unknown as { bb?: { native?: unknown } }).bb;
  const native = root?.native;
  return typeof native === "object" && native !== null
    ? (native as NativeBridge)
    : null;
}

function isRect(value: unknown): value is Rect {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every(
    (key) => typeof r[key] === "number" && Number.isFinite(r[key]),
  );
}

/** The bb app's window layout, or null when the shell does not report one. */
function readWindowLayout(): WindowLayout | null {
  const raw = nativeBridge()?.windowLayout;
  if (typeof raw !== "object" || raw === null) return null;
  const { verticalBar, occlusions, topBar } = raw as {
    verticalBar?: { edge?: unknown; behavior?: unknown };
    occlusions?: unknown;
    topBar?: unknown;
  };
  const edge = verticalBar?.edge;
  const behavior = verticalBar?.behavior;
  if (edge !== "none" && edge !== "leading" && edge !== "trailing") return null;
  if (behavior !== "automatic" && behavior !== "disabled") return null;
  if (!Array.isArray(occlusions)) return null;
  return {
    edge,
    behavior,
    occlusions: occlusions.filter(isRect),
    topBar: isRect(topBar) ? topBar : null,
  };
}

function sameWindowLayout(a: WindowLayout | null, b: WindowLayout | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parseSideInset(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(120, Math.max(0, Math.round(value)))
    : 0;
}

// ---------------------------------------------------------------------------
// CSS. bb pads its shell with Tailwind arbitrary classes such as
// `pr-[env(safe-area-inset-right)]`; these rules match those class names and
// replace the env() value. Rules only apply while <html> carries
// data-bb-duo-rail-expanded, so the stylesheet is inert everywhere else.

const ON = (side: Side) => `html[${ATTR_EXPANDED}="${side}"]`;
const ANY = `html[${ATTR_EXPANDED}]`;
const COMPOSERS = "[data-app-composer]";
/** A focused field that brings up the keyboard. */
const TYPING = ':is(textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="color"], [type="file"])):focus';
const LATEST = 'button[aria-label="Scroll to latest event"]';
const cls = (name: string) => `[class*="${name}"]`;

const CSS = `
@media (pointer: coarse) {
  input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="submit"]),
  textarea,
  [contenteditable]:not([contenteditable="false"]) {
    font-size: max(1rem, 1em) !important;
  }
}
${ANY} {
  --bb-duo-side: var(${VAR_SIDE}, 0px);
}

/* Below the camera block, the chat, transcript and composer fill the rail. */
${ON("right")} ${cls("pr-[env(safe-area-inset-right)]")} { padding-right: var(--bb-duo-side) !important; }
${ON("left")} ${cls("pl-[env(safe-area-inset-left)]")} { padding-left: var(--bb-duo-side) !important; }
html[${ATTR_RAIL}="right"] [data-sidebar="panel"] > [data-sidebar="sidebar"] {
  padding-right: max(0px, calc(env(safe-area-inset-right) - (100vw - var(--sidebar-width-mobile, min(86vw, 360px))))) !important;
}
/* Mid-height edge controls (lightbox next/previous) may use the rail too;
   anything also pinned to the top keeps its safe position. */
${ON("right")} ${cls("right-[max(0.5rem,env(safe-area-inset-right))]")}:not(${cls("top-[max(")}) { right: calc(0.5rem + var(--bb-duo-side)) !important; }
${ON("left")} ${cls("left-[max(0.5rem,env(safe-area-inset-left))]")}:not(${cls("top-[max(")}) { left: calc(0.5rem + var(--bb-duo-side)) !important; }

/* The header row stays beside the camera block, never under it. */
${ON("right")} [data-testid="app-page-header-content-row"] { margin-right: env(safe-area-inset-right) !important; }
${ON("left")} [data-testid="app-page-header-content-row"] { margin-left: env(safe-area-inset-left) !important; }

/* Only Restore lives outside the configurable rail. */
.bb-duo-toggle {
  position: fixed;
  z-index: 47; /* Above the scroll lane (46). */
  box-sizing: border-box;
  width: ${TOGGLE_SIZE}px;
  height: ${TOGGLE_SIZE}px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  border: 0;
  background: transparent;
  color: color-mix(in srgb, var(--foreground) 80%, transparent);
  box-shadow: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  /* Sending can briefly unmount the entire composer. Only reveal the dock
     if its replacement in the arrow row stays gone. Hide immediately. */
  transition: visibility 0s 400ms;
}
.bb-duo-toggle[hidden] { display: none !important; }
/* Retain the dock's geometry for the usage rings, but only expose one control. */
body:has([data-duo-restore-visible]) .bb-duo-toggle { visibility: hidden; pointer-events: none; transition: none; }
/* A tall composer (an attachment with the keyboard open) pushes the arrow row
   off screen. The dock would then land on the composer, so wait until typing
   ends. In the left rail's own slot it covers nothing. */
body:has(${COMPOSERS}:focus-within) .bb-duo-toggle:not([data-duo-docked]) { visibility: hidden; pointer-events: none; transition: none; }
/* Settings and plugin pages keep it in the corner, but not on top of the
   keyboard while typing in one of their fields. */
body:has(${TYPING}) .bb-duo-toggle:not([data-duo-docked]) { visibility: hidden; pointer-events: none; transition: none; }
/* Floating over a page's content it needs its own ground, like the round
   buttons above the composer. */
.bb-duo-toggle:not([data-duo-docked]) { border: 1px solid; border-color: var(--border); background: var(--background); color: var(--foreground); }
/* Stay out of the way of bb's sheets, drawers and dialogs. */
body:has(${EXTERNAL_OVERLAY}) :is(.bb-duo-toggle, .bb-duo-usage-stack, .bb-duo-usage-popover) { display: none !important; }
${ANY} :is(.bb-duo-usage-stack, .bb-duo-usage-popover) { display: none !important; }
${usageRailCss}
.bb-duo-toggle:is(:active, [data-duo-docked]:active) { background: var(--accent); }
.bb-duo-toggle > button {
  display: grid; place-items: center; width: 100%; height: 100%; border: 0; border-radius: inherit;
  background: transparent; padding: 0; color: inherit; cursor: pointer; box-shadow: none;
}
.bb-duo-toggle > button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.bb-duo-toggle :is([data-icon-root], svg) { width: 22px; height: 22px; }
.bb-duo-toggle:not([data-duo-docked]) :is([data-icon-root], svg) { width: 18px; height: 18px; }
.bb-duo-row-restore {
  display: grid; place-items: center; flex: none; z-index: 20;
  width: 32px; height: 32px; margin: -80px 0 0 8px; padding: 0;
  border-radius: 50%; border: 1px solid var(--border); background: var(--background);
  color: var(--foreground); box-shadow: none; cursor: pointer;
}
.bb-duo-row-restore :is([data-icon-root], svg) { width: 16px; height: 16px; }
[data-prompt-jump-button] ~ .bb-duo-row-restore { width: 24px; height: 24px; margin-top: -42px; }
[data-chat-expanded] .bb-duo-row-restore { margin-top: 0 !important; }
/* On the rim, clear of the small icon. */
.bb-duo-row-restore [data-thread-status] { top: -1px !important; right: -1px !important; }
/* With each button's own 8px: 20px between the 24px circles, a 44px step, so a
   finger hits one of them. Also spaces Chat Expand's and Prompt Jump's buttons.
   Lowered off the last message's own icons, still just above the composer. Chat
   Expand's own offset for its expanded view is more specific and wins. */
:has(> .bb-duo-row-restore) { column-gap: 12px; position: relative; top: 7px; }
.bb-duo-row-restore:hover { background: var(--accent); }

/* Unfolded with the status bar at the top: bb's thread header (title, its
   menu and controls) moves up into the status row and stops short of the
   time; the rest of the page starts below that row. The sidebar column keeps
   its own top inset. */
html[${ATTR_TOP_ROW}] [data-app-content-shell] { padding-top: 0 !important; }
/* The sidebar column uses the top too, its header centred on the status row
   like the thread header (as in Orca). */
html[${ATTR_TOP_ROW}] :is([data-sidebar="sidebar"], [data-sidebar="sidebar"] *)[class*="pt-[env(safe-area-inset-top)]"] {
  padding-top: var(${VAR_ROW_OFFSET}, 0px) !important;
}
html[${ATTR_TOP_ROW}] :is([data-sidebar="sidebar"], [data-sidebar="sidebar"] *)[class*="-mt-[env(safe-area-inset-top)]"] {
  margin-top: calc(-1 * var(${VAR_ROW_OFFSET}, 0px)) !important;
}
html[${ATTR_TOP_ROW}] [data-testid="app-sidebar-trigger-overlay"] { top: var(${VAR_ROW_OFFSET}, 0px) !important; }
/* A panel on the right that reaches the status bar (e.g. Taskboard) starts
   below it; the chat and sidebar keep the top. */
html[${ATTR_TOP_ROW}] [${ATTR_STATUS_CLEAR}] { padding-top: var(${VAR_STATUS_BOTTOM}, 0px) !important; }
[${ATTR_RAIL_ROOM}] { margin-bottom: ${ROW_TOGGLE_SIZE + SETTINGS_GAP}px !important; }
[${ATTR_RAIL_ROOM}="usage"] { margin-bottom: calc(${ROW_TOGGLE_SIZE + SETTINGS_GAP}px + min(30dvh, 232px)) !important; }
header[${ATTR_TOP_ROW_HEADER}="full"] {
  height: var(${VAR_ROW_HEIGHT}, var(--bb-app-chrome-row-height, 3rem)) !important;
  display: flex !important;
  align-items: center !important;
  padding-right: var(${VAR_ROW_RESERVE}, 0px) !important;
}
header[${ATTR_TOP_ROW_HEADER}="full"] [data-testid="app-page-header-content-row"] { flex: 1 1 auto; min-width: 0; }
header[${ATTR_TOP_ROW_HEADER}="clear"] {
  height: var(${VAR_ROW_HEIGHT}, var(--bb-app-chrome-row-height, 3rem)) !important;
  display: flex !important;
  align-items: center !important;
}
header[${ATTR_TOP_ROW_HEADER}="clear"] [data-testid="app-page-header-content-row"] { flex: 1 1 auto; min-width: 0; }
/* Split: only the title and its "…" menu go up into the status row; bb's
   other controls wrap to a second line below the band, right-aligned. */
header[${ATTR_TOP_ROW_HEADER}="split"] {
  height: var(${VAR_SPLIT_HEIGHT}) !important;
}
header[${ATTR_TOP_ROW_HEADER}="split"] [data-testid="app-page-header-content-row"] {
  height: auto !important;
  flex-wrap: wrap !important;
  align-content: flex-start !important;
  row-gap: 0 !important;
}
header[${ATTR_TOP_ROW_HEADER}="split"] [data-testid="app-page-header-content-row"] > :first-child {
  flex: 0 0 var(${VAR_TITLE_WIDTH}) !important;
  max-width: var(${VAR_TITLE_WIDTH}) !important;
  height: var(${VAR_ROW_HEIGHT}) !important;
}
header[${ATTR_TOP_ROW_HEADER}="split"] [data-testid="app-page-header-content-row"] > :last-child {
  height: var(--bb-app-chrome-row-height, 3rem) !important;
  margin-left: auto !important;
}
html[${ATTR_TOP_ROW}] [data-testid="split-workspace-panel-toggle"] {
  top: var(${VAR_PANEL_TOGGLE_TOP}, 0.625rem) !important;
  right: var(${VAR_PANEL_TOGGLE_RIGHT}, 1rem) !important;
}
`;

// ---------------------------------------------------------------------------
// Rail detection: a hidden probe padded by every safe-area inset.

function detectRail(probe: HTMLElement, layout: WindowLayout | null): Side | null {
  const style = getComputedStyle(probe);
  const left = parseFloat(style.paddingLeft) || 0;
  const right = parseFloat(style.paddingRight) || 0;
  if (Math.max(left, right) < 1) return null;
  if (layout !== null) {
    // The app reports the vertical bar itself. Turned off, iOS has moved the
    // status bar to the top and there is no rail to expand into.
    if (layout.behavior === "disabled" || layout.edge === "none") return null;
    return right >= left ? "right" : "left";
  }
  // A notched phone only gets side insets in landscape, so landscape is
  // ignored there. The folded Duo's rail is a side inset in portrait. The
  // unfolded Duo also keeps a rail when held sideways; it is recognised by a
  // shorter screen or window side of at least 500pt, wider than any
  // single-screen iPhone.
  const portrait = window.innerHeight > window.innerWidth;
  const unfoldedDuo =
    Math.max(
      Math.min(window.screen.width, window.screen.height),
      Math.min(window.innerWidth, window.innerHeight),
    ) >= 500;
  if (!portrait && !unfoldedDuo) return null;
  return right >= left ? "right" : "left";
}

/**
 * The bottom of the occlusions in the upper half of the rail: the camera, Live
 * Activities and the status bar column. Null without a reported layout.
 */
function measureCameraBlock(
  probe: HTMLElement,
  side: Side | null,
  layout: WindowLayout | null,
): number | null {
  if (side === null || layout === null) return null;
  const style = getComputedStyle(probe);
  const rail = parseFloat(side === "right" ? style.paddingRight : style.paddingLeft) || 0;
  const start = side === "right" ? window.innerWidth - rail : 0;
  const end = start + rail;
  const bottoms = layout.occlusions
    .filter(
      (r) =>
        r.x < end && r.x + r.width > start && r.y < window.innerHeight / 2,
    )
    .map((r) => r.y + r.height);
  return bottoms.length === 0 ? null : Math.ceil(Math.max(...bottoms));
}

/**
 * Live content-script mounts in this page, shared across plugin bundle
 * generations (a reload loads a new bundle, so module state is not shared).
 */
const liveMounts: { count: number } = ((window as unknown as Record<string, unknown>)
  .__bbDuoRailLiveMounts ??= { count: 0 }) as { count: number };
/** How long a disposed copy waits before restoring the vertical bar. */
const RESTORE_GRACE_MS = 1500;
/** How long the side inset may take to return once the keyboard has closed. */
const KEYBOARD_SETTLE_MS = 400;

/** bb's header row height in px, read from `--bb-app-chrome-row-height` (3rem today). */
function chromeRowHeightPx(root: HTMLElement): number {
  const style = getComputedStyle(root);
  const raw = style.getPropertyValue("--bb-app-chrome-row-height").trim();
  const value = parseFloat(raw);
  if (!Number.isFinite(value)) return 48;
  return raw.endsWith("rem") ? value * (parseFloat(style.fontSize) || 16) : value;
}

function mountLayout({ signal }: { signal: AbortSignal }) {
  const root = document.documentElement;
  // Unmounting clears the choice from memory; turning the plugin back on restores it.
  const saved = readExpansion();
  if (saved?.mode === state.mode) setState({ override: saved.override });

  const native = nativeBridge();
  const nativeSupported = supportsNativeRailExpansion(native);
  const initialLayout = readWindowLayout();
  const controller = supportsNativeRailExpansion(native)
    ? new NativeRailController(
        native,
        initialLayout === null ? null : initialLayout.behavior === "disabled",
        (error) => {
          console.warn("[duo-rail] set-rail-expanded failed; using CSS expansion", error);
          setState({ nativeFailed: true });
        },
      )
    : null;
  let lastSide = readLastSide();
  let leftRailWidth = 0;
  liveMounts.count += 1;
  // A page reload or navigation also tears this script down. Only restore the
  // vertical bar for a real unload (plugin disabled or removed), not then.
  let pageGoingAway = false;
  const markPageGoingAway = () => {
    pageGoingAway = true;
  };
  window.addEventListener("beforeunload", markPageGoingAway, { signal });
  window.addEventListener("pagehide", markPageGoingAway, { signal });

  const style = document.createElement("style");
  style.setAttribute("data-bb-plugin", "duo-rail-plus");
  style.textContent = CSS;
  document.head.appendChild(style);

  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.setAttribute("data-bb-plugin", "duo-rail-plus");
  probe.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);";
  document.body.appendChild(probe);

  const toggle = document.createElement("div");
  toggle.className = "bb-duo-toggle";
  toggle.setAttribute("data-bb-plugin", "duo-rail-plus");
  toggle.setAttribute("data-testid", "duo-rail-toggle");
  toggle.hidden = true;
  document.body.appendChild(toggle);
  setState({ restoreButton: toggle });

  const clearHeaderTopRow = (el: HTMLElement) => {
    el.removeAttribute(ATTR_TOP_ROW_HEADER);
    el.style.removeProperty(VAR_ROW_RESERVE);
    el.style.removeProperty(VAR_TITLE_WIDTH);
    el.style.removeProperty(VAR_SPLIT_HEIGHT);
  };
  const clearPanelToggleShift = () => {
    const el = document.querySelector<HTMLElement>('[data-testid="split-workspace-panel-toggle"]');
    el?.style.removeProperty(VAR_PANEL_TOGGLE_TOP);
    el?.style.removeProperty(VAR_PANEL_TOGGLE_RIGHT);
  };
  const clearTopRow = () => {
    root.removeAttribute(ATTR_TOP_ROW);
    for (const name of [VAR_ROW_HEIGHT, VAR_ROW_RESERVE, VAR_TITLE_WIDTH, VAR_SPLIT_HEIGHT, VAR_ROW_OFFSET]) {
      root.style.removeProperty(name);
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${ATTR_TOP_ROW_HEADER}]`))) {
      clearHeaderTopRow(el);
    }
    clearPanelToggleShift();
  };

  /**
   * Restore's spot in the left side rail when unfolded and expanded natively:
   * centred on the rail, just above its bottom control (bb's settings).
   */
  const leftRailSpot = (s: DuoState) => {
    if (!s.nativeExpanded || !isUnfoldedWindow(window, s.windowLayout)) return null;
    // Anchor on bb's Settings button when it is actually visible (on screen
    // and topmost at its centre, so a closed drawer's copy doesn't count).
    const settings = Array.from(
      document.querySelectorAll<HTMLElement>('[data-sidebar="sidebar"] button[aria-label^="Settings"]'),
    ).find((el) => {
      const b = el.getBoundingClientRect();
      if (b.width <= 0 || b.left < 0 || b.top < 0 || b.right > window.innerWidth || b.bottom > window.innerHeight) {
        return false;
      }
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return !!hit && (hit === el || el.contains(hit));
    });
    if (!settings) {
      clearRailRoom();
      return null;
    }
    // Make room: shorten the rail's scrolling list (the scrollable ancestor of
    // the rail's icons) so nothing sits in the slot above Settings. Every icon
    // stays reachable by scrolling.
    const sidebar = settings.closest<HTMLElement>('[data-sidebar="sidebar"]');
    const sx = settings.getBoundingClientRect();
    const centreX = sx.left + sx.width / 2;
    const icon = sidebar?.querySelector<HTMLElement>('[data-testid="app-nav-rail"] button') ??
      Array.from(sidebar?.querySelectorAll<HTMLElement>("button, a") ?? []).find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.bottom <= sx.top && Math.abs(r.left + r.width / 2 - centreX) <= 10;
    });
    let scroller: HTMLElement | null = icon?.parentElement ?? null;
    while (scroller && scroller !== sidebar) {
      const oy = getComputedStyle(scroller).overflowY;
      if ((oy === "auto" || oy === "scroll") && scroller.scrollHeight > 0) break;
      scroller = scroller.parentElement;
    }
    if (scroller && scroller !== sidebar && !scroller.contains(settings)) {
      if (railRoom !== scroller) {
        clearRailRoom();
        railRoom = scroller;
      }
      const room = s.showUsageRings && wantsExpansion(s) ? "usage" : "";
      if (scroller.getAttribute(ATTR_RAIL_ROOM) !== room) scroller.setAttribute(ATTR_RAIL_ROOM, room);
    } else clearRailRoom();
    const sb = settings.getBoundingClientRect();
    return {
      left: Math.round(sb.left + sb.width / 2 - ROW_TOGGLE_SIZE / 2),
      top: Math.round(sb.top - SETTINGS_GAP - ROW_TOGGLE_SIZE),
    };
  };

  let railRoom: HTMLElement | null = null;
  const clearRailRoom = () => {
    railRoom?.removeAttribute(ATTR_RAIL_ROOM);
    railRoom = null;
  };


  /**
   * The unfolded top row's geometry, or null when it does not apply: not
   * unfolded (screen size, so the keyboard can't flip it), not expanded
   * natively, plugin off, or bb's header too wide to fit beside the time.
   */
  const topRowGeometry = (s: DuoState) => {
    if (!s.nativeExpanded || !wantsExpansion(s) || s.railSide === null) return null;
    if (!isUnfoldedWindow(window, s.windowLayout)) return null;
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="app-page-header-content-row"]'),
    );
    if (rows.length === 0) return null;
    const insetTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    const band = Math.max(insetTop, chromeRowHeightPx(root));
    const statusStart = statusRegionStart({
      layout: s.windowLayout,
      bandHeight: band,
      viewportWidth: window.innerWidth,
    });
    const railSpot = leftRailSpot(s);
    const geometry = computeTopRow({
      insetTop,
      chromeRowHeight: chromeRowHeightPx(root),
      viewportWidth: window.innerWidth,
      statusStart,
      size: ROW_TOGGLE_SIZE,
      railToggle: railSpot,
    });
    const parsed: Array<{ row: HTMLElement; header: HTMLElement; box: DOMRect }> = [];
    let topMost = Infinity;
    for (const row of rows) {
      const header = row.closest("header");
      if (!header) continue;
      const box = header.getBoundingClientRect();
      if (box.width <= 0) continue;
      topMost = Math.min(topMost, box.top);
      parsed.push({ row, header, box });
    }
    const candidates = parsed.filter((item) => item.box.top <= topMost + 1);
    if (candidates.length === 0) return null;
    const headerPad = 16; // bb's px-4
    const elements: HTMLElement[] = [];
    const measures = candidates.map((item) => {
      const titleGroup = item.row.firstElementChild as HTMLElement | null;
      const controls = item.row.lastElementChild as HTMLElement | null;
      const menu =
        titleGroup?.querySelector<HTMLElement>('button[aria-label="Thread actions"]') ??
        (titleGroup ? Array.from(titleGroup.querySelectorAll<HTMLElement>("button")).at(-1) ?? null : null);
      elements.push(item.header);
      return {
        left: item.box.left,
        right: item.box.right,
        top: item.box.top < band ? item.box.top : 0,
        rowLeft: item.row.getBoundingClientRect().left,
        controlsWidth:
          controls && controls !== titleGroup ? controls.getBoundingClientRect().width : 0,
        menuWidth: menu?.getBoundingClientRect().width ?? 32,
      };
    });
    const planned = planTopRowHeaders({
      headers: measures,
      statusStart,
      band,
      restoreInRow: false,
      restoreSize: ROW_TOGGLE_SIZE,
      headerPad,
      viewportWidth: window.innerWidth,
    });
    if (!planned.active) return null;
    const headers = planned.headers.flatMap((item, index) => {
      const element = elements[index];
      if (!element) return [];
      return [{
        element,
        mode: item.mode,
        reserveRight: item.reserveRight,
        titleWidth: item.titleWidth,
      }];
    });
    if (headers.length === 0) return null;
    return {
      rowHeight: geometry.rowHeight,
      splitHeight: geometry.rowHeight + chromeRowHeightPx(root),
      rowOffset: Math.max(0, Math.round((geometry.rowHeight - chromeRowHeightPx(root)) / 2)),
      toggle: geometry.toggle,
      headers,
    };
  };


  const placePanelToggle = (s: DuoState, active: boolean) => {
    const el = document.querySelector<HTMLElement>('[data-testid="split-workspace-panel-toggle"]');
    if (!el) return;
    clearPanelToggleShift();
    if (!active) return;
    const box = el.getBoundingClientRect();
    const insetTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    const band = Math.max(insetTop, chromeRowHeightPx(root));
    const regionInput = {
      layout: s.windowLayout,
      bandHeight: band,
      viewportWidth: window.innerWidth,
    };
    const statusStart = statusRegionStart(regionInput) ?? window.innerWidth;
    const bandBottom = Math.max(
      band,
      statusBottom({
        occlusions: s.windowLayout?.occlusions ?? [],
        viewportWidth: window.innerWidth,
        bandHeight: band,
      }),
    );
    const marked = Array.from(
      document.querySelectorAll<HTMLElement>(`header[${ATTR_TOP_ROW_HEADER}]`),
    );
    let topRight: HTMLElement | null = null;
    let topRightEdge = -Infinity;
    for (const header of marked) {
      const edge = header.getBoundingClientRect().right;
      if (edge > topRightEdge) {
        topRight = header;
        topRightEdge = edge;
      }
    }
    const trailing = topRight
      ?.querySelector('[data-testid="app-page-header-content-row"]')
      ?.lastElementChild;
    const spacerEl = trailing
      ? Array.from(trailing.querySelectorAll<HTMLElement>("span[aria-hidden]")).at(-1) ?? null
      : null;
    const spacerBox = spacerEl?.getBoundingClientRect();
    const parent = el.offsetParent instanceof HTMLElement ? el.offsetParent : document.documentElement;
    const parentBox = parent.getBoundingClientRect();
    const planned = planPanelToggle({
      active: true,
      visible: box.width > 0 && box.height > 0,
      toggle: { top: box.top, right: box.right, width: box.width, height: box.height },
      statusStart,
      bandBottom,
      occlusions: topBandStatusOcclusions(regionInput),
      spacer:
        spacerBox && spacerBox.width > 0 && spacerBox.height > 0
          ? { top: spacerBox.top, right: spacerBox.right, width: spacerBox.width, height: spacerBox.height }
          : null,
      offsetParent: { top: parentBox.top, right: parentBox.right },
    });
    if (!planned) return;
    el.style.setProperty(VAR_PANEL_TOGGLE_TOP, `${planned.top}px`);
    el.style.setProperty(VAR_PANEL_TOGGLE_RIGHT, `${planned.right}px`);
  };

  /** Marks right-hand panels that reach the status region; clears the rest. */
  const clearPanelsFromStatus = (s: DuoState, active: boolean) => {
    const marked = Array.from(document.querySelectorAll<HTMLElement>(`[${ATTR_STATUS_CLEAR}]`));
    if (!active) {
      for (const el of marked) el.removeAttribute(ATTR_STATUS_CLEAR);
      root.style.removeProperty(VAR_STATUS_BOTTOM);
      return;
    }
    const insetTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    const band = Math.max(insetTop, chromeRowHeightPx(root));
    const start =
      statusRegionStart({ layout: s.windowLayout, bandHeight: band, viewportWidth: window.innerWidth }) ??
      window.innerWidth;
    const bandBottom = Math.max(
      band,
      statusBottom({
        occlusions: s.windowLayout?.occlusions ?? [],
        viewportWidth: window.innerWidth,
        bandHeight: band,
      }),
    );
    root.style.setProperty(VAR_STATUS_BOTTOM, `${bandBottom}px`);
    const panels = Array.from(
      document.querySelectorAll<HTMLElement>("[data-app-content-shell] aside[data-surface-tone]"),
    );
    for (const el of marked) if (!panels.includes(el)) el.removeAttribute(ATTR_STATUS_CLEAR);
    for (const el of panels) {
      const b = el.getBoundingClientRect();
      const onScreen = b.width > 0 && b.left < window.innerWidth - 1;
      if (onScreen && reachesStatus({ left: b.left, right: b.right }, start)) {
        el.setAttribute(ATTR_STATUS_CLEAR, "");
      } else el.removeAttribute(ATTR_STATUS_CLEAR);
    }
  };

  const placeToggle = (s: DuoState) => {
    if (toggle.hidden || !s.railSide) {
      clearRailRoom();
      return;
    }
    // A docked native sidebar already has a dedicated bottom slot above Settings.
    const dock = leftRailSpot(s);
    toggle.toggleAttribute("data-duo-docked", dock !== null);
    if (dock) {
      toggle.style.left = `${dock.left}px`;
      toggle.style.top = `${dock.top}px`;
      return;
    }
    clearRailRoom();
    const insets = getComputedStyle(probe);
    const visual = window.visualViewport;
    const visibleBottom = Math.min(window.innerHeight,
      visual ? visual.offsetTop + visual.height : window.innerHeight);
    const safeBottom = window.innerHeight - (parseFloat(insets.paddingBottom) || 0);
    const gap = 8;
    const top = Math.max(0, Math.min(visibleBottom, safeBottom) - TOGGLE_SIZE - gap);
    const left = s.railSide === "left";
    const railWidth = parseFloat(left ? insets.paddingLeft : insets.paddingRight) || (left ? leftRailWidth : 0);
    // On very short windows move only the fallback control clear of the camera.
    const avoidCamera = !s.nativeExpanded && top < railBlockHeight(s);
    const x = left ? (avoidCamera ? railWidth + gap : railWidth - TOGGLE_SIZE - gap)
      : window.innerWidth - TOGGLE_SIZE - gap - (avoidCamera ? railWidth : 0);
    toggle.style.left = `${Math.max(0, Math.min(window.innerWidth - TOGGLE_SIZE, x))}px`;
    toggle.style.top = `${top}px`;
  };

  const measureUsageRail = () => {
    const s = getState();
    if (!wantsExpansion(s) || s.railSide === null ||
        document.body.querySelector(EXTERNAL_OVERLAY)) {
      publishUsageRail(null);
      return;
    }
    const insets = getComputedStyle(probe);
    const viewport = window.visualViewport;
    const screen = {
      viewportWidth: window.innerWidth,
      viewportTop: viewport?.offsetTop ?? 0,
      viewportHeight: viewport?.height ?? window.innerHeight,
      safeAreaBottom: parseFloat(insets.paddingBottom) || 0,
    };
    if (s.nativeExpanded && isUnfoldedWindow(window, s.windowLayout) &&
        railRoom?.getAttribute(ATTR_RAIL_ROOM) === "usage") {
      const icons = railRoom.getBoundingClientRect();
      const restore = toggle.getBoundingClientRect();
      const centre = icons.left + icons.width / 2;
      if (icons.width < 44 || icons.left < 0 || icons.right > window.innerWidth ||
          Math.abs(centre - restore.left - restore.width / 2) > 10) {
        publishUsageRail(null);
        return;
      }
      publishUsageRail({
        ...screen, railSide: "left", railWidth: icons.right, centre,
        controlsBottom: icons.bottom, stackBottom: restore.top - 8,
      });
      return;
    }
    publishUsageRail(null);
  };

  const apply = () => {
    const s = getState();
    const side = expandedSide(s);
    if (s.railSide && (s.mode !== "off" || side !== null)) root.setAttribute(ATTR_RAIL, s.railSide);
    else root.removeAttribute(ATTR_RAIL);
    const useNative = controller !== null && !s.nativeFailed;
    if (controller !== null && s.railSide !== null) {
      // Off restores native; otherwise native follows expand / restore.
      void controller.set(side !== null);
    }
    // Natively the app removes the rail inset itself; CSS expansion is the
    // fallback for older apps and browsers.
    if (side && !useNative) root.setAttribute(ATTR_EXPANDED, side);
    else root.removeAttribute(ATTR_EXPANDED);
    root.style.setProperty(VAR_SIDE, `${s.sideInset}px`);
    const topRow = topRowGeometry(s);
    if (topRow) {
      root.setAttribute(ATTR_TOP_ROW, "");
      root.style.setProperty(VAR_ROW_HEIGHT, `${topRow.rowHeight}px`);
      root.style.setProperty(VAR_SPLIT_HEIGHT, `${topRow.splitHeight}px`);
      root.style.setProperty(VAR_ROW_OFFSET, `${topRow.rowOffset}px`);
      const live = new Set(topRow.headers.map((header) => header.element));
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${ATTR_TOP_ROW_HEADER}]`))) {
        if (!live.has(el)) clearHeaderTopRow(el);
      }
      for (const header of topRow.headers) {
        header.element.setAttribute(ATTR_TOP_ROW_HEADER, header.mode);
        header.element.style.setProperty(VAR_ROW_RESERVE, `${header.reserveRight}px`);
        header.element.style.setProperty(VAR_TITLE_WIDTH, `${header.titleWidth}px`);
        header.element.style.setProperty(VAR_SPLIT_HEIGHT, `${topRow.splitHeight}px`);
      }
      placePanelToggle(s, true);
    } else {
      clearTopRow();
    }
    clearPanelsFromStatus(s, topRow !== null);

    toggle.hidden = side === null;
    placeToggle(s);
    measureUsageRail();
  };

  let lastRailWidth = window.innerWidth;
  let tallest = window.innerHeight;
  let holdUntil = 0;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  const sync = () => {
    const reported = readWindowLayout();
    const current = getState();
    const windowLayout = sameWindowLayout(reported, current.windowLayout)
      ? current.windowLayout
      : reported;
    const detected = detectRail(probe, windowLayout);
    // Native expansion removes the side inset, so remember its last measured edge.
    if (detected === "left") leftRailWidth = parseFloat(getComputedStyle(probe).paddingLeft);
    if (detected !== null && detected !== lastSide) {
      lastSide = detected;
      writeLastSide(detected);
    }
    // Only a Duo ever shows a rail.
    setTextSizeDevice(lastSide !== null);
    const nativeExpanded =
      nativeSupported && windowLayout?.behavior === "disabled";
    if (windowLayout !== null) controller?.observe(windowLayout.behavior === "disabled");
    const resolved = resolveRailSide({
      detected,
      layout: windowLayout,
      nativeSupported,
      lastKnown: lastSide,
      unfolded: isUnfoldedWindow(window, windowLayout),
      expansionWanted: wantsExpansion(current),
    });
    // Keyboard resizing can make a portrait window landscape-shaped or
    // temporarily remove its safe-area inset. Both Expand and Restore need
    // the last measured side while typing, unless a rotation or fold changes width.
    const active = document.activeElement as HTMLElement | null;
    const editing = active?.isContentEditable || active?.matches("textarea, input, [contenteditable=true]");
    // Focus leaves before the keyboard does, so also hold the side until the
    // window is back to its full height and the inset has had time to return.
    // Dropping it in between would resize the chat twice.
    const sameWidth = Math.abs(window.innerWidth - lastRailWidth) <= 1;
    tallest = sameWidth ? Math.max(tallest, window.innerHeight) : window.innerHeight;
    clearTimeout(holdTimer);
    const typing = editing || window.innerHeight < tallest - 1;
    if (sameWidth && typing) holdUntil = Date.now() + KEYBOARD_SETTLE_MS;
    const keepSide = sameWidth && Date.now() < holdUntil;
    const railSide = resolved ?? (keepSide ? current.railSide : null);
    if (resolved) lastRailWidth = window.innerWidth;
    else if (keepSide && !typing) holdTimer = setTimeout(measure, KEYBOARD_SETTLE_MS);
    setState({
      windowLayout,
      railSide,
      nativeExpanded,
      measuredCameraBlock: measureCameraBlock(probe, detected, windowLayout),
    });
  };

  let frame = 0;
  const measure = () => {
    cancelAnimationFrame(frame);
    // Insets settle a frame after a resize or rotation.
    frame = requestAnimationFrame(() => {
      sync();
      // Width changes (sidebar, rotation) don't change plugin state, but they
      // decide whether the header fits the top row: re-apply directly.
      apply();
      if (observeShell()) retryUntilMounted();
    });
  };

  const unsubscribe = subscribe(apply);
  window.addEventListener("resize", measure, { signal });
  window.addEventListener("orientationchange", measure, { signal });
  document.addEventListener("focusout", measure, { signal });
  window.visualViewport?.addEventListener("resize", measure, { signal });
  window.visualViewport?.addEventListener("scroll", measure, { signal });

  // The probe is padded by the safe-area insets, so its border box changes
  // whenever they do: when the app turns the vertical bar on or off, also while
  // another screen covers the page and no resize event follows.
  const insetObserver = new ResizeObserver(() => measure());
  insetObserver.observe(probe, { box: "border-box" });
  // The top row's fit depends on the content area's width, which the sidebar
  // changes without a window resize.
  // The header row and bb's sidebar toggle mount (and change size) after this
  // script, as threads load and the sidebar opens or closes.
  const shellObserver = new ResizeObserver(() => measure());
  // A sheet hides Restore as well as the rings. On dismissal re-find Settings
  // and its scroller even if the viewport never resizes.
  shellObserver.observe(toggle);
  const observed = new Set<Element>();
  const OBSERVE = [
    '[data-testid="app-nav-rail"] > :first-child',
    "[data-app-content-shell]",
    'header:has([data-testid="app-page-header-content-row"])',
    '[data-testid="app-page-header-content-row"]',
    // The title group and bb's controls render after the row: their widths
    // decide between the full and split top row.
    '[data-testid="app-page-header-content-row"] > :first-child',
    '[data-testid="app-page-header-content-row"] > :last-child',
    "[data-split-pane-id]",
    '[data-testid="split-workspace-panel-toggle"]',
    '[data-testid="app-sidebar-trigger-overlay"] [data-sidebar="trigger"]',
  ];
  const REQUIRED = [
    '[data-testid="app-page-header-content-row"]',
    '[data-testid="app-page-header-content-row"] > :first-child',
    '[data-testid="app-sidebar-trigger-overlay"] [data-sidebar="trigger"]',
  ];
  let splitWatch: Element | null = null;
  const splitObserver = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)]) {
        if (!(node instanceof Element)) continue;
        if (
          node.matches("[data-split-pane-id], header") ||
          node.querySelector("[data-split-pane-id], [data-testid='app-page-header-content-row']")
        ) {
          measure();
          return;
        }
      }
    }
  });
  const observeShell = () => {
    const next = new Set<Element>();
    for (const selector of OBSERVE) {
      for (const el of Array.from(document.querySelectorAll(selector))) next.add(el);
    }
    for (const el of observed) if (!next.has(el)) shellObserver.unobserve(el);
    for (const el of next) if (!observed.has(el)) shellObserver.observe(el);
    observed.clear();
    for (const el of next) observed.add(el);
    const shell = document.querySelector("[data-app-content-shell]");
    if (shell !== splitWatch) {
      splitObserver.disconnect();
      splitWatch = shell;
      if (shell) splitObserver.observe(shell, { childList: true, subtree: true });
    }
    return REQUIRED.some((selector) => document.querySelector(selector) === null);
  };
  // Until they exist, look again shortly (bounded), so the first load gets the
  // right layout without waiting for a resize.
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const retryUntilMounted = () => {
    clearTimeout(retryTimer);
    if (!observeShell()) {
      retries = 0;
      return;
    }
    if (retries++ < 25) retryTimer = setTimeout(() => {
      measure();
      retryUntilMounted();
    }, 400);
  };
  retryUntilMounted();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribeNative = nativeBridge()?.subscribe?.((event) => {
    if (
      typeof event === "object" &&
      event !== null &&
      (event as { type?: unknown }).type === "window-layout"
    ) {
      measure();
      // Safe-area insets can settle after the layout event arrives.
      clearTimeout(settleTimer);
      settleTimer = setTimeout(measure, 300);
    }
  });

  sync();
  apply();

  return () => {
    // Leave the app as we found it when the plugin goes away: restore the
    // vertical bar if we turned it off. A reload or navigation also tears this
    // script down, sometimes before pagehide fires, so the restore waits a
    // tick: an unloading page never runs the timer, a disabled plugin does.
    // A plugin reload or update unmounts this copy and mounts a new one at
    // once, so the restore also waits until it is clear no copy is live.
    liveMounts.count -= 1;
    if (controller !== null) {
      setTimeout(() => {
        if (!pageGoingAway && liveMounts.count === 0) void controller.dispose();
      }, RESTORE_GRACE_MS);
    }
    cancelAnimationFrame(frame);
    clearTimeout(settleTimer);
    clearTimeout(holdTimer);
    insetObserver.disconnect();
    shellObserver.disconnect();
    splitObserver.disconnect();
    clearTimeout(retryTimer);
    unsubscribeNative?.();
    unsubscribe();
    setState({ restoreButton: null, measuredCameraBlock: null, override: null });
    publishUsageRail(null);
    style.remove();
    probe.remove();
    toggle.remove();
    root.removeAttribute(ATTR_RAIL);
    root.removeAttribute(ATTR_EXPANDED);
    root.style.removeProperty(VAR_SIDE);
    clearTopRow();
    clearPanelsFromStatus(getState(), false);
    clearRailRoom();
  };
}

// ---------------------------------------------------------------------------
// React pieces.

function useExpansionButton(side: "composer" | "left" | "right", expanded: boolean) {
  const display = displayFor(useIsCompactViewport());
  const buttons = useStoredLayout().layout?.[display].buttons;
  const expand = buttons?.find(button => button.action.kind === "expand") ??
    buttons?.find(button => button.action.kind === "menu" && button.action.items.some(item => item.action.kind === "expand"));
  const { values } = useSettings();
  // The rail button's own dot setting does not apply to its copies in the chat.
  const { handlers, dot, picker, status } = useButtonHold(expand, side, undefined, values?.showChatExpandStatus !== false);
  const label = expanded ? "Restore side rail" : "Expand chat";
  return {
    props: {
      "aria-label": label, "aria-description": status ?? undefined,
      title: label, ...handlers,
      style: {...handlers.style, position:"relative" as const},
      onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
        handlers.onPointerDown?.(event);
        event.preventDefault();
      },
      onClick: expanded ? () => choose(false) : expandChat,
    },
    content: <><Icon name={expanded ? "Minimize2" : "Maximize2"} />{dot}{picker}</>,
  };
}

export function DockRestore() {
  const current = useSyncExternalStore(subscribe, getState);
  const { props, content } = useExpansionButton(current.railSide ?? "right", true);
  return <button type="button" {...props}>{content}</button>;
}

function ComposerRestore() {
  const current = useSyncExternalStore(subscribe, getState);
  const expanded = expandedSide(current) !== null;
  const { values } = useSettings();
  const enabled = expanded || (current.railSide !== null && values?.showExpandByArrows === true);
  const { props, content } = useExpansionButton("composer", expanded);
  const button = useRef<HTMLButtonElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const shell = marker.current?.closest(COMPOSERS);
    const parent = shell?.parentElement;
    if (!shell || !parent) return;
    // bb renders the zero-height scroll row immediately before the composer.
    const findRow = () => {
      const sibling = shell.previousElementSibling;
      setRow(sibling instanceof HTMLElement && sibling.querySelector(`:scope > ${LATEST}`) ? sibling : null);
    };
    findRow();
    const observer = new MutationObserver(findRow);
    observer.observe(parent, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [enabled]);
  useLayoutEffect(() => {
    const element = button.current;
    if (!expanded || !element) return;
    element.toggleAttribute("data-duo-restore-visible", true);
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      element.toggleAttribute("data-duo-restore-visible", entry.isIntersecting);
    });
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      element.removeAttribute("data-duo-restore-visible");
    };
  }, [expanded, row]);
  if (!enabled) return null;
  const control = (
    <button ref={button} type="button" {...props}
      className={row ? "bb-duo-row-restore" : "flex size-11 items-center justify-center rounded-full text-foreground/80 active:bg-state-active [&_[data-icon-root]]:size-[22px] [&_svg]:size-[22px]"}
    >
      {content}
    </button>
  );
  return <>
    <span hidden ref={marker} />
    {row ? createPortal(control, row) : expanded && <div className="flex justify-end">{control}</div>}
  </>;
}

/** Feeds plugin settings into the store; renders nothing. */
function SettingsBridge() {
  const { values, isLoading } = useSettings();
  useEffect(() => {
    // Settings that could not be loaded (offline) are not a change: keep what this device remembers.
    if (isLoading || !values) return;
    const mode = parseMode(values?.mode);
    if (mode !== state.mode) forgetExpansion();
    setState({
      mode,
      override: mode === state.mode ? state.override : null,
      showUsageRings: values?.showUsageRings !== false,
      cameraAreaHeight: parseCameraAreaHeight(values?.cameraAreaHeight),
      sideInset: parseSideInset(values?.sideInset),
    });
  }, [
    isLoading,
    !values,
    values?.mode,
    values?.showUsageRings,
    values?.cameraAreaHeight,
    values?.sideInset,
  ]);
  useEffect(() => {
    if (!isLoading && values) setTextSize(parseTextSize(values.textSize));
  }, [isLoading, !values, values?.textSize]);
  return null;
}

// Stops iOS zooming in when a field gets focus on wide screens (an unfolded
// Duo). Independent of the rail and of `mode`. Restores the viewport on unload.
function mountFocusZoomGuard() {
  if (!isIOSWebKit(navigator)) return;
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!viewport) return;
  const original = viewport.content;
  const capped = viewportWithoutFocusZoom(original);
  if (capped === null) return;
  viewport.content = capped;
  return () => {
    if (viewport.content === capped) viewport.content = original;
  };
}

export function registerExpansion(app: Parameters<typeof definePluginApp>[0] extends (a: infer A) => unknown ? A : never) {
  app.composer.customize({
    id: "duo-rail-restore",
    scopes: ["thread", "new-thread"],
    banners: [{ id: "restore", chrome: "bare", component: ComposerRestore }],
  });
  app.contentScripts.register({
    id: "duo-rail-layout",
    mount: mountLayout,
  });

  app.contentScripts.register({
    id: "duo-rail-text-size",
    mount: mountTextSize,
  });

  app.contentScripts.register({
    id: "duo-rail-focus-zoom",
    mount: mountFocusZoomGuard,
  });

  app.slots.experimental_appOverlay({
    id: "duo-rail-settings",
    component: SettingsBridge,
  });

}

export function useExpansion() {
  const current = useSyncExternalStore(subscribe, getState);
  const metrics = useSyncExternalStore(subscribeUsageRail, getUsageRail);
  return { expanded: expandedSide(current) !== null || current.nativeExpanded, metrics, restoreButton: current.restoreButton, measuredCameraBlock: current.measuredCameraBlock };
}
