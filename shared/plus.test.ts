import { expect, it } from "vitest";
import { railShift, legacyIds, orderedProviders, railOptions } from "./plus";
import { railPlacement } from "./placement";
import { planUsageRailStack } from "../rail-logic";

it("keeps unspecified providers in order and ignores duplicate IDs", () => {
  const items = ["a","b","c","d"].map(providerId => ({providerId}));
  expect(orderedProviders(items,legacyIds(" d, d, missing"))).toEqual([items[3], items[0], items[1], items[2]]);
});
it("reserves separate button and ring regions on either display", () => {
  const settings = { foldedUsage:"above", unfoldedUsage:"below", buttonSize:50, buttonGap:10, ringSize:48, ringGap:5 };
  for (const display of ["folded","unfolded"] as const) {
    const options = railOptions(settings,display);
    const p = railPlacement({ options, insets:{top:0,left:84,right:0,bottom:30}, viewportHeight:650, buttonCount:3, cameraClearance:180, defaultClearance:180 })!;
    expect(p.bottom).toBe(display === "folded" ? 38 : 300);
    const stack = planUsageRailStack({railSide:"left",railWidth:84,centre:42,viewportWidth:800,viewportHeight:650,viewportTop:0,safeAreaBottom:30,
      controlsBottom:options.below ? 350 : 168, stackBottom:options.below ? 612 : 444}, 10, options);
    expect(stack).toMatchObject({top:options.below ? 362 : 180, gap:options.below ? 2 : 5, ringSize:48, scrollable:true});
  }
  expect(railOptions({ foldedUsage:"hidden", buttonSize:-1 }, "folded")).toMatchObject({show:false,size:44});
});

it("keeps the shared centerline inside narrow strips for large shortcuts", () => {
  expect(railShift(84, 48)).toBe(6);
  expect(railShift(68, 64)).toBe(2);
  expect(railShift(44, 44)).toBe(0);
});
