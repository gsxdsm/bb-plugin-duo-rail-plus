// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { rpcContract } from "../shared/contract";
import { DEFAULT_BUTTONS, defaultLayout, type Layout, type RailButton } from "../shared/layout";
import { BOTTOM_MARGIN, type Insets } from "../shared/placement";
import type { Viewport } from "./insets";
import { planUsageRailStack, type UsageRailMetrics } from "../rail-logic";
import { toast } from "sonner";

// jsdom resolves no env(), so the viewport is what each test says it is.
const viewport = vi.hoisted(() => ({ current: { insets: { top: 0, right: 0, bottom: 0, left: 0 }, height: 678 } as Viewport }));
vi.mock("./insets", async (original) => ({ ...(await original<typeof import("./insets")>()), useViewport: () => viewport.current }));
vi.mock("../usage-rings", async original => ({
  ...(await original<typeof import("../usage-rings")>()),
  DuoUsageRailOverlay: ({ metrics }: { metrics: UsageRailMetrics | null }) => <div data-testid="weekly-usage" data-metrics={JSON.stringify(metrics)} />,
}));

// bb before 0.51 has no Settings route, no thread flows, and evaluates a thread action's target field by field.
const bb = vi.hoisted(() => ({ before051: false }));
vi.mock("./bb-features", async (original) => {
  const actual = await original<typeof import("./bb-features")>();
  return {
    ...actual,
    useBbFeatures: () => (bb.before051 ? { settings: false, threadRequests: false, devicesSettings: false } : actual.useBbFeatures()),
    useThreadRequests: () => (bb.before051 ? null : actual.useThreadRequests()),
  };
});

const DUO: Insets = { top: 0, right: 84, bottom: 34, left: 0 };
/** The unfolded display: bb's wide layout, 951×669 pt, an 85 pt strip on the right. */
const UNFOLDED: Insets = { top: 0, right: 85, bottom: 21, left: 0 };

const layout = (folded: RailButton[], unfolded: RailButton[] = [...DEFAULT_BUTTONS]): Layout => ({ version: 1, folded: { buttons: folded }, unfolded: { buttons: unfolded } });

const PIN_TARGET_THREAD = {
  id: "current",
  projectId: "p1",
  displayTitle: "On screen",
  parentThreadId: null,
  parentNotifications: "all",
  archivedAt: null,
  pinnedAt: null,
  sectionId: null,
  isUnread: false,
  isHidden: false,
  isArchived: false,
  hasPendingInteraction: false,
  latestAttentionAt: 1,
  status: "idle",
  environment: { id: "env1", path: "/work/acme" },
} as never;

