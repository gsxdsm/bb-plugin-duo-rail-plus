// The same text size on both of the Duo's displays.
//
// bb enlarges its text on touch screens up to 767 px wide: `@media (width <= 767px) and (pointer: coarse)`
// raises the `--text-*` tokens, and `max-md:pointer-coarse:*` classes do the same for single labels, icons
// and the sidebar's rows. The folded Duo (466 pt) is inside that width and the unfolded one (951 pt) is not,
// so the same text is about 15% smaller unfolded.
//
// The rules are read from bb's own stylesheets, never copied here, so a change in bb's sizes is followed:
// - "folded" repeats them for wider touch screens, in a stylesheet of our own;
// - "unfolded" switches the text and icon rules off. Rows and buttons keep their touch size there.
// If bb rewrites these rules so that none is recognised, nothing changes.
//
// Root font size and `zoom` are left alone: those belong to Pinch Zoom, which scales on top of this.
export type TextSize = "bb" | "folded" | "unfolded";

export function parseTextSize(value: unknown): TextSize {
  return value === "folded" || value === "unfolded" ? value : "bb";
}

const COMPACT = /not\s+(?:all\s+and\s+)?\(\s*(?:min-width:|width\s*>=)\s*(?:48rem|768px)\s*\)|\(\s*(?:max-width:|width\s*<=?)\s*(?:48rem|47\.\d+rem|76[78](?:\.\d+)?px)\s*\)/gu;
const COARSE = /\(\s*pointer:\s*coarse\s*\)/gu;
const WIDE_TOUCH = "(min-width: 768px) and (pointer: coarse)";
/** Matches nothing: a rule given this selector is off. */
const OFF = ":not(*)";
/** Icons are up to 24px; anything larger is a button or a row, which keeps the layout it was made for. */
const MAX_ICON_PX = 24;

/** Whether nested media conditions say "compact touch screen" and nothing else. */
export function isCompactTouch(conditions: readonly string[]): boolean {
  const text = conditions.join(" and ");
  if (text.search(COMPACT) < 0 || text.search(COARSE) < 0) return false;
  return text.replace(COMPACT, "").replace(COARSE, "").replace(/\band\b|[()\s]/gu, "") === "";
}

function pixels(value: string): number {
  const spacing = /^calc\(\s*var\(--spacing\)\s*\*\s*([\d.]+)\s*\)$/u.exec(value);
  if (spacing) return Number(spacing[1]) * 4;
  const length = /^([\d.]+)(px|rem)$/u.exec(value);
  return length ? Number(length[1]) * (length[2] === "rem" ? 16 : 1) : Infinity;
}

type SizeKind = "text" | "icon" | "control";

/** What a compact-touch rule sizes, or null for layout, colors and large controls. */
export function sizeKind(selector: string, style: CSSStyleDeclaration): SizeKind | null {
  const names = Array.from(style);
  if (names.length === 0) return null;
  const isText = (name: string) => name === "font-size" || name === "line-height" || name.startsWith("--text-");
  // bb's tokens: text sizes, the detail icon and the sidebar's controls.
  if (selector === ":root") return names.some(isText) ? "text" : names.every(name => /^--bb-.*(?:size|padding)$/u.test(name)) ? "control" : null;
  if (names.every(isText)) return "text";
  const value = (name: string) => style.getPropertyValue(name).trim();
  if (names.every(name => value(name).includes("--bb-sidebar-row-height"))) return "control";
  return names.every(name => (name === "width" || name === "height") && pixels(value(name)) <= MAX_ICON_PX) ? "icon" : null;
}

interface SizeRule { rule: CSSStyleRule; kind: SizeKind }

function compactTouchRules(skip: HTMLStyleElement): SizeRule[] {
  const found: SizeRule[] = [];
  const walk = (rules: CSSRuleList, media: readonly string[]) => {
    for (const rule of Array.from(rules)) {
      if ("selectorText" in rule) {
        const style = rule as CSSStyleRule;
        if (style.selectorText === OFF || !isCompactTouch(media)) continue;
        const kind = sizeKind(style.selectorText, style.style);
        if (kind) found.push({ rule: style, kind });
      } else if ("media" in rule && "cssRules" in rule) {
        const block = rule as CSSMediaRule;
        walk(block.cssRules, [...media, block.media.mediaText]);
      } else if ("cssRules" in rule && /^@layer\b/u.test(rule.cssText)) {
        walk((rule as CSSGroupingRule).cssRules, media);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.ownerNode === skip) continue;
    try {
      walk(sheet.cssRules, sheet.media.mediaText ? [sheet.media.mediaText] : []);
    } catch {
      // A stylesheet from another origin can't be read.
    }
  }
  return found;
}

// The setting, and whether this device has ever shown the Duo's rail. The setting is shared by every
// device, so other phones and iPads must keep bb's sizes. Cached so a launch starts at the right size.
const CACHE_KEY = "bb-plugin:duo-rail-plus:text-size";

function readCache(): TextSize {
  try {
    return parseTextSize(window.localStorage.getItem(CACHE_KEY));
  } catch {
    return "bb";
  }
}

const state: { size: TextSize | null; duo: boolean } = { size: null, duo: false };
let refresh: (() => void) | null = null;

export function setTextSize(size: TextSize) {
  try {
    window.localStorage.setItem(CACHE_KEY, size);
  } catch {
    // Storage disabled: the setting still applies once it has loaded.
  }
  if (state.size === size) return;
  state.size = size;
  refresh?.();
}

export function setTextSizeDevice(duo: boolean) {
  if (state.duo === duo) return;
  state.duo = duo;
  refresh?.();
}

export function mountTextSize({ signal }: { signal: AbortSignal }) {
  const style = document.createElement("style");
  style.setAttribute("data-bb-plugin", "duo-rail-plus");
  style.setAttribute("data-duo-text-size", "");
  document.head.appendChild(style);
  const off = new Map<CSSStyleRule, string>();
  const restore = () => {
    for (const [rule, selector] of off) rule.selectorText = selector;
    off.clear();
  };

  const apply = () => {
    const size = state.duo ? state.size ?? readCache() : "bb";
    if (size !== "unfolded") restore();
    const rules = size === "bb" ? [] : compactTouchRules(style);
    if (size === "unfolded") {
      for (const { rule, kind } of rules) {
        if (kind === "control") continue;
        off.set(rule, rule.selectorText);
        rule.selectorText = OFF;
      }
    }
    const css = size === "folded" && rules.length > 0
      ? `@media ${WIDE_TOUCH} {\n${rules.map(({ rule }) => rule.cssText).join("\n")}\n}`
      : "";
    if (style.textContent !== css) style.textContent = css;
  };

  // Plugins' stylesheets arrive after the page, and bb replaces them when a plugin updates.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(apply, 50);
  };
  const isSheet = (node: Node) => node !== style && (node.nodeName === "STYLE" || node.nodeName === "LINK");
  const observer = new MutationObserver(records => {
    if (records.some(record => [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(isSheet))) later();
  });
  observer.observe(document.head, { childList: true });
  document.addEventListener("load", event => {
    if (event.target instanceof HTMLLinkElement) later();
  }, { capture: true, signal });

  refresh = apply;
  apply();

  return () => {
    if (refresh === apply) refresh = null;
    clearTimeout(timer);
    observer.disconnect();
    restore();
    style.remove();
  };
}
