import { expect, it } from "vitest";
import { indicatorCentre, orderedProviders, railOptions } from "./plus";
import { railPlacement } from "./placement";
import { planUsageRailStack } from "../rail-logic";

it("filters hidden rings, keeps unspecified providers in order and ignores duplicate IDs", () => {
  const items = ["a","b","c","d"].map(providerId => ({providerId}));
  expect(orderedProviders(items," d, d, missing","b")).toEqual([items[3], items[0], items[2]]);
});
it("reserves separate button and ring regions on either display", () => {
  const settings = { foldedUsage:"above", unfoldedUsage:"below", buttonSize:50, buttonGap:10, ringSize:48, ringGap:5 };
  for (const display of ["folded","unfolded"] as const) {
    const options = railOptions(settings,display);
    const p = railPlacement({ options, insets:{top:0,left:84,right:0,bottom:30}, viewportHeight:650, buttonCount:3, cameraClearance:180, defaultClearance:180 })!;
    expect(p.bottom).toBe(display === "folded" ? 38 : 300);
    const stack = planUsageRailStack({railSide:"left",railWidth:84,centre:42,viewportWidth:800,viewportHeight:650,viewportTop:0,safeAreaBottom:30,
      controlsBottom:options.below ? 350 : 168, stackBottom:options.below ? 612 : 444}, 10, options);
    expect(stack).toMatchObject({top:options.below ? 362 : 180, gap:5, ringSize:48, scrollable:true});
  }
  expect(railOptions({ foldedUsage:"hidden", buttonSize:-1 }, "folded")).toMatchObject({show:false,size:44});
});

it("aligns with the 3x screenshot and mirrors without overflowing narrow strips", () => {
  expect(indicatorCentre("right",84,461,43) * 3).toBe(1239);
  expect(indicatorCentre("left",84,461,43)).toBe(48);
  expect(indicatorCentre("right",44,461,43)).toBe(439);
});