function setCompact(compact: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("max-width: 767px") ? compact : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

/** Renders the overlay; `stored` is what the server's `layout.get` answers (the default when omitted). */
async function renderRail({ stored, ...options }: Parameters<typeof renderSlot>[2] & { stored?: Layout | { layout: Layout; problem: string } } = {}) {
  const app = await loadPluginApp(() => import("../app"));
  const [overlay] = app.appOverlays;
  if (overlay === undefined) throw new Error("no app overlay registered");
  const answer = stored === undefined ? { layout: defaultLayout(), problem: null } : "problem" in stored ? stored : { layout: stored, problem: null };
  const slot = await renderSlot(overlay, {}, { experimental_rpcContract: rpcContract, rpc: { "layout.get": () => answer, "layout.set": (input) => input }, ...options });
  // The layout arrives from the server after the first render.
  await screen.findByTestId("duo-rail-probe");
  await new Promise((resolve) => setTimeout(resolve, 0));
  return slot;
}


/** bb's sidebar as the footer disclosure sees it: two of bb's own pages and Terminals. */
const SIDEBAR_PAGES = [
  { id: "__bb__/new-thread", label: "New thread", pluginId: null },
  { id: "__bb__/skills", label: "Skills", pluginId: null },
  { id: "terminals/terminals", label: "Terminals", pluginId: "terminals" },
].map((page) => ({
  ...page,
  icon: page.pluginId === null ? { kind: "host" as const, name: "skills" as const } : { kind: "plugin" as const, pluginId: page.pluginId, icon: null },
  action: { kind: "open-skills" as const },
  isDisabled: false,
  isVisible: true,
  isLoading: false,
  shortcut: null,
  badge: null,
}));

/** Draws Duo Rail Plus's sidebar-footer disclosure, as bb does when it is opened, over `items`. */
async function drawFooterDisclosure(items = SIDEBAR_PAGES) {
  const app = await loadPluginApp(() => import("../app"));
  const item = app.experimentalSidebarFooterItems.find((entry) => entry.id === "sidebar-pages");
  if (item === undefined || item.kind !== "disclosure") throw new Error("no sidebar-footer disclosure registered");
  const dismiss = vi.fn();
  const slot = await renderSlot(item, { dismiss }, { sidebarNavigation: { items } });
  return { slot, dismiss };
}

beforeEach(() => {
  localStorage.clear();
  viewport.current = { insets: DUO, height: 678 };
  setCompact(true);
  bb.before051 = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the rail", () => {
  it("stands Back, New thread, Expand and More on the bottom of the folded Duo's strip, clear of the home indicator", async () => {
    await renderRail();
    const rail = screen.getByTestId("duo-rail");
    expect(rail.dataset.side).toBe("right");
    expect(rail.style.bottom).toBe(`${34 + BOTTOM_MARGIN}px`);
    expect(rail.style.top).toBe("");
    expect(rail.style.right).toBe("0px");
    expect(rail.style.width).toBe("84px");
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Back", "New thread", "Expand", "More"]);
  });

  it("lets taps through everywhere but its buttons", async () => {
    await renderRail();
    expect(screen.getByTestId("duo-rail").style.pointerEvents).toBe("none");
    for (const button of screen.getAllByRole("button")) expect(button.className).toContain("pointer-events-auto");
  });

  it("stays at the bottom whatever the camera gap, and is hidden when the column would reach above it", async () => {
    await renderRail({ settings: { cameraClearance: 235 } });
    expect(screen.getByTestId("duo-rail").style.bottom).toBe(`${34 + BOTTOM_MARGIN}px`);
    cleanup();
    // Four buttons stand from 678 − 42 − 210 = 426 pt down.
    await renderRail({ settings: { cameraClearance: 427 } });
    expect(screen.queryByTestId("duo-rail")).toBeNull();
  });

  it("mirrors to the left strip", async () => {
    viewport.current = { insets: { top: 0, right: 0, bottom: 34, left: 84 }, height: 678 };
    await renderRail();
    const rail = screen.getByTestId("duo-rail");
    expect(rail.dataset.side).toBe("left");
    expect(rail.style.left).toBe("0px");
  });

  it("stands the unfolded buttons on the bottom of the unfolded display's strip, on bb's wide layout", async () => {
    setCompact(false);
    viewport.current = { insets: UNFOLDED, height: 669 };
    await renderRail({ settings: { cameraClearanceUnfolded: 130 }, stored: layout([], [{ id: "fwd", label: "Forward", icon: "ArrowRight", action: { kind: "forward" } }]) });
    const rail = screen.getByTestId("duo-rail");
    expect(rail.dataset.display).toBe("unfolded");
    expect(rail.style.bottom).toBe(`${21 + BOTTOM_MARGIN}px`);
    expect(rail.style.width).toBe("85px");
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Forward"]);
  });

  it("limits the unfolded column by the unfolded gap, not the folded one", async () => {
    setCompact(false);
    viewport.current = { insets: UNFOLDED, height: 669 };
    const one = layout([], [{ id: "fwd", label: "Forward", icon: "ArrowRight", action: { kind: "forward" } }]);
    // One button stands from 669 − 29 − 48 = 592 pt down.
    await renderRail({ settings: { cameraClearance: 600, cameraClearanceUnfolded: 592 }, stored: one });
    expect(screen.getByTestId("duo-rail")).toBeTruthy();
    cleanup();
    await renderRail({ settings: { cameraClearance: 0, cameraClearanceUnfolded: 593 }, stored: one });
    expect(screen.queryByTestId("duo-rail")).toBeNull();
  });

  it("draws nothing on a desktop window, wide or narrow", async () => {
    viewport.current = { insets: { top: 0, right: 0, bottom: 0, left: 0 }, height: 800 };
    setCompact(false);
    await renderRail();
    expect(screen.queryByTestId("duo-rail")).toBeNull();
    cleanup();
    setCompact(true);
    await renderRail();
    expect(screen.queryByTestId("duo-rail")).toBeNull();
  });

  it("draws the owner's folded buttons, in their order", async () => {
    await renderRail({
      stored: layout([
          { id: "u", label: "Docs", icon: "Globe", action: { kind: "openUrl", url: "https://example.com/docs" } },
          { id: "b", label: "Back", icon: "ArrowLeft", action: { kind: "back" } },
        ]),
    });
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Docs", "Back"]);
  });

  it("draws nothing on a display whose layout has no buttons", async () => {
    await renderRail({ stored: layout([]) });
    expect(screen.queryByTestId("duo-rail")).toBeNull();
  });

  it("draws the default buttons when the server could not read the stored layout", async () => {
    await renderRail({ stored: { layout: defaultLayout(), problem: "The saved layout could not be read" } });
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Back", "New thread", "Expand", "More"]);
  });

  it("opens a URL, a thread, a project and a new thread in a chosen project", async () => {
    const slot = await renderRail({
      openUrl: () => true,
      stored: layout([
          { id: "u", label: "Docs", icon: "Globe", action: { kind: "openUrl", url: "https://example.com/docs" } },
          { id: "t", label: "Standup", icon: "MessageSquare", action: { kind: "openThread", threadId: "t9" } },
          { id: "p", label: "Acme", icon: "Folder", action: { kind: "openProject", projectId: "p1" } },
          { id: "n", label: "New in Acme", icon: "Plus", action: { kind: "newThread", projectId: "p1" } },
        ]),
    });
    for (const name of ["Docs", "Standup", "Acme", "New in Acme"]) fireEvent.click(screen.getByRole("button", { name }));
    expect(slot.inspection.navigateCalls).toEqual([
      expect.objectContaining({ method: "openUrl", url: "https://example.com/docs" }),
      expect.objectContaining({ method: "toThread", threadId: "t9" }),
      expect.objectContaining({ method: "toProject", projectId: "p1" }),
      expect.objectContaining({ method: "toCompose", options: { projectId: "p1" } }),
    ]);
  });

  it("runs a thread-menu action on the open thread", async () => {
    const run = vi.fn(async () => {});
    const seen: string[] = [];
    await renderRail({
      context: { threadId: "current" },
      sidebarThreads: { threads: [PIN_TARGET_THREAD] },
      threadActions: (thread) => {
        seen.push(thread.id);
        return [{ key: "bb--core/pin", pluginId: "bb--core", group: "1_state", action: { label: "Pin", icon: "Pin", run } }];
      },
      stored: layout([{ id: "pin", label: "Pin", icon: "Pin", action: { kind: "threadAction", key: "bb--core/pin" } }]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(run).toHaveBeenCalledOnce();
    expect(seen).toContain("current");
  });

  it("keeps the rail showing over the page, a greyed-out thread action and the tool panel, and hides it under the drawer", async () => {
    // The browser's hit test, modelled: an element takes the pointer unless the nearest pointer-events rule
    // (inline, a class, or a `disabled:` class on a disabled button) says none. Each rail button gets a box.
    const takesPointer = (element: Element): boolean => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const tokens = (node.getAttribute("class") ?? "").split(/\s+/);
        const disabled = node instanceof HTMLButtonElement && node.disabled;
        const variant = disabled ? tokens.find((token) => token === "disabled:pointer-events-none" || token === "disabled:pointer-events-auto") : undefined;
        const value = variant?.slice("disabled:".length) ?? (node as HTMLElement).style.pointerEvents ?? "";
        const resolved = value !== "" ? value : tokens.find((token) => token === "pointer-events-none" || token === "pointer-events-auto");
        if (resolved !== undefined) return !resolved.endsWith("none");
      }
      return true;
    };
    // A full-screen layer of bb's: the page and the tool panel pad themselves out of the strip, the
    // drawer's tap-to-close layer does not.
    const fullScreen = (paddingRight: string) => {
      const element = document.createElement("div");
      element.style.paddingRight = paddingRight;
      element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 466, height: 678, right: 466, bottom: 678, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      document.body.appendChild(element);
      return element;
    };
    const page = fullScreen("84px");
    const layers: Element[] = [];
    const boxes = new Map<Element, DOMRect>();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    // Topmost first: the rail's button (stacked over bb's layers) unless it is inert or takes no pointer, then the layers.
    document.elementsFromPoint = (x: number, y: number) => {
      const hit = [...boxes].find(([, box]) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)?.[0];
      const onRail = hit !== undefined && takesPointer(hit) && hit.closest("[inert]") === null ? [hit] : [];
      return [...onRail, ...layers, page, document.body];
    };
    await renderRail({
      context: { threadId: null },
      stored: layout([...DEFAULT_BUTTONS.slice(0, 1), { id: "pin", label: "Pin", icon: "Pin", action: { kind: "threadAction", key: "bb--core/pin" } }]),
    });
    const rail = screen.getByTestId("duo-rail");
    rail.querySelectorAll("button").forEach((button, index) => {
      const box = { left: 400, top: 500 + index * 60, width: 48, height: 48, right: 448, bottom: 548 + index * 60, x: 400, y: 500 + index * 60, toJSON: () => ({}) } as DOMRect;
      boxes.set(button, box);
      button.getBoundingClientRect = () => box;
    });
    const settle = async () => {
      fireEvent(window, new Event("resize"));
      await act(async () => {
        while (frames.length > 0) frames.shift()?.(0);
      });
    };
    await settle();
    expect(screen.getByRole("button", { name: "Pin" })).toHaveProperty("disabled", true);
    expect(rail.getAttribute("data-covered")).toBeNull();
    expect(rail.style.opacity).toBe("1");
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    // A thread's right pane on the folded screen: bb's full-page tool panel, under the rail (the owner's bug).
    const panel = fullScreen("84px");
    layers.unshift(panel);
    await settle();
    expect(rail.getAttribute("data-covered")).toBeNull();
    expect(rail.style.opacity).toBe("1");
    expect(rail.hasAttribute("inert")).toBe(false);
    layers.splice(0);
    // The drawer's tap-to-close layer, under the rail too, hides it, and taps then go through to the layer.
    const drawer = fullScreen("");
    layers.unshift(drawer);
    await settle();
    expect(rail.getAttribute("data-covered")).toBe("true");
    expect(rail.style.opacity).toBe("0");
    expect(rail.hasAttribute("inert")).toBe(true);
    expect(document.elementsFromPoint(424, 524)[0]).toBe(drawer);
    layers.splice(0);
    await settle();
    expect(rail.getAttribute("data-covered")).toBeNull();
    expect(rail.hasAttribute("inert")).toBe(false);
  });

  it("greys out a thread-menu action when no thread is open", async () => {
    await renderRail({
      context: { threadId: null },
      stored: layout([{ id: "pin", label: "Pin", icon: "Pin", action: { kind: "threadAction", key: "bb--core/pin" } }]),
    });
    expect(screen.getByRole("button", { name: "Pin" })).toHaveProperty("disabled", true);
  });

  it("opens the recent threads from a button of their own", async () => {
    const thread = (id: string, displayTitle: string, latestAttentionAt: number) =>
      ({ id, displayTitle, isHidden: false, isArchived: false, isUnread: false, hasPendingInteraction: false, latestAttentionAt }) as never;
    const slot = await renderRail({
      sidebarThreads: { threads: [thread("t1", "First", 1), thread("t2", "Second", 2), thread("t3", "Third", 3)] },
      stored: layout([{ id: "r", label: "Recent", icon: "Clock", action: { kind: "recentThreads", count: 2 } }]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Recent" }));
    expect(await screen.findByText("Third")).toBeTruthy();
    expect(screen.queryByText("First")).toBeNull();
    fireEvent.click(screen.getByText("Second"));
    expect(slot.inspection.navigateCalls).toEqual([expect.objectContaining({ method: "toThread", threadId: "t2" })]);
  });

  it("runs a bb command in a terminal on the server's machine", async () => {
    const create = vi.fn(async () => ({ id: "term1" }));
    const slot = await renderRail({
      sdk: {
        system: { experimental_cliCommand: async () => ({ installedPath: "/usr/local/bin/bb", onPath: true, shadowedBy: null, supported: true }), config: async () => ({ primaryHostId: "host1" }) },
        terminals: {
          create,
          output: async () => ({ chunks: [{ seq: 1, dataBase64: btoa("said it\n\u001b]5253;duo-rail;exit;0\u0007") }], nextSeq: 2, status: "running", exitCode: null, closeReason: null, truncated: false }),
          close: async () => ({}),
        },
      } as never,
      stored: layout([{ id: "say", label: "Say", icon: "Mic", action: { kind: "bbCommand", args: ["herald", "say", "hi there"] } }]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Say" }));
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]).toEqual([
      expect.objectContaining({
        scope: { kind: "host_path", hostId: "host1", cwd: null },
        start: { mode: "argv", argv: ["/bin/sh", "-c", expect.any(String), "/usr/local/bin/bb", "herald", "say", "hi there"] },
      }),
    ]);
    await vi.waitFor(() => expect(slot.inspection.sdkCalls.map((call) => call.method)).toContain("terminals.close"));
  });

  it("stops a running command and closes its terminal when the page goes away", async () => {
    const close = vi.fn(async () => ({}));
    await renderRail({
      sdk: {
        system: { experimental_cliCommand: async () => ({ installedPath: "/usr/local/bin/bb", onPath: true, shadowedBy: null, supported: true }), config: async () => ({ primaryHostId: "host1" }) },
        terminals: {
          create: async () => ({ id: "term1" }),
          // `bb plugin logs … -f`: it never ends, and a read may not answer either.
          output: () => new Promise(() => {}),
          close,
        },
      } as never,
      stored: layout([{ id: "logs", label: "Logs", icon: "Mic", action: { kind: "bbCommand", args: ["plugin", "logs", "herald", "-f"] } }]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Logs" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(close).not.toHaveBeenCalled();
    fireEvent(window, new Event("pagehide"));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith({ terminalId: "term1", mode: "force" }));
  });

  it("draws nothing on an ordinary iPhone", async () => {
    viewport.current = { insets: { top: 62, right: 0, bottom: 34, left: 0 }, height: 874 };
    await renderRail();
    expect(screen.queryByTestId("duo-rail")).toBeNull();
  });

  it("opens the new thread screen from New thread", async () => {
    const slot = await renderRail();
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(slot.inspection.navigateCalls).toEqual([expect.objectContaining({ method: "toCompose" })]);
  });

  it("goes back in the page's history from Back", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    await renderRail();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });

  it("lists recent threads in More and opens the one picked", async () => {
    const thread = (id: string, displayTitle: string, latestAttentionAt: number) =>
      ({ id, displayTitle, isHidden: false, isArchived: false, isUnread: false, hasPendingInteraction: false, latestAttentionAt }) as never;
    const slot = await renderRail({
      context: { threadId: "current" },
      sidebarThreads: { threads: [thread("current", "On screen", 3), thread("t1", "Fix the flaky upload test", 2)] },
    });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByText("On screen")).toBeNull();
    fireEvent.click(await screen.findByText("Fix the flaky upload test"));
    expect(slot.inspection.navigateCalls).toEqual([expect.objectContaining({ method: "toThread", threadId: "t1" })]);
  });
});

describe("bb's Settings and Archive (bb 0.51)", () => {
  const PIN = { id: "pin", label: "Pin", icon: "Pin", action: { kind: "threadAction", key: "bb--core/pin" } } as const;
  const SETTINGS = { id: "s", label: "Appearance settings", icon: "Settings", action: { kind: "settings", section: "appearance" } } as const;
  const OWN_SETTINGS = { id: "own", label: "Duo Rail Plus settings", icon: "Settings", action: { kind: "settings", section: null } } as const;
  const ARCHIVE = { id: "a", label: "Archive thread", icon: "Archive", action: { kind: "archiveThread" } } as const;
  const pinAction = (run: () => Promise<void>) => [{ key: "bb--core/pin", pluginId: "bb--core", group: "1_state", action: { label: "Pin", icon: "Pin", run } }];

  it("opens bb's Settings at a section, and Duo Rail Plus's own settings, as a button and as a menu item", async () => {
    const slot = await renderRail({
      stored: layout([SETTINGS, { id: "m", label: "Menu", icon: "MoreHorizontal", action: { kind: "menu", items: [OWN_SETTINGS] } }]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Appearance settings" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Menu" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duo Rail Plus settings" }));
    // toEqual reads a missing target as undefined: Duo Rail Plus's own page is the call with none.
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "experimental_toSettings", target: { section: "appearance" } },
      { method: "experimental_toSettings", target: undefined },
    ]);
  });

  it("opens bb's Devices settings while bb shows them, and greys the button and the menu item out while it does not", async () => {
    const DEVICES = { id: "d", label: "Devices settings", icon: "Settings", action: { kind: "settings", section: "devices" } } as const;
    const stored = layout([DEVICES, SETTINGS, { id: "m", label: "Menu", icon: "MoreHorizontal", action: { kind: "menu", items: [DEVICES] } }]);
    const shown = await renderRail({ stored, experiments: ["serverRoutes"] });
    fireEvent.click(screen.getByRole("button", { name: "Devices settings" }));
    expect(shown.inspection.navigateCalls).toEqual([{ method: "experimental_toSettings", target: { section: "devices" } }]);
    cleanup();

    const hidden = await renderRail({ stored });
    expect(screen.getByRole("button", { name: "Appearance settings" })).toHaveProperty("disabled", false);
    const button = screen.getByRole("button", { name: "Devices settings" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Menu" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    expect((await screen.findByRole("menuitem", { name: "Devices settings" })).getAttribute("aria-disabled")).toBe("true");
    expect(hidden.inspection.navigateCalls).toEqual([]);
  });

  it("archives the thread in view through bb's own Archive flow", async () => {
    const slot = await renderRail({ context: { threadId: "current" }, stored: layout([ARCHIVE]) });
    fireEvent.click(screen.getByRole("button", { name: "Archive thread" }));
    expect(slot.inspection.experimental_threadRequestCalls).toEqual([{ method: "requestArchive", threadIds: ["current"] }]);
  });

  it("archives from a menu item too", async () => {
    const slot = await renderRail({
      context: { threadId: "current" },
      stored: layout([{ id: "m", label: "Menu", icon: "MoreHorizontal", action: { kind: "menu", items: [ARCHIVE] } }]),
    });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Menu" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive thread" }));
    expect(slot.inspection.experimental_threadRequestCalls).toEqual([{ method: "requestArchive", threadIds: ["current"] }]);
  });

  it("greys Archive thread out where no thread is open", async () => {
    const slot = await renderRail({ context: { threadId: null }, stored: layout([ARCHIVE]) });
    const button = screen.getByRole("button", { name: "Archive thread" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    expect(slot.inspection.experimental_threadRequestCalls).toEqual([]);
  });

  it("hands a thread action only the open thread's id, even for a thread bb's sidebar list lacks", async () => {
    const run = vi.fn(async () => {});
    const seen: unknown[] = [];
    await renderRail({
      context: { threadId: "side-chat" },
      sidebarThreads: { threads: [] },
      threadActions: (thread) => {
        seen.push(thread);
        return pinAction(run);
      },
      stored: layout([PIN]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(run).toHaveBeenCalledOnce();
    expect(seen).toContainEqual({ id: "side-chat" });
  });

  describe("on a bb before 0.51", () => {
    beforeEach(() => {
      bb.before051 = true;
    });

    it("greys out Settings and Archive thread buttons, and their menu items, and runs nothing", async () => {
      const slot = await renderRail({
        context: { threadId: "current" },
        stored: layout([SETTINGS, ARCHIVE, { id: "m", label: "Menu", icon: "MoreHorizontal", action: { kind: "menu", items: [OWN_SETTINGS, ARCHIVE] } }]),
      });
      for (const name of ["Appearance settings", "Archive thread"]) {
        const button = screen.getByRole("button", { name });
        expect(button).toHaveProperty("disabled", true);
        fireEvent.click(button);
      }
      fireEvent.pointerDown(screen.getByRole("button", { name: "Menu" }), { button: 0, ctrlKey: false });
      fireEvent.click(screen.getByRole("button", { name: "Menu" }));
      for (const name of ["Duo Rail Plus settings", "Archive thread"]) {
        expect((await screen.findByRole("menuitem", { name })).getAttribute("aria-disabled")).toBe("true");
      }
      expect(slot.inspection.navigateCalls).toEqual([]);
      expect(slot.inspection.experimental_threadRequestCalls).toEqual([]);
    });

    it("hands a thread action the open thread's sidebar row, and greys it out for a thread the list lacks", async () => {
      const run = vi.fn(async () => {});
      const seen: unknown[] = [];
      await renderRail({
        context: { threadId: "current" },
        sidebarThreads: { threads: [PIN_TARGET_THREAD] },
        threadActions: (thread) => {
          seen.push(thread);
          return pinAction(run);
        },
        stored: layout([PIN]),
      });
      fireEvent.click(screen.getByRole("button", { name: "Pin" }));
      expect(run).toHaveBeenCalledOnce();
      expect(seen).toContainEqual(expect.objectContaining({ id: "current", projectId: "p1", pinnedAt: null, environment: { id: "env1", path: "/work/acme" } }));
      cleanup();
      await renderRail({ context: { threadId: "side-chat" }, sidebarThreads: { threads: [PIN_TARGET_THREAD] }, threadActions: () => pinAction(run), stored: layout([PIN]) });
      expect(screen.getByRole("button", { name: "Pin" })).toHaveProperty("disabled", true);
    });
  });
});

describe("the debug numbers", () => {
  const setInnerWidth = (width: number) => Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  afterEach(() => setInnerWidth(1024));

  it("are off by default", async () => {
    await renderRail();
    expect(screen.getByTestId("duo-rail")).toBeTruthy();
    expect(screen.queryByTestId("duo-rail-debug")).toBeNull();
  });

  it("show above the rail's top button when turned on, with the display and the camera gap in use", async () => {
    await renderRail({ settings: { cameraClearance: 220, showDebugNumbers: true } });
    const readout = screen.getByTestId("duo-rail-debug");
    const rail = screen.getByTestId("duo-rail");
    // In the strip-wide rail, above its column and out of its flow, so no button moves.
    expect(readout.parentElement).toBe(rail);
    expect(rail.style.width).toBe("84px");
    expect(readout.style.position).toBe("absolute");
    expect(readout.style.bottom).toBe("100%");
    expect(readout.style.left).toBe("0px");
    expect(readout.style.right).toBe("0px");
    // Wraps rather than cuts a value.
    expect(readout.style.whiteSpace).toBe("normal");
    expect(readout.style.overflowWrap).toBe("anywhere");
    expect(readout.style.pointerEvents).toBe("none");
    expect(readout.textContent).toContain("folded");
    expect(readout.textContent).toContain("gap 220");
    expect(readout.textContent).toContain(`win ${window.innerWidth}×${window.innerHeight}`);
  });

  it("follow a change that fires no event, on the half-second timer", async () => {
    await renderRail({ settings: { showDebugNumbers: true } });
    setInnerWidth(466);
    await vi.waitFor(() => expect(screen.getByTestId("duo-rail-debug").textContent).toContain(`win 466×${window.innerHeight}`), { timeout: 1500 });
  });

  it("are gone when Show debug numbers is off", async () => {
    await renderRail({ settings: { showDebugNumbers: false } });
    expect(screen.getByTestId("duo-rail")).toBeTruthy();
    expect(screen.queryByTestId("duo-rail-debug")).toBeNull();
  });

  it("are not drawn where the rail is not", async () => {
    viewport.current = { insets: { top: 0, right: 0, bottom: 0, left: 0 }, height: 678 };
    await renderRail({ settings: { showDebugNumbers: true } });
    expect(screen.queryByTestId("duo-rail-debug")).toBeNull();
  });
});

describe("sidebar pages", () => {
  it("opens a sidebar page through bb's sidebar footer, as a button and as a menu item", async () => {
    const terminals: RailButton = { id: "t", label: "Terminals", icon: "Terminal", action: { kind: "openSidebarPage", pageId: "terminals/terminals" } };
    const more: RailButton = { id: "m", label: "More", icon: "MoreHorizontal", action: { kind: "menu", items: [{ id: "s", label: "Skills", icon: "PanelLeft", action: { kind: "openSidebarPage", pageId: "__bb__/skills" } }] } };
    await renderRail({ stored: layout([terminals, more]) });
    fireEvent.click(screen.getByRole("button", { name: "Terminals" }));
    const first = await drawFooterDisclosure();
    await vi.waitFor(() => expect(first.slot.sidebarNavigationCalls).toEqual([{ method: "activate", itemId: "terminals/terminals", target: "current" }]));
    expect(first.dismiss).toHaveBeenCalledOnce();
    first.slot.unmount();

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByText("Skills"));
    const second = await drawFooterDisclosure();
    await vi.waitFor(() => expect(second.slot.sidebarNavigationCalls).toEqual([{ method: "activate", itemId: "__bb__/skills", target: "current" }]));
  });

  it("does not open a page whose press was abandoned when the owner closed the footer item while it loaded", async () => {
    const error = vi.spyOn(toast, "error");
    await renderRail({ stored: layout([{ id: "t", label: "Terminals", icon: "Terminal", action: { kind: "openSidebarPage", pageId: "terminals/terminals" } }]) });
    fireEvent.click(screen.getByRole("button", { name: "Terminals" }));
    const loading = await drawFooterDisclosure(SIDEBAR_PAGES.map((page) => (page.pluginId === null ? page : { ...page, isLoading: true })));
    // The owner closes the item (Escape, or its toggle) before Terminals has loaded.
    loading.slot.unmount();
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Reopened with Terminals ready, before the 2 s deadline: it shows its text and opens nothing.
    const ready = await drawFooterDisclosure();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ready.slot.getByTestId("duo-rail-sidebar-pages")).toBeTruthy();
    expect(ready.slot.sidebarNavigationCalls).toEqual([]);
    expect(ready.dismiss).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("says plainly, when pressed, that a button's sidebar page is gone", async () => {
    const error = vi.spyOn(toast, "error");
    await renderRail({ stored: layout([{ id: "t", label: "Terminals", icon: "Terminal", action: { kind: "openSidebarPage", pageId: "terminals/terminals" } }]) });
    fireEvent.click(screen.getByRole("button", { name: "Terminals" }));
    const { slot } = await drawFooterDisclosure(SIDEBAR_PAGES.filter((page) => page.pluginId === null));
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Terminals: that page is no longer in bb's sidebar", expect.objectContaining({ description: expect.stringContaining("removed") })));
    expect(slot.sidebarNavigationCalls).toEqual([]);
  });
});

describe("the sidebar-footer item", () => {
  it("is a disclosure named Duo Rail Plus, which says what it is for when the owner opens it", async () => {
    const { slot, dismiss } = await drawFooterDisclosure();
    expect(slot.getByTestId("duo-rail-sidebar-pages").textContent).toMatch(/hide it from the footer; the buttons keep working/);
    expect(dismiss).not.toHaveBeenCalled();
    const app = await loadPluginApp(() => import("../app"));
    expect(app.experimentalSidebarFooterItems.map((item) => ({ id: item.id, label: item.label, kind: item.kind }))).toEqual([{ id: "sidebar-pages", label: "Duo Rail Plus", kind: "disclosure" }]);
  });
});

it.each([undefined, 650])("holds Back for the configured time (%s) and preserves the next tap", async longHoldMs => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  await renderRail({settings:{holdBackSidebar:true, foldedUsage:"below", ...(longHoldMs ? {longHoldMs} : {})}});
  const trigger = document.createElement("button");
  trigger.dataset.sidebar = "trigger";
  const open = vi.fn();
  trigger.onclick = open;
  document.body.append(trigger);
  const button = screen.getByRole("button", {name:"Back"});
  vi.useFakeTimers();
  try {
    const down = () => fireEvent.pointerDown(button,{isPrimary:true,button:0,clientX:40,clientY:10});
    down();
    fireEvent.pointerCancel(button);
    vi.advanceTimersByTime(600);
    expect(open).not.toHaveBeenCalled();
    down();
    vi.advanceTimersByTime((longHoldMs ?? 250) - 1);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    fireEvent.pointerUp(button);
    fireEvent.click(button,{detail:1});
    expect(open).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
    down();
    fireEvent.pointerUp(button);
    fireEvent.click(button,{detail:1});
    expect(back).toHaveBeenCalledOnce();
  } finally {
    trigger.remove();
    vi.useRealTimers();
  }
});

it("blocks selection through a Back hold until release over the shifted panel", async () => {
  await renderRail({settings:{holdBackSidebar:true}});
  const button = screen.getByRole("button", {name:"Back"});
  const panel = document.createElement("div");
  document.body.append(panel);
  const canSelect = () => panel.dispatchEvent(new Event("selectstart", {bubbles:true, cancelable:true}));
  vi.useFakeTimers();
  try {
    for (const end of ["release", "cancel", "blur"]) {
      expect(fireEvent.pointerDown(button, {pointerId:7, isPrimary:true, button:0})).toBe(false);
      expect(canSelect()).toBe(false);
      expect(getComputedStyle(panel).userSelect).toBe("none");
      vi.advanceTimersByTime(250);
      fireEvent.pointerLeave(button);
      expect(canSelect()).toBe(false);
      expect(fireEvent.contextMenu(panel)).toBe(false);
      if (end === "release") fireEvent.pointerUp(panel, {pointerId:7});
      else if (end === "cancel") fireEvent.pointerCancel(panel, {pointerId:7});
      else fireEvent.blur(window);
      expect(canSelect()).toBe(true);
      expect(getComputedStyle(panel).userSelect).not.toBe("none");
      expect(fireEvent.contextMenu(panel)).toBe(true);
    }
  } finally {
    panel.remove();
    vi.useRealTimers();
  }
});

it("adds Expand to the saved layout in button mode only when missing", async () => {
  const stored = layout(DEFAULT_BUTTONS.filter(button => button.action.kind !== "expand"));
  await renderRail({stored, settings:{mode:"manual"}});
  expect(screen.getAllByRole("button",{name:"Expand"})).toHaveLength(1);
  cleanup();
  await renderRail({stored, settings:{mode:"off"}});
  expect(screen.queryByRole("button",{name:"Expand"})).toBeNull();
});

it.each([false,true])("keeps chat expanded through keyboard resize and restores from the composer (always show Expand %s)", async always => {
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  const composer = app.composerCustomizations.find(c => c.id === "duo-rail-restore")!;
  expect(composer.scopes).toEqual(["thread", "new-thread"]);
  vi.stubGlobal("innerWidth", 461);
  vi.stubGlobal("innerHeight", 678);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const styles = document.createElement("style");
  styles.textContent = 'div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }';
  document.head.append(styles);
  const controller = new AbortController();
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  const input = document.body.appendChild(document.createElement("textarea"));
  const resize = async (height:number) => {
    vi.stubGlobal("innerHeight",height);
    await act(async () => {
      fireEvent.resize(window);
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
  };
  try {
    await renderRail();
    const Restore = composer.banners![0].component;
    await renderSlot({component: () => <div>
      <div data-testid="arrow-row">
        <button data-prompt-jump-button="">Up</button>
        <button aria-label="Scroll to latest event">Down</button>
      </div>
      <div data-app-composer="" data-testid="composer"><Restore /></div>
    </div>}, {}, {settings:always ? {showExpandByArrows:true} : {}});
    const shell = screen.getByTestId("composer");
    shell.getBoundingClientRect = () => new DOMRect(16, window.innerHeight - 274, 429, 274);
    expect(screen.queryByRole("button", {name:"Restore side rail"})).toBeNull();
    const shortcut = screen.queryByRole("button", {name:"Expand chat"});
    const railExpand = screen.getByRole("button", {name:"Expand"});
    if (always) {
      expect(shortcut?.parentElement).toBe(screen.getByTestId("arrow-row"));
      input.focus();
      await resize(374);
      expect(screen.getByRole("button", {name:"Expand chat"})).toBe(shortcut);
      await verifySwitcherHold(shortcut!);
    } else expect(shortcut).toBeNull();
    fireEvent.click(shortcut ?? railExpand);
    input.focus();
    styles.remove();
    await resize(360);
    expect(document.querySelector(".bb-duo-cap")).toBeNull();
    expect(document.documentElement.dataset.bbDuoRailExpanded).toBe("right");
    expect(screen.queryByTestId("duo-rail")).toBeNull();
    const restore = screen.getByRole("button", {name:"Restore side rail"});
    expect(restore.parentElement).toBe(screen.getByTestId("arrow-row"));
    expect(getComputedStyle(restore).marginTop).toBe("-42px");
    expect(getComputedStyle(screen.getByTestId("arrow-row")).columnGap).toBe("12px");
    expect(getComputedStyle(screen.getByTestId("arrow-row")).top).toBe("7px");
    expect(restore.hasAttribute("data-duo-restore-visible")).toBe(true);
    await verifySwitcherHold(restore);
    expect(document.documentElement.dataset.bbDuoRailExpanded).toBe("right");
    document.head.append(styles);
    await resize(678);
    expect(document.querySelector(".bb-duo-cap")).toBeNull();
    const dock = screen.getByTestId("duo-rail-toggle");
    expect(getComputedStyle(dock).visibility).toBe("hidden");
    await act(async () => { screen.getByTestId("arrow-row").remove(); });
    expect(shell.contains(screen.getByRole("button", {name:"Restore side rail"}))).toBe(true);
    expect(document.documentElement.dataset.bbDuoRailExpanded).toBe("right");
    fireEvent.click(screen.getByRole("button", {name:"Restore side rail"}));
    expect(screen.getByRole("button", {name:"Expand"})).toBeTruthy();
    expect(screen.queryByRole("button", {name:"Expand chat"})).toBeNull();
  } finally {
    controller.abort();
    act(() => { dispose?.(); });
    input.remove();
    styles.remove();
    vi.unstubAllGlobals();
  }
});

it.each([false,true])("keeps Restore and its picker reachable after native expansion (unfolded dock %s)", async dock => {
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  const verticalBar = {edge:dock ? "trailing" : "leading", behavior:"automatic"};
  vi.stubGlobal("innerWidth", dock ? 951 : 461);
  const sidebar = document.createElement("div");
  const settings = sidebar.appendChild(document.createElement("button"));
  if (dock) {
    sidebar.dataset.sidebar = "sidebar";
    settings.setAttribute("aria-label","Settings");
    settings.getBoundingClientRect = () => new DOMRect(6,400,36,36);
    document.body.append(sidebar);
    Object.defineProperty(document,"elementFromPoint",{configurable:true,value:()=>settings});
  }
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("bb", {native:{railExpansion:true, request:vi.fn(async () => null), windowLayout:{verticalBar, occlusions:[]}}});
  const styles = document.createElement("style");
  styles.textContent = `div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-${dock ? "right":"left"}: 82px !important }`;
  document.head.append(styles);
  const controller = new AbortController();
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  try {
    await renderRail({context:{threadId:"current"}});
    fireEvent.click(screen.getByRole("button", {name:"Expand"}));
    verticalBar.behavior = "disabled";
    verticalBar.edge = "none";
    styles.remove();
    await act(async () => {
      fireEvent.resize(window);
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    const restore = screen.getByRole("button", {name:"Restore side rail"});
    const left = parseFloat(restore.parentElement!.style.left);
    if (dock) {
      expect(left).toBeLessThan(24);
      restore.getBoundingClientRect = () => new DOMRect(left,350,36,36);
      await verifySwitcherHold(restore, () => {
        const popup = screen.getByRole("listbox");
        expect(popup.style.width).toBe("332px");
        expect(parseFloat(popup.style.left)).toBeGreaterThan(left + 36);
      });
    } else expect(left).toBe(38);
  } finally {
    sidebar.remove();
    if (dock) Reflect.deleteProperty(document,"elementFromPoint");
    controller.abort();
    act(() => { dispose?.(); });
    styles.remove();
    vi.unstubAllGlobals();
  }
});

it.each(["left", "right"] as const)("places Restore at the bottom right of the %s rail", async side => {
  viewport.current.insets = { ...DUO, left: side === "left" ? 84 : 0, right: side === "right" ? 84 : 0 };
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("bb", {native:{windowLayout:{
    verticalBar:{edge:side === "right" ? "trailing" : "leading", behavior:"automatic"},
    occlusions:[{x:side === "right" ? window.innerWidth - 70 : 22, y:10, width:48, height:230}],
  }}});
  const controller = new AbortController();
  const trigger = document.createElement("button");
  trigger.dataset.sidebar = "trigger";
  trigger.onclick = () => trigger.toggleAttribute("aria-expanded");
  document.body.append(trigger);
  const styles = document.createElement("style");
  styles.textContent = `div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-${side}: 84px !important; padding-bottom: 34px !important }`;
  document.head.append(styles);
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  try {
    await renderRail({context:{threadId:"current"}, settings:{mode:"manual", foldedUsage:"below", cameraClearance:175}, stored: layout([
      DEFAULT_BUTTONS[0],
      {id:"side", label:"Sidebar", icon:"PanelLeft", action:{kind:"toggleSidebar"}},
      {id:"expand", label:"Expand", icon:"Maximize2", action:{kind:"expand"}},
    ])});
    const button = (name:string) => screen.getByRole("button", {name});
    expect(button("Expand").className).toBe(button("Back").className);
    expect(button("Sidebar").className).toBe(button("Back").className);
    fireEvent.click(button("Sidebar"));
    expect(trigger.hasAttribute("aria-expanded")).toBe(true);
    fireEvent.click(button("Sidebar"));
    expect(trigger.hasAttribute("aria-expanded")).toBe(false);
    fireEvent.click(button("Expand"));
    expect(document.documentElement.dataset.bbDuoRailExpanded).toBe(side);
    const restore = button("Restore side rail");
    await verifySwitcherHold(restore);
    expect(parseFloat(restore.parentElement!.style.left) + 36).toBe((side === "right" ? window.innerWidth : 84) - 8);
    expect(parseFloat(restore.parentElement!.style.top) + 36).toBe(window.innerHeight - 34 - 8);
    expect(getComputedStyle(button("Restore side rail")).boxShadow).toBe("none");
    fireEvent.click(button("Restore side rail"));
    expect(button("Expand")).toBeTruthy();
    expect(screen.getByTestId("duo-rail").style.top).toBe("252px");
    expect(screen.queryByRole("button", {name:"Restore side rail"})).toBeNull();
    // A prior Restore must not block an explicit switch to full width.
    const bridge = app.appOverlays.find(o => o.id === "duo-rail-settings")!;
    await renderSlot(bridge, {}, {settings:{mode:"auto"}});
    expect(document.documentElement.dataset.bbDuoRailExpanded).toBe(side);
    await renderSlot(bridge, {}, {settings:{mode:"manual"}});
    expect(button("Expand")).toBeTruthy();
    await renderSlot(bridge, {}, {settings:{mode:"off"}});
  } finally {
    controller.abort();
    act(() => { dispose?.(); });
    styles.remove();
    vi.unstubAllGlobals();
    trigger.remove();
  }
});

it.each([true, false])("hides only weekly usage during typing (folded %s)", async compact => {
  setCompact(compact);
  for (const keyboardUp of [false, true, false]) {
    viewport.current = { insets: compact ? DUO : UNFOLDED, height: 678, visibleBottom: keyboardUp ? 370 : 678, keyboardUp };
    await renderRail();
    expect(!!screen.queryByTestId("weekly-usage")).toBe(!keyboardUp);
    for (const name of ["Back", "New thread", "Expand", "More"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    if (keyboardUp) expect(screen.getByTestId("duo-rail").style.bottom).toBe("316px");
    cleanup();
  }
});

it.each(["above", "below"])("fits four buttons without a scroll indicator on the folded keyboard viewport (%s)", async foldedUsage => {
  viewport.current = { insets: DUO, height: 374, keyboardUp: true };
  await renderRail({settings:{scrollLane:true, foldedUsage}});
  const rail = screen.getByTestId("duo-rail");
  expect(rail.style.overflowY).toBe("");
  const buttons = screen.getAllByRole("button");
  expect(buttons).toHaveLength(4);
  expect(buttons.reduce((sum, b) => sum + parseFloat(b.style.height), 3 * parseFloat(rail.style.gap))).toBeLessThanOrEqual(374 - 175 - 8);
  expect(screen.getByTestId("duo-rail-scroll-lane").style.width).toBe("84px");
  for (const part of ["track", "thumb"]) {
    expect(screen.getByTestId("duo-rail-scroll-" + part).style.visibility).toBe("hidden");
  }
});

it("shows whole targets when the keyboard leaves less than four tap targets", async () => {
  viewport.current = { insets: DUO, height: 336, keyboardUp: true };
  await renderRail();
  const rail = screen.getByTestId("duo-rail");
  expect(rail.style.overflowY).toBe("auto");
  expect(rail.style.maxHeight).toBe("132px");
  Object.defineProperties(rail, {scrollHeight:{value:176},clientHeight:{value:132}});
  const expand = screen.getByRole("button", { name: "Expand" });
  const pointer = {button:0,isPrimary:true,pointerId:7,pointerType:"touch"};
  fireEvent.pointerDown(expand,{...pointer,clientY:100});
  fireEvent.pointerMove(expand,{...pointer,clientY:60});
  expect(rail.scrollTop).toBe(40);
  fireEvent.pointerUp(expand,pointer);
  expect(rail.style.scrollSnapType).toBe("y mandatory");
  expect(screen.getByRole("button", { name: "More" }).style.flexShrink).toBe("0");
});

it("pins the button column above the usage stack during keyboard transitions", async () => {
  for (const height of [678, 420, 678]) {
    viewport.current.height = height;
    await renderRail({settings:{foldedUsage:"below"}});
    const column = screen.getByTestId("duo-rail");
    expect(column.style.top).toBe("175px");
    expect(column.style.bottom).toBe("");
    cleanup();
  }
});

it.each(["right", "left"] as const)("centers shortcuts on the %s usage column", async (side) => {
  viewport.current.insets = { ...DUO, left: side === "left" ? 84 : 0, right: side === "right" ? 84 : 0 };
  await renderRail({ settings: { foldedUsage: "below" } });
  const style = screen.getByTestId("duo-rail").style;
  expect(style.boxSizing).toBe("border-box");
  expect(style[side === "right" ? "paddingRight" : "paddingLeft"]).toBe("12px");
});

it("leaves the Settings scrollbar alone while keeping the drag lane", async () => {
  await renderRail({context:{threadId:null}, settings:{scrollLane:true}});
  expect(screen.getByTestId("duo-rail-scroll-lane").style.pointerEvents).toBe("auto");
  for (const part of ["track","thumb"]) {
    expect(screen.getByTestId("duo-rail-scroll-" + part).style.visibility).toBe("hidden");
  }
});

it.each(["right", "left"] as const)("keeps the track and thumb on the left edge of the %s rail", async side => {
  viewport.current.insets = { ...DUO, left: side === "left" ? 84 : 0, right: side === "right" ? 84 : 0 };
  await renderRail({ context:{threadId:"current"}, settings: { scrollLane:true, foldedUsage:"above" } });
  for (const part of ["track", "thumb"]) {
    const marker = screen.getByTestId("duo-rail-scroll-" + part);
    expect(marker.style.left).toBe("4px");
    expect(marker.style.visibility).toBe("visible");
  }
});

async function verifySwitcherHold(button: HTMLElement, check?: () => void) {
  const pointer = {button:0,isPrimary:true,pointerId:77,pointerType:"touch"};
  vi.useFakeTimers();
  try {
    fireEvent.pointerDown(button,pointer);
    act(() => vi.advanceTimersByTime(250));
    expect(screen.getByRole("listbox")).toBeTruthy();
    check?.();
    fireEvent.pointerUp(button,pointer);
    fireEvent.click(button,{detail:1});
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(button.isConnected).toBe(true);
  } finally { vi.useRealTimers(); }
}

it("keeps the floating Restore off a composer that has pushed the arrow row off screen", async () => {
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  const composer = app.composerCustomizations.find(c => c.id === "duo-rail-restore")!;
  vi.stubGlobal("innerWidth", 461);
  vi.stubGlobal("innerHeight", 678);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  let report: (visible:boolean) => void = () => {};
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: {isIntersecting:boolean}[]) => void) { report = isIntersecting => callback([{isIntersecting}]); }
    observe() {} disconnect() {}
  });
  const styles = document.createElement("style");
  styles.textContent = 'div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }';
  document.head.append(styles);
  const controller = new AbortController();
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  try {
    await renderRail();
    const Restore = composer.banners![0].component;
    await renderSlot({component: () => <div>
      <div><button aria-label="Scroll to latest event">Down</button></div>
      <div data-app-composer=""><Restore /><textarea data-testid="draft" /></div>
    </div>}, {}, {});
    fireEvent.click(screen.getByRole("button", {name:"Expand"}));
    const dock = screen.getByTestId("duo-rail-toggle");
    const shown = () => getComputedStyle(dock).visibility !== "hidden";
    expect(shown()).toBe(false);
    screen.getByTestId("draft").focus();
    act(() => report(false));
    expect(shown()).toBe(false);
    screen.getByTestId("draft").blur();
    expect(shown()).toBe(true);
  } finally {
    controller.abort();
    act(() => { dispose?.(); });
    styles.remove();
    vi.unstubAllGlobals();
  }
});

it("stays expanded while the keyboard closes, and still drops a rail that is really gone", async () => {
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  vi.stubGlobal("innerWidth", 461);
  vi.stubGlobal("innerHeight", 678);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const styles = document.createElement("style");
  styles.textContent = 'div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }';
  document.head.append(styles);
  const controller = new AbortController();
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  const input = document.body.appendChild(document.createElement("textarea"));
  const root = document.documentElement;
  const settle = () => act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  const resize = async (height:number) => {
    vi.stubGlobal("innerHeight",height);
    fireEvent.resize(window);
    await settle();
  };
  try {
    await renderRail();
    fireEvent.click(screen.getByRole("button", {name:"Expand"}));
    const seen: unknown[] = [];
    const step = () => seen.push(root.dataset.bbDuoRailExpanded);
    // The keyboard opens in steps, so the last upright size is not the full one.
    input.focus();
    for (const height of [600, 500, 360]) { await resize(height); step(); }
    styles.remove();
    // Focus goes first, then the window grows, then the side inset returns.
    input.blur();
    await settle(); step();
    for (const height of [360, 440, 560, 678]) { await resize(height); step(); }
    document.head.append(styles);
    await resize(678); step();
    expect(seen).toEqual(seen.map(() => "right"));

    styles.remove();
    await resize(678);
    await vi.waitFor(() => expect(root.dataset.bbDuoRailExpanded).toBeUndefined());
  } finally {
    controller.abort();
    act(() => { dispose?.(); });
    input.remove();
    styles.remove();
    vi.unstubAllGlobals();
  }
});

it.each([undefined,true,false])("shows the dot on in-chat Expand and Restore independently of the rail button (setting %s)", async setting => {
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  const composer = app.composerCustomizations.find(c => c.id === "duo-rail-restore")!;
  const styles = document.createElement("style");
  styles.textContent = 'div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }';
  document.head.append(styles);
  const controller = new AbortController();
  vi.stubGlobal("innerWidth", 461);
  vi.stubGlobal("innerHeight", 678);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  try {
    const options = {sidebarThreads:{threads:[{...(PIN_TARGET_THREAD as object),id:"other",
      isUnread:true, isHidden:false, isArchived:false} as typeof PIN_TARGET_THREAD]}};
    await renderRail(options);
    const Restore = composer.banners![0].component;
    await renderSlot({component: () => <div>
      <div><button aria-label="Scroll to latest event">Down</button></div>
      <div data-app-composer=""><Restore /></div>
    </div>}, {}, {...options, settings:{showExpandByArrows:true, ...(setting === undefined ? {} : {showChatExpandStatus:setting})}});
    const dot = (name:string) => screen.getByRole("button",{name}).querySelector("[data-thread-status]")?.getAttribute("data-thread-status");
    const expected = setting === false ? undefined : "Unread";
    expect(dot("Expand chat")).toBe(expected);
    expect(dot("Expand")).toBeUndefined();
    fireEvent.click(screen.getByRole("button",{name:"Expand chat"}));
    expect(dot("Restore side rail")).toBe(expected);
    fireEvent.click(screen.getByRole("button",{name:"Restore side rail"}));
  } finally {
    controller.abort();
    act(() => { dispose?.(); });
    styles.remove();
    vi.unstubAllGlobals();
  }
});

it("shows the thread dot only on More by default", async () => {
  await renderRail({sidebarThreads:{threads:[{...(PIN_TARGET_THREAD as object),id:"other",
    isUnread:true, isHidden:false, isArchived:false} as typeof PIN_TARGET_THREAD]}});
  const dotted = Array.from(document.querySelectorAll("[data-thread-status]")).map(dot => dot.closest("button"));
  expect(dotted).toEqual([screen.getByRole("button",{name:"More"})]);
});

it("defaults Expand to the switcher and prioritizes needs-you dots with per-button overrides", async () => {
  const threads = [true,false].map((pending,i) => ({...(PIN_TARGET_THREAD as object),id:"other-"+i,
    isUnread:true, hasPendingInteraction:pending, isHidden:false, isArchived:false} as typeof PIN_TARGET_THREAD));
  await renderRail({sidebarThreads:{threads}, stored:layout([
    {...DEFAULT_BUTTONS[0],holdAction:"none",showStatus:true},
    {...DEFAULT_BUTTONS[1],showStatus:false}, {...DEFAULT_BUTTONS[2],showStatus:true},
  ])});
  const dot = (name:string) => screen.getByRole("button",{name}).querySelector("[data-thread-status]");
  expect(dot("Back")?.getAttribute("data-thread-status")).toBe("Needs you");
  expect(dot("New thread")).toBeNull();
  expect(dot("Expand")?.getAttribute("data-thread-status")).toBe("Needs you");
  await verifySwitcherHold(screen.getByRole("button",{name:"Expand"}));
});

it.each([true, false])("selects by holding More and dragging without reopening the menu (compact %s)", async compact => {
  setCompact(compact);
  const longHoldMs = compact ? undefined : 650;
  const slot = await renderRail({ settings:longHoldMs ? {longHoldMs} : {}, sidebarThreads:{threads:[PIN_TARGET_THREAD, {...(PIN_TARGET_THREAD as object), id:"next",displayTitle:"Next",latestAttentionAt:4} as never]} });
  const more = screen.getByRole("button",{name:"More"});
  const pointer = {button:0,isPrimary:true,pointerId:77,pointerType:"touch",clientX:400,clientY:350};
  vi.useFakeTimers();
  try {
    const hold = () => {
      fireEvent.pointerDown(more,pointer);
      act(() => vi.advanceTimersByTime((longHoldMs ?? 250) - 1));
      expect(screen.queryByRole("listbox")).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      return screen.getByRole("option",{name:"Next"});
    };
    hold();
    fireEvent.pointerCancel(more,pointer);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(slot.inspection.navigateCalls).toHaveLength(0);
    const row = hold();
    row.getBoundingClientRect = () => new DOMRect(60,300,320,46);
    const drag = {...pointer,clientX:180,clientY:320};
    fireEvent.pointerMove(more,drag);
    expect(row.getAttribute("aria-selected")).toBe("true");
    fireEvent.pointerUp(more,drag);
    fireEvent.click(more,{detail:1});
    expect(slot.inspection.navigateCalls).toEqual([expect.objectContaining({method:"toThread", threadId:"next"})]);
    expect(screen.queryByText("Next")).toBeNull();
  } finally { vi.useRealTimers(); }
});

it.each([true, false])("dismisses the composer keyboard on a quick More tap (compact %s)", async compact => {
  setCompact(compact);
  const slot = await renderRail();
  const composer = document.body.appendChild(document.createElement("textarea"));
  try {
    composer.focus();
    const blur = vi.spyOn(composer, "blur");
    const more = screen.getByRole("button",{name:"More"});
    const pointer = {button:0, isPrimary:true, pointerId:11, pointerType:"touch"};
    fireEvent.pointerDown(more,pointer);
    fireEvent.pointerUp(more,pointer);
    fireEvent.click(more,{detail:1});
    expect(blur).toHaveBeenCalled();
    expect(await screen.findByText("Recent threads")).toBeTruthy();
    fireEvent.click(await screen.findByText("Duo Rail Plus settings"));
    expect(slot.inspection.navigateCalls).toEqual([{ method: "experimental_toSettings", target: undefined }]);
  } finally { composer.remove(); }
});

it("sets the hold popup row count independently and labels recent thread states", async () => {
  const threads = [{isUnread:true}, {hasPendingInteraction:true}, {status:"active"}, {}].map((state, i) => ({
    ...(PIN_TARGET_THREAD as object), id:"recent-" + i, displayTitle:"Row " + i, latestAttentionAt:100 - i, ...state,
  } as typeof PIN_TARGET_THREAD));
  await renderRail({settings:{popupRows:3}, sidebarThreads:{threads}});
  const more = screen.getByRole("button", { name:"More" });
  const pointer = {button:0,isPrimary:true,pointerId:77,pointerType:"touch"};
  vi.useFakeTimers();
  try {
    fireEvent.pointerDown(more,pointer);
    act(() => vi.advanceTimersByTime(250));
    expect(screen.getAllByRole("option").map(row => row.textContent)).toEqual(["Row 1Needs you","Row 0Unread","Row 2Working"]);
    fireEvent.pointerCancel(more,pointer);
  } finally { vi.useRealTimers(); }
  fireEvent.pointerDown(more,pointer);
  fireEvent.pointerUp(more,pointer);
  fireEvent.click(more,{detail:1});
  expect(await screen.findByText("Row 3")).toBeTruthy();
  for (const label of ["Unread","Needs you","Working"]) expect(screen.getByText(label)).toBeTruthy();
});

it("scrolls while held at either edge of More and selects the visible row on release", async () => {
  const threads = Array.from({ length: 8 }, (_, i) => ({
    ...(PIN_TARGET_THREAD as object), id: "recent-" + i, displayTitle: "Row " + i, latestAttentionAt: 100 - i,
  } as typeof PIN_TARGET_THREAD));
  const slot = await renderRail({ sidebarThreads: { threads } });
  const more = screen.getByRole("button", { name: "More" });
  const pointer = { button: 0, isPrimary: true, pointerId: 77, pointerType: "touch", clientX: 100, clientY: 300 };
  vi.useFakeTimers();
  try {
    fireEvent.pointerDown(more, pointer);
    act(() => vi.advanceTimersByTime(250));
    const rows = () => screen.getAllByRole("option");
    const move = (y: number) => {
      rows().forEach((row, i) => { row.getBoundingClientRect = () => new DOMRect(60, 300 + i * 46, 320, 46); });
      fireEvent.pointerMove(more, { ...pointer, clientY: y });
    };
    expect(rows()).toHaveLength(5);
    move(525);
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByRole("option", { selected: true }).textContent).toContain("Row 6");
    move(302);
    act(() => vi.advanceTimersByTime(350));
    expect(screen.getByRole("option", { selected: true }).textContent).toContain("Row 1");
    move(400);
    act(() => vi.advanceTimersByTime(1000));
    expect(rows()[0]?.textContent).toContain("Row 1");
    fireEvent.pointerUp(more, { ...pointer, clientY: 400 });
    expect(slot.inspection.navigateCalls).toEqual([expect.objectContaining({ method: "toThread", threadId: "recent-3" })]);
    expect(screen.queryByRole("listbox")).toBeNull();
  } finally { vi.useRealTimers(); }
});

it("remembers Expand and Restore after a restart, until Chat layout changes", async () => {
  vi.stubGlobal("innerWidth", 461);
  vi.stubGlobal("innerHeight", 678);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const styles = document.createElement("style");
  styles.textContent = 'div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }';
  document.head.append(styles);
  const expanded = () => document.documentElement.getAttribute("data-bb-duo-rail-expanded");
  // Each start loads the plugin afresh, as a restarted app does.
  const start = async (mode: string | null, check: (bundle: typeof import("../expansion")) => Promise<void> | void) => {
    vi.resetModules();
    const app = await loadPluginApp(() => import("../app"));
    const bundle = await import("../expansion");
    const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
    const controller = new AbortController();
    const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
    const beforeSettings = expanded();
    await renderSlot(app.appOverlays.find(o => o.id === "duo-rail-settings")!, {}, mode === null ? {} : {settings:{mode, textSize:"folded"}});
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    try { await check(bundle); } finally {
      cleanup();
      controller.abort();
      act(() => { dispose?.(); });
    }
    return beforeSettings;
  };
  const restore = async ({ DockRestore }: typeof import("../expansion")) => {
    await renderSlot({component: DockRestore}, {}, {});
    fireEvent.click(screen.getByRole("button", {name:"Restore side rail"}));
  };
  try {
    await start("off", ({ expandChat }) => {
      expect(expanded()).toBeNull();
      act(() => expandChat());
      expect(expanded()).toBe("right");
    });
    // Settings that fail to load (offline) change nothing.
    await start(null, () => expect(expanded()).toBe("right"));
    expect(localStorage.getItem("bb-plugin:duo-rail-plus:text-size")).toBe("folded");
    // Still expanded, and already so before the settings load.
    expect(await start("off", async bundle => {
      expect(expanded()).toBe("right");
      await restore(bundle);
      expect(expanded()).toBeNull();
    })).toBe("right");
    await start("off", () => expect(expanded()).toBeNull());
    // A new Chat layout decides for itself, and its own Restore is remembered too.
    await start("auto", async bundle => {
      expect(expanded()).toBe("right");
      await restore(bundle);
    });
    await start(null, () => expect(expanded()).toBeNull());
    expect(await start("auto", () => expect(expanded()).toBeNull())).toBeNull();
    await start("off", ({ expandChat }) => act(() => expandChat()));
    await start("manual", () => expect(expanded()).toBeNull());
    await start("off", () => expect(expanded()).toBeNull());
  } finally {
    styles.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  ["a plugin page", null, false, false, null, "visible", true],
  ["a plugin page while typing in its search", null, false, false, "search", "hidden", true],
  ["a Settings page with a switch just tapped", null, false, false, "checkbox", "visible", true],
  ["a thread whose composer is hidden", "current", false, false, null, "visible", true],
  ["a new thread", null, true, false, null, "visible", true],
  ["a plugin page typing beside the unfolded sidebar's own slot", null, false, true, "search", "visible", false],
] as const)("keeps Restore in the corner of every page: %s", async (_page, threadId, composer, docked, field, expected, circle) => {
  const app = await loadPluginApp(() => import("../app"));
  const { DockRestore } = await import("../expansion");
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const controller = new AbortController();
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  const Page = () => <>
    {composer && <div data-app-composer="" />}
    {field && <input type={field} data-testid="field" />}
    <div className="bb-duo-toggle" data-testid="dock" data-duo-docked={docked ? "" : undefined}><DockRestore /></div>
  </>;
  try {
    await renderSlot({component: Page}, {}, {context:{threadId}});
    if (field) screen.getByTestId("field").focus();
    const style = getComputedStyle(screen.getByTestId("dock"));
    expect(style.visibility).toBe(expected);
    expect(style.borderTopWidth).toBe(circle ? "1px" : "0px");
  } finally {
    cleanup();
    controller.abort();
    act(() => { dispose?.(); });
    vi.unstubAllGlobals();
  }
});

it("starts the unfolded rings below the status icons with the location arrow showing, and still fits six", async () => {
  setCompact(false);
  vi.stubGlobal("innerWidth", 951);
  // As on the phone: four buttons, and iOS's backdrop around the status icons ending 114pt down.
  viewport.current = { insets: { top: 0, right: 85, bottom: 34, left: 0 }, height: 669 };
  try {
    await renderRail();
    const metrics = JSON.parse(screen.getByTestId("weekly-usage").dataset.metrics!) as UsageRailMetrics;
    const stack = planUsageRailStack(metrics, 6, { ringSize: 43, ringGap: 8 });
    expect(stack?.top).toBeGreaterThanOrEqual(114 + 4);
    expect(stack?.scrollable).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

// Measured on an iPhone Duo with a Clock timer as the Live Activity (get-bb/bb#8277). bb's released iOS app
// does not report these regions yet; this is what the rail does with an app that does.
it.each([
  ["folded", true, { width: 466, height: 678 }, 174, 264.3],
  ["unfolded", false, { width: 951, height: 669 }, 124, 224],
] as const)("moves the %s rings out of a Live Activity's way when the app reports it, and back", async (_display, compact, size, idle, active) => {
  const app = await loadPluginApp(() => import("../app"));
  const script = app.contentScripts.find(s => s.id === "duo-rail-layout")!;
  setCompact(compact);
  vi.stubGlobal("innerWidth", size.width);
  vi.stubGlobal("innerHeight", size.height);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  viewport.current = { insets: { top: 0, right: 84, bottom: 34, left: 0 }, height: size.height };
  const layoutWith = (bottom: number) => ({
    verticalBar: { edge: "trailing", behavior: "automatic" },
    occlusions: [{ x: size.width - 66.3, y: 29.3, width: 37, height: 37 }, { x: size.width - 84, y: 0, width: 84, height: bottom }],
  });
  let notify = (_event: unknown) => {};
  const native = { windowLayout: layoutWith(idle), subscribe: (listener: typeof notify) => { notify = listener; return () => {}; } };
  vi.stubGlobal("bb", { native });
  const styles = document.createElement("style");
  styles.textContent = 'div[data-bb-plugin="duo-rail-plus"][aria-hidden] { padding-right: 84px !important }';
  document.head.append(styles);
  const controller = new AbortController();
  const dispose = await script.mount({signal:controller.signal} as Parameters<typeof script.mount>[0]);
  const ringsTop = () => planUsageRailStack(JSON.parse(screen.getByTestId("weekly-usage").dataset.metrics!) as UsageRailMetrics, 6, { ringSize: 43, ringGap: 8 })!.top;
  const report = async (bottom: number) => {
    native.windowLayout = layoutWith(bottom);
    await act(async () => {
      notify({ type: "window-layout" });
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
  };
  try {
    await renderRail();
    const before = ringsTop();
    expect(before).toBeGreaterThanOrEqual(idle);
    await report(active);
    expect(ringsTop()).toBeGreaterThanOrEqual(active);
    expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual(["Back", "New thread", "Expand", "More"]);
    await report(idle);
    expect(ringsTop()).toBe(before);
    if (!compact) return;
    // Eight buttons fill the folded strip: they shrink while the activity is up instead of disappearing.
    cleanup();
    await renderRail({ stored: layout(Array.from({ length: 8 }, (_, index) => ({ id: `b${index}`, icon: "Plus", label: `B${index}`, action: { kind: "newThread", projectId: null } }))), settings: { mode: "off" } });
    const sizes = () => screen.getAllByRole("button").map(button => button.style.height);
    expect(sizes()).toEqual(Array(8).fill("48px"));
    await report(active);
    expect(sizes()).toEqual(Array(8).fill("44px"));
    await report(idle);
    expect(sizes()).toEqual(Array(8).fill("48px"));
  } finally {
    cleanup();
    controller.abort();
    act(() => { dispose?.(); });
    styles.remove();
    vi.unstubAllGlobals();
  }
});
