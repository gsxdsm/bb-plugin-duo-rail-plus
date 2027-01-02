// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { paceColors } from "../pace-colors";
import type { UsageRailMetrics } from "../rail-logic";
import type { RailUsageItem } from "../usage-ring-logic";
import { UsageDetails, UsageStack } from "../usage-rings";

vi.mock("@get-bb/plugin-sdk/app", () => ({ experimental_useProviders: () => ({ providers: [] }), useSettings: () => ({ values: {} }) }));
afterEach(cleanup);

const now = Date.parse("2027-01-02T05:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const week = { label: "Weekly limit", model: null, kind: "weekly", usedPercent: 40, resetsAt: at(3 * 1440) };
const five = { label: "5 hour", model: null, kind: "five-hour", usedPercent: 54, resetsAt: at(101) };
const metrics = { railSide: "right", railWidth: 84, viewportTop: 0, viewportHeight: 900, viewportWidth: 396, safeAreaBottom: 0 } as UsageRailMetrics;

function show(change: Partial<RailUsageItem>) {
  const item: RailUsageItem = {
    providerId: "test", status: "ok", message: null, planLabel: null, weekly: week, scopedWeekly: [], other: [five], history: [], ...change,
  };
  const source = { now, error: null, canHide: false } as Parameters<typeof UsageDetails>[0]["source"];
  render(<UsageDetails id="usage" item={item} entry={undefined} name="Test" metrics={metrics} top={0} source={source} dismiss={() => {}} colors={paceColors({})} />);
  return screen.queryByRole("group", { name: /^5-hour limit/ });
}
const fill = (section: HTMLElement) => section.querySelector<HTMLElement>(".bb-duo-usage-meter div")!.style.width;
const tone = (section: HTMLElement) => section.style.getPropertyValue("--pace");

describe("the 5-hour limit in the usage popup", () => {
  it("shows what is left and when it resets, between the weekly bar and the stats, and not again in the list", () => {
    const section = show({ other: [five, { ...five, label: "Monthly", kind: "custom" }] })!;
    const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(now + 101 * 60_000);
    expect(within(section).getByText("46% left").tagName).toBe("STRONG");
    expect(section.textContent).toContain(`Resets ${time} · in 1h 41m`);
    expect(section.textContent).not.toMatch(/pace|used/);
    expect(fill(section)).toBe("46%");
    const following = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(document.querySelector(".bb-duo-usage-meter-row")!.compareDocumentPosition(section) & following).toBeTruthy();
    expect(section.compareDocumentPosition(document.querySelector("dl")!) & following).toBeTruthy();
    expect(screen.getAllByRole("listitem").map(row => row.textContent)).toEqual([expect.stringContaining("Monthly")]);
  });

  it.each([[74, "healthy"], [75, "warning"], [89, "warning"], [90, "critical"]] as const)("colours %i%% used as %s", (usedPercent, expected) => {
    expect(tone(show({ other: [{ ...five, usedPercent }] })!)).toBe(paceColors({})[expected]);
  });

  it("names the model and keeps the other model's 5-hour limit in the list", () => {
    const section = show({
      weekly: { ...week, model: "Gemini" },
      other: [{ ...five, label: "Claude: Five Hour Limit", model: "Claude", usedPercent: 99 }, { ...five, label: "Gemini: Five Hour Limit", model: "Gemini" }],
    })!;
    expect(section.textContent).toContain("5-hour limit · Gemini46% left");
    expect(screen.getAllByRole("listitem").map(row => row.textContent)).toEqual([expect.stringContaining("Claude: Five Hour Limit")]);
  });

  it("shows nothing without a 5-hour limit or a working sign-in", () => {
    expect(show({ other: [] })).toBeNull();
    cleanup();
    expect(show({ status: "expired" })).toBeNull();
  });

  it("replaces the headline when it is the same window, without a weekly limit", () => {
    expect(show({ weekly: null })).not.toBeNull();
    expect(screen.getAllByText(/% left/)).toHaveLength(1);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("follows a headline for another window, without a weekly limit", () => {
    expect(show({ weekly: null, other: [five, { ...five, label: "Daily", kind: "daily", usedPercent: 80 }] })).not.toBeNull();
    expect(screen.getByText("20% left", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("46% left", { selector: "strong" })).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("leaves out an unknown reset", () => {
    const section = show({ other: [{ ...five, resetsAt: null }] })!;
    expect(section.textContent).toBe("5-hour limit46% left");
  });

  it.each([week, null])("does not show a reading from before the reset as current", (weekly) => {
    const section = show({ weekly, other: [{ ...five, resetsAt: at(-1) }] })!;
    expect(section.textContent).toBe("5-hour limitReset passed, waiting for a new reading");
    expect(screen.queryByText("46% left")).toBeNull();
  });

  it.each([[130, "0%"], [-5, "100%"]])("clamps %i%% used", (usedPercent, left) => {
    const section = show({ other: [{ ...five, usedPercent }] })!;
    expect(section.textContent).toContain(`${left} left`);
    expect(fill(section)).toBe(left);
  });
});

describe("the 5-hour arc inside the usage ring", () => {
  function ring(change: Partial<RailUsageItem>) {
    const item: RailUsageItem = {
      providerId: "test", status: "ok", message: null, planLabel: null, weekly: week, scopedWeekly: [], other: [five], history: [], ...change,
    };
    const source = { now, error: null, items: [item] } as unknown as Parameters<typeof UsageStack>[0]["source"];
    const layout = { left: 0, top: 0, width: 44, ringSize: 43, gap: 8, maxHeight: 300, scrollable: false } as Parameters<typeof UsageStack>[0]["layout"];
    render(<UsageStack metrics={metrics} layout={layout} source={source} />);
    const button = screen.getByRole("button");
    return {
      label: button.getAttribute("aria-label")!,
      marked: button.querySelector("[data-five-hour]") !== null,
      track: button.querySelector<SVGPathElement>(".bb-duo-usage-inner-track"),
      value: button.querySelector<SVGPathElement>(".bb-duo-usage-inner-value"),
    };
  }
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  const warning = rgb(paceColors({}).warning);
  const critical = rgb(paceColors({}).critical);

  it("shows and names what is left, in the neutral colour", () => {
    const { label, marked, value } = ring({});
    expect(label).toMatch(/60% left.*, 5-hour limit 46% left$/);
    expect(marked).toBe(true);
    expect(value!.getAttribute("d")).toContain("A 17.4 17.4 0 0 1");
    expect(value!.getAttribute("style")).toBeNull();
  });

  it.each([[74.6, null], [75, warning], [89.6, warning], [90, critical]])("colours %f%% used from the unrounded value", (usedPercent, colour) => {
    const { value } = ring({ other: [{ ...five, usedPercent }] });
    expect(value!.getAttribute("style")).toEqual(colour && `stroke: ${colour};`);
  });

  it.each([100, 99.7, 130])("leaves an empty red track at %f%% used", (usedPercent) => {
    const { label, track, value } = ring({ other: [{ ...five, usedPercent }] });
    expect(label).toContain("5-hour limit 0% left");
    expect(value).toBeNull();
    expect(track!.getAttribute("style")).toBe(`stroke: ${critical};`);
  });

  it.each<[string, Partial<RailUsageItem>]>([
    ["no 5-hour limit is reported", { other: [] }],
    ["its reset has passed", { other: [{ ...five, resetsAt: at(-1) }] }],
    ["the gauge already shows it", { weekly: null }],
    ["the provider has an error", { status: "error" }],
  ])("leaves the ring as it was when %s", (_, change) => {
    const { label, marked, track, value } = ring(change);
    expect(label).not.toContain("5-hour limit");
    expect([marked, track, value]).toEqual([false, null, null]);
  });
});
