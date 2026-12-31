// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { mountPacePickers } from "./pace-picker";

afterEach(cleanup);

it("syncs each swatch with bb's controlled hex field and saves the selected value on blur", async () => {
  const save = vi.fn();
  function Field({ name }: { name: string }) {
    const [draft, setDraft] = useState("#123ABC");
    return <div><input type="text" aria-label={"Pace color · " + name} value={draft}
      onChange={event => setDraft(event.target.value)} onBlur={() => save(name, draft)} /></div>;
  }
  const stop = mountPacePickers();
  try {
    render(<><div data-testid="plugin-detail-duo-rail-plus">
      {["green", "yellow", "red"].map(name => <Field key={name} name={name} />)}
    </div><Field name="unrelated" /></>);
    const picks = await screen.findAllByLabelText(/^Choose Pace color/) as HTMLInputElement[];
    expect(picks).toHaveLength(3);
    expect(picks[1].value).toBe("#123abc");
    fireEvent.input(picks[1], { target: { value: "#112233" } });
    document.body.append(document.createTextNode(""));
    await Promise.resolve();
    expect(picks[1].value).toBe("#112233");
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(picks[1]);
    expect(save).toHaveBeenCalledWith("yellow", "#112233");
    const hex = screen.getByLabelText("Pace color · yellow") as HTMLInputElement;
    expect(hex.value).toBe("#112233");
    fireEvent.input(hex, { target: { value: "#FAB" } });
    expect(picks[1].value).toBe("#112233");
    fireEvent.input(hex, { target: { value: "#FABCED" } });
    expect(picks[1].value).toBe("#fabced");
    expect(picks[0].value).toBe("#123abc");
  } finally {
    stop();
  }
  expect(screen.queryAllByLabelText(/^Choose Pace color/)).toHaveLength(0);
});
