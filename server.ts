// duo-rail — the server entry. It defines the two camera-gap settings and keeps the button layout in the
// plugin's own storage, behind the RPCs the rail and the Buttons editor use (shared/contract.ts). The
// rail itself is the app overlay in app.tsx, and the editor a settings section there.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { DEFAULT_HOLD_MS, DEFAULT_POPUP_ROWS, holdDuration, legacyIds, popupRows } from "./shared/plus";
import { defaults, hexColor } from "./pace-colors";
import { z } from "zod";

import { LAYOUT_TAG, rpcContract } from "./shared/contract";
import { DEFAULT_CAMERA_CLEARANCE, DEFAULT_UNFOLDED_CAMERA_CLEARANCE, MAX_CAMERA_CLEARANCE } from "./shared/placement";
import { CAMERA_CLEARANCE_SETTING, DEBUG_SETTING, DEFAULT_SCROLL_LANE, DEFAULT_SHOW_DEBUG, SCROLL_LANE_SETTING, UNFOLDED_CAMERA_CLEARANCE_SETTING } from "./shared/settings";
import { createLayoutStore, LEGACY_LAYOUT_SETTING } from "./server/layout-store";

const clearance = z.number().int().min(0).max(MAX_CAMERA_CLEARANCE);

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    mode: {
      type: "select",
      label: "Chat layout",
      description:
        "Full width hides the rail. Tap Restore to bring it back. Each device remembers Expand or Restore until you change this setting. Custom buttons stay in your layout.",
      options: ["auto", "manual", "off"],
      experimental_optionLabels: {
        auto: "Full-width chat",
        manual: "Rail with Expand button",
        off: "Rail with my buttons",
      },
      default: "off",
    },
    textSize: {
      type: "select",
      label: "Text and icon size",
      description:
        "bb shows larger text and icons folded than unfolded. Choose one size for both displays. Applies only on an iPhone Duo. Pinch Zoom still works on top.",
      options: ["bb", "folded", "unfolded"],
      experimental_optionLabels: {
        bb: "bb default (larger folded)",
        folded: "Folded size on both (larger)",
        unfolded: "Unfolded size on both (smaller)",
      },
      default: "bb",
    },
    showExpandByArrows: {
      type: "boolean",
      label: "Always show Expand beside scroll arrows",
      description: "Add Expand beside the chat scroll arrows while the rail is visible. Restore still appears there in full-width chat.",
      default: false,
    },
    showChatExpandStatus: {
      type: "boolean",
      label: "Show thread status dot on in-chat Expand",
      description: "Show an amber dot on Expand and Restore in the chat when another thread needs you, or green when one is unread. Rail buttons have their own dot setting in Buttons.",
      default: true,
    },
    cameraAreaHeight: {
      type: "number",
      label: "Camera and status bar area height (pt)",
      description:
        "Keeps the floating Restore button clear of the camera on short screens when the app cannot measure it.",
      experimental_schema: z.number().int().min(0).max(400),
      default: 240,
    },
    showUsageRings: {
      type: "boolean",
      label: "Show usage rings in folded and unfolded rails",
      default: true,
    },
    paceGreen: {
      type: "string",
      label: "Pace color · On or under pace (up to 5 points ahead)",
      description: "Ring, meter and graph color. Pick a color or enter a six-digit hex value including #.",
      experimental_schema: hexColor,
      default: defaults.healthy,
    },
    paceYellow: {
      type: "string",
      label: "Pace color · Over 5 through 10 points ahead",
      description: "Ring, meter and graph color. Pick a color or enter a six-digit hex value including #.",
      experimental_schema: hexColor,
      default: defaults.warning,
    },
    paceRed: {
      type: "string",
      label: "Pace color · More than 10 points ahead",
      description: "Ring, meter and graph color. Pick a color or enter a six-digit hex value including #.",
      experimental_schema: hexColor,
      default: defaults.critical,
    },
    sideInset: {
      type: "number",
      label: "Rail-side inset (pt)",
      description:
        "Space kept clear on the rail side while expanded. Leave at 0 to fill the rail. Raise it if the status bar or camera runs down the rail and covers the chat.",
      experimental_schema: z.number().int().min(0).max(120),
      default: 0,
    },
    foldedUsage: { type: "select", label: "Usage indicators · folded", options: ["above", "below", "hidden"], experimental_optionLabels: {above: "Above buttons", below: "Below buttons", hidden: "Hidden"}, default: "above" },
    unfoldedUsage: { type: "select", label: "Usage indicators · unfolded", options: ["above", "below", "hidden"], experimental_optionLabels: {above: "Above buttons", below: "Below buttons", hidden: "Hidden"}, default: "above" },
    buttonSize: { type: "number", label: "Button size (pt)", default: 48, experimental_schema: z.number().int().min(44).max(72) },
    buttonGap: { type: "number", label: "Button spacing (pt)", default: 6, experimental_schema: z.number().int().min(0).max(32) },
    bottomMargin: { type: "number", label: "Bottom margin (pt)", default: 8, experimental_schema: z.number().int().min(0).max(100) },
    ringSize: { type: "number", label: "Ring size (pt)", default: 43, experimental_schema: z.number().int().min(38).max(64) },
    ringGap: { type: "number", label: "Ring spacing (pt)", default: 8, experimental_schema: z.number().int().min(0).max(32) },
    providerOrder: { type: "string", label: "Provider order (IDs)", description: "Use Usage indicators to reorder visually, or enter comma-separated IDs.", default: "" },
    hiddenRings: { type: "string", label: "Hidden indicators (IDs)", description: "Use Usage indicators to choose providers, or enter comma-separated IDs.", default: "" },
    showCountdown: { type: "boolean", label: "Show reset countdowns", default: true },
    popupRows: {
      type: "number",
      label: "Long-hold popup rows",
      description: "Show 1–20 recent threads at a time in the long-press switcher, up to what fits on screen. Hold at either edge to scroll.",
      default: DEFAULT_POPUP_ROWS,
      experimental_schema: popupRows,
    },
    longHoldMs: {
      type: "number",
      label: "Long hold time (ms)",
      description: "Delay for all button long presses. Enter 100 to 2000 milliseconds.",
      default: DEFAULT_HOLD_MS,
      experimental_schema: holdDuration,
    },
    holdBackSidebar: { type: "boolean", label: "Hold Back to show the sidebar", description: "Use the sidebar instead of recent threads for Back buttons with the default long press.", default: false },
    showTicks: { type: "boolean", label: "Show pace marks on rings", default: true },

    [CAMERA_CLEARANCE_SETTING]: {
      type: "number",
      label: "Space for the camera, folded (points)",
      description:
        "On the folded cover screen: how far below the top of the screen the buttons may reach, so they stay clear of the camera and the clock. The buttons stand at the bottom of the strip; when they would reach higher than this, the rail is hidden.",
      default: DEFAULT_CAMERA_CLEARANCE,
      experimental_schema: clearance,
    },
    [UNFOLDED_CAMERA_CLEARANCE_SETTING]: {
      type: "number",
      label: "Space for the camera, unfolded (points)",
      description: "The same on the unfolded display, where the clock and the status icons take less room.",
      default: DEFAULT_UNFOLDED_CAMERA_CLEARANCE,
      experimental_schema: clearance,
    },
    [SCROLL_LANE_SETTING]: {
      type: "boolean",
      label: "Scroll from the strip",
      description:
        "Off unless turned on. Drag a finger in the strip above the buttons, from the top of the screen down, to scroll the thread, with momentum. A faint line marks the lane; a double tap there jumps to the newest message.",
      default: DEFAULT_SCROLL_LANE,
    },
    [DEBUG_SETTING]: {
      type: "boolean",
      label: "Show debug numbers",
      description: "Small text above the top button with the screen's safe-area insets and sizes, updated live. A temporary aid.",
      default: DEFAULT_SHOW_DEBUG,
    },
  });

  const store = createLayoutStore({
    kv: bb.storage.kv,
    readLegacy: async () => (await bb.sdk.plugins.getSettings({ pluginId: bb.pluginId })).values[LEGACY_LAYOUT_SETTING],
    dropLegacy: async () => {
      await bb.sdk.plugins.updateSettings({ pluginId: bb.pluginId, values: { [LEGACY_LAYOUT_SETTING]: null } });
    },
    changed: () => void bb.rpc.experimental_invalidate([LAYOUT_TAG]),
    log: bb.log,
  });

  settings.onChange((next, prev) => {
    if (next.providerOrder !== prev.providerOrder || next.hiddenRings !== prev.hiddenRings)
      void bb.rpc.experimental_invalidate(["rings"]);
  });
  bb.rpc.register(rpcContract, {
    "rings.get": async () => {
      const values = await settings.get();
      return { order: legacyIds(values.providerOrder), hidden: legacyIds(values.hiddenRings) };
    },
    "rings.set": async prefs => {
      await settings.experimental_set({providerOrder:prefs.order.join(","), hiddenRings:prefs.hidden.join(",")});
      return prefs;
    },
    "layout.get": () => store.get(),
    "layout.set": async ({ layout }) => ({ layout: await store.set(layout) }),
  });
}
