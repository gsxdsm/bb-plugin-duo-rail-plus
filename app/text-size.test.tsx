// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isCompactTouch, mountTextSize, parseTextSize, setTextSize, setTextSizeDevice, sizeKind } from "./text-size";

// bb 0.52's rules, as its stylesheet has them.
const BB = `
:root { --text-sm: .8125rem; }
@media (max-width: 767px) and (pointer: coarse) {
  :root { --bb-detail-row-icon-size: calc(var(--spacing) * 4); --text-sm: .9375rem; }
  .label { font-size: var(--text-base); line-height: 1.5rem; }
  .icon { width: calc(var(--spacing) * 5); height: calc(var(--spacing) * 5); }
  .button { width: calc(var(--spacing) * 9); height: calc(var(--spacing) * 9); }
  .row { height: var(--bb-sidebar-row-height-coarse); }
  .layout { position: absolute; }
}
@media (max-width: 767px) { .narrow { font-size: 20px; } }
`;

const controllers: AbortController[] = [];
const disposers: (() => void)[] = [];

function sheet(css: string) {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  return style;
}
const own = () => document.querySelector<HTMLStyleElement>("style[data-duo-text-size]")!;
const selectors = (style: HTMLStyleElement) =>
  Array.from((Array.from(style.sheet!.cssRules).find(rule => "media" in rule) as CSSMediaRule).cssRules, rule => (rule as CSSStyleRule).selectorText);
function mount() {
  const controller = new AbortController();
  controllers.push(controller);
  const dispose = mountTextSize({ signal: controller.signal });
  disposers.push(dispose);
  return dispose;
}

beforeEach(() => {
  localStorage.clear();
  setTextSize("bb");
  setTextSizeDevice(false);
});
afterEach(() => {
  cleanup();
  for (const dispose of disposers.splice(0)) dispose();
  for (const controller of controllers.splice(0)) controller.abort();
  document.head.replaceChildren();
  vi.unstubAllGlobals();
});

const ALL = [":root", ".label", ".icon", ".button", ".row", ".layout"];

describe("text size", () => {
  it("reads the setting, and keeps bb's sizes for anything else", () => {
    expect(["folded", "unfolded", "bb", undefined, 3].map(parseTextSize)).toEqual(["folded", "unfolded", "bb", "bb", "bb"]);
  });

  it.each([
    [["(width <= 767px) and (pointer: coarse)"], true],
    [["(max-width: 767px) and (pointer: coarse)"], true],
    [["((width < 48rem)) and (pointer: coarse)"], true],
    [["not all and (width >= 48rem)", "(pointer: coarse)"], true],
    [["not all and (min-width: 48rem)", "(pointer: coarse)"], true],
    [["(width <= 767px)"], false],
    [["(pointer: coarse)"], false],
    [["(width >= 48rem)", "(pointer: coarse)"], false],
    [["(width <= 640px) and (pointer: coarse)"], false],
    [["(width <= 767px) and (pointer: coarse) and (orientation: landscape)"], false],
  ])("recognises compact touch conditions: %j", (conditions, expected) => {
    expect(isCompactTouch(conditions)).toBe(expected);
  });

  it("sorts rules into text, icons and controls, and leaves buttons and layout out", () => {
    const rules = (Array.from(sheet(BB).sheet!.cssRules).find(rule => "media" in rule) as CSSMediaRule).cssRules;
    expect(Array.from(rules, rule => sizeKind((rule as CSSStyleRule).selectorText, (rule as CSSStyleRule).style)))
      .toEqual(["text", "text", "icon", null, "control", null]);
  });

  it("repeats bb's folded sizes for the unfolded display, and only those", () => {
    const bb = sheet(BB);
    setTextSizeDevice(true);
    setTextSize("folded");
    mount();
    expect(selectors(own())).toEqual([":root", ".label", ".icon", ".row"]);
    expect(own().textContent).toContain("@media (min-width: 768px) and (pointer: coarse)");
    expect(own().textContent).toContain("--text-sm: .9375rem");
    expect(selectors(bb)).toEqual(ALL);
    setTextSize("bb");
    expect(own().textContent).toBe("");
  });

  it("turns bb's folded text and icon sizes off for the unfolded size, and back on afterwards", () => {
    const bb = sheet(BB);
    setTextSizeDevice(true);
    setTextSize("unfolded");
    const dispose = mount();
    expect(selectors(bb)).toEqual([":not(*)", ":not(*)", ":not(*)", ".button", ".row", ".layout"]);
    expect(own().textContent).toBe("");
    setTextSize("folded");
    expect(selectors(bb)).toEqual(ALL);
    setTextSize("unfolded");
    dispose();
    expect(selectors(bb)).toEqual(ALL);
    expect(own()).toBeNull();
  });

  it("leaves devices that are not a Duo alone", () => {
    const bb = sheet(BB);
    setTextSize("unfolded");
    mount();
    expect(selectors(bb)).toEqual(ALL);
    setTextSize("folded");
    expect(own().textContent).toBe("");
    setTextSizeDevice(true);
    expect(own().textContent).not.toBe("");
  });

  it("follows stylesheets that load later", async () => {
    setTextSizeDevice(true);
    setTextSize("folded");
    mount();
    expect(own().textContent).toBe("");
    sheet(BB);
    await waitFor(() => expect(own().textContent).toContain("--text-sm"));
  });

  it("applies the saved size once the plugin finds a rail, through the app entry", async () => {
    sheet(BB);
    sheet('div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }');
    vi.stubGlobal("innerWidth", 466);
    vi.stubGlobal("innerHeight", 678);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const app = await loadPluginApp(() => import("../app"));
    const controller = new AbortController();
    controllers.push(controller);
    for (const id of ["duo-rail-text-size", "duo-rail-layout"]) {
      const script = app.contentScripts.find(entry => entry.id === id)!;
      const dispose = await script.mount({ signal: controller.signal } as Parameters<typeof script.mount>[0]);
      if (dispose) disposers.push(dispose as () => void);
    }
    expect(own().textContent).toBe("");
    const bridge = app.appOverlays.find(overlay => overlay.id === "duo-rail-settings")!;
    await act(async () => { await renderSlot(bridge, {}, { settings: { textSize: "folded" } }); });
    await waitFor(() => expect(own().textContent).toContain("--text-sm"));
    expect(localStorage.getItem("bb-plugin:duo-rail-plus:text-size")).toBe("folded");
  });
});
