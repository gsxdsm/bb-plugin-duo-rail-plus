// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { rpcContract, ringPreferences, type RingPreferences } from "../shared/contract";

afterEach(cleanup);

it("orders and hides rings independently of Weekly Usage and restores hidden providers", async () => {
  let prefs: RingPreferences = {order:[], hidden:[]};
  const set = vi.fn((next: unknown) => (prefs = ringPreferences.parse(next)));
  const items = ["codex","acp-antigravity"].map(providerId => ({
    providerId, status:"ok", weekly:null, message:null, planLabel:null, other:[], scopedWeekly:[], history:[],
  }));
  const callRpc = vi.fn(async (_input: {method:string}) => ({fetchedAt:null, error:null, items:items.slice(0,1), hiddenItems:items.slice(1)}));
  const app = await loadPluginApp(() => import("../app"));
  const section = app.settingsSections.find(s => s.id === "providers")!;
  const show = () => renderSlot(section, {}, {
    experimental_rpcContract:rpcContract,
    rpc:{"rings.get":() => prefs, "rings.set":set},
    sdk:{plugins:{callRpc}} as never,
  });
  await show();
  const boxes = () => screen.getAllByRole("checkbox") as HTMLInputElement[];
  await screen.findAllByRole("checkbox");
  expect(boxes().map(b => b.checked)).toEqual([true,false]);
  fireEvent.click(boxes()[0]);
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(set).toHaveBeenCalledOnce());
  cleanup();
  await show();
  await screen.findByText("0 of 2 shown");
  fireEvent.click(boxes()[1]);
  fireEvent.click(screen.getAllByRole("button",{name:/Move .* up/i})[1]);
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(prefs).toEqual({order:["acp-antigravity","codex"], hidden:["codex"]}));
  expect(callRpc.mock.calls.every(args => args[0].method === "usage_snapshot")).toBe(true);
});
