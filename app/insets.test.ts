// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { readInsets, useViewport } from "./insets";

it.each(["window", "visual"])("tracks a software keyboard resizing the %s viewport", kind => {
  const input = document.createElement("textarea");
  document.body.append(input);
  const visual = Object.assign(new EventTarget(), { height: 678, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", visual);
  vi.stubGlobal("innerHeight", 678);
  const probe = { current: document.createElement("div") };
  const hook = renderHook(() => useViewport(probe));
  try {
    act(() => input.focus());
    expect(hook.result.current.keyboardUp).toBe(false);
    for (const height of [380, 678]) {
      act(() => {
        if (kind === "window") window.innerHeight = height;
        visual.height = height;
        (kind === "window" ? window : visual).dispatchEvent(new Event("resize"));
      });
      expect(hook.result.current.keyboardUp).toBe(height === 380);
    }
  } finally {
    hook.unmount();
    input.remove();
    vi.unstubAllGlobals();
  }
});

describe("readInsets", () => {
  it("reads the four paddings the probe's env() values resolve to", () => {
    const probe = document.createElement("div");
    probe.style.padding = "0px 84px 34px 0px";
    document.body.appendChild(probe);
    expect(readInsets(probe)).toEqual({ top: 0, right: 84, bottom: 34, left: 0 });
  });

  it("reads an unresolved value as zero", () => {
    const probe = document.createElement("div");
    document.body.appendChild(probe);
    expect(readInsets(probe)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
