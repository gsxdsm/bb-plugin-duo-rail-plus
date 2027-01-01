// The rail: a column of symbol-only buttons standing on the bottom of the iPhone Duo's empty side strip,
// under the camera gap, on the folded and the unfolded display alike. Mounted once per window as an app
// overlay; it draws nothing unless the page has the Duo's insets (see ../shared/placement.ts). Which
// buttons it draws, and what they do, is the owner's layout for the display it is on (../shared/layout.ts).
import {
  experimental_SidebarNavigationIcon as SidebarNavigationIcon,
  experimental_useSidebarThreads,
  experimental_useThreadActions,
  useBbContext,
  useBbNavigate,
  useSdk,
  useSettings,
  type PluginBoundThreadAction,
} from "@get-bb/plugin-sdk/app";
import { Fragment, forwardRef, useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { createPortal } from "react-dom";

import { useButtonHold } from "./thread-scrub";
import { newButton } from "./editor-model";
import { sidebarTrigger } from "./back-hold";
import { expandChat, DockRestore, useExpansion } from "../expansion";
import { DuoUsageRailOverlay } from "../usage-rings";
import { railShift, railOptions } from "../shared/plus";
import { ThreadStatus } from "./thread-status";
import { normalizeClearance, stripSide } from "../shared/placement";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useIsCompactViewport } from "../components/ui/hooks/use-compact-viewport";
import { Icon } from "../components/ui/icon";
import { cn } from "../lib/utils";
import { displayFor, NEW_THREAD_ICON, type MenuItem, type RailButton as RailButtonConfig } from "../shared/layout";
import { laneGeometry, railPlacement, type RailPlacement, type RailSide } from "../shared/placement";
import { CLEARANCE_SETTINGS, DEBUG_SETTING, DEFAULT_CLEARANCES, DEFAULT_SCROLL_LANE, DEFAULT_SHOW_DEBUG, SCROLL_LANE_SETTING } from "../shared/settings";
import { runAction, type ActionDeps } from "./actions";
import { cancelBbRuns, runBbCommand } from "./bb-command";
import { useBbFeatures, useThreadRequests } from "./bb-features";
import { useCovered } from "./covered";
import { DebugReadout } from "./debug";
import { canRun } from "./editor-model";
import { PROBE_STYLE, useViewport } from "./insets";
import { openThreadTarget, type ThreadTarget } from "./open-thread";
import { recentThreads } from "./recent";
import { ScrollLane } from "./scroll-lane";
import { sidebarBridge } from "./sidebar-bridge";
import { useStoredLayout } from "./stored-layout";

/**
 * Above bb's page (30 on compact screens), the compact sidebar drawer's tap-to-close layer (40) and the
 * full-page tool panel a thread's right pane opens as on a compact screen (45), which pads itself out of
 * the strip as the page does; under toasts (49) and dialogs, sheets and menus (50). `useCovered` hides
 * the rail under those, and over the drawer's layer.
 */
const RAIL_Z_INDEX = 46;

export function railStyle(placement: RailPlacement, covered: boolean, topAnchored = false, shift = 0): CSSProperties {
  return {
    position: "fixed",
    ...(topAnchored ? { top: placement.cameraGap } : { bottom: placement.bottom }),
    [placement.side]: 0,
    width: placement.width,
    // One-sided padding moves the flex center by half its width.
    boxSizing: "border-box",
    [placement.side === "right" ? "paddingRight" : "paddingLeft"]: shift * 2,
    zIndex: RAIL_Z_INDEX,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: placement.gap,
    ...(placement.scrollHeight ? {
      maxHeight: placement.scrollHeight, overflowY: "auto", overscrollBehavior: "contain", scrollbarWidth: "none",
      scrollSnapType: "y mandatory",
    } : {}),
    // The column's gaps let taps through; only the buttons take them.
    pointerEvents: "none",
    // Covered, it fades out in place (and is inert: taps go to what is under it).
    opacity: covered ? 0 : 1,
    transition: "opacity 150ms ease-out",
  };
}

type RailButtonProps = { config: RailButtonConfig; side: RailSide; openMenu?: () => void } & ComponentPropsWithoutRef<"button"> & { label: string; size: number };

/** A symbol-only button at least Apple's minimum touch target. A ref, for the menu trigger. */
const RailButton = forwardRef<HTMLButtonElement, RailButtonProps>(function RailButton({ config, side, openMenu, label, size, className, style, children, ...props }, ref) {
  const { handlers, picker, dot, status } = useButtonHold(config, side, openMenu);
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      aria-label={label}
      {...props}
      {...handlers}
      aria-description={status ?? undefined}
      onPointerDown={event => {
        if (!props.disabled) handlers.onPointerDown?.(event);
        if (!event.defaultPrevented) props.onPointerDown?.(event);
      }}
      // A menu trigger passes its own class and style; merged, so the button keeps taking taps. A disabled
      // button (a thread action with no thread open) still takes the pointer, so a tap on it does nothing
      // rather than fall through to the page under the rail.
      className={cn("pointer-events-auto disabled:pointer-events-auto disabled:cursor-default rounded-full p-0 text-foreground/80 active:bg-state-active [&_[data-icon-root]]:size-[22px] [&_svg]:size-[22px]", className)}
      style={{ ...style, ...handlers.style, position:"relative", width: size, height: size, flexShrink: 0, scrollSnapAlign: "start" }}
    >
      {children}{dot}{picker}
    </Button>
  );
});

/** A button's or a menu item's symbol: a bb icon name, or bb's own New thread glyph. */
export function ActionIcon({ icon }: { icon: string }) {
  if (icon === NEW_THREAD_ICON) return <SidebarNavigationIcon icon={{ kind: "host", name: "new-thread" }} />;
  return <Icon name={icon} />;
}

function useActionDeps(): ActionDeps {
  const navigate = useBbNavigate();
  const sdk = useSdk();
  return useMemo(
    () => ({
      navigate,
      history: window.history,
      expand: expandChat,
      toggleSidebar: () => sidebarTrigger()?.click(),
      reload: () => window.location.reload(),
      runBbCommand: (args) => runBbCommand(sdk, args),
      openSidebarPage: (pageId) => sidebarBridge.open(pageId),
      notify: toast,
    }),
    [navigate, sdk],
  );
}

/** The thread in view, for bb's thread-menu actions; null when none is open (see open-thread.ts). */
function useOpenThread(): ThreadTarget | null {
  const { threadId } = useBbContext();
  const { threads } = experimental_useSidebarThreads();
  const resolvesIds = useBbFeatures().threadRequests;
  return useMemo(() => openThreadTarget(threads, threadId, resolvesIds), [threads, threadId, resolvesIds]);
}

/** One of bb's thread-menu actions, evaluated for the open thread; null when it does not apply there. */
function useThreadAction(thread: ThreadTarget, key: string): PluginBoundThreadAction | null {
  const entries = experimental_useThreadActions(thread, { keys: [key] });
  return entries[0]?.action ?? null;
}

const reportFailure = (label: string) => (error: unknown) =>
  toast.error(`${label} did not work`, { description: error instanceof Error ? error.message : String(error) });

function RecentThreadsSection({ count }: { count: number }) {
  const navigate = useBbNavigate();
  const { threadId } = useBbContext();
  const { threads } = experimental_useSidebarThreads();
  const recent = useMemo(() => recentThreads(threads, threadId, count), [threads, threadId, count]);
  return (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Recent threads</DropdownMenuLabel>
      {recent.length === 0 && <DropdownMenuItem disabled>No other threads</DropdownMenuItem>}
      {recent.map((thread) => (
        <DropdownMenuItem key={thread.id} onSelect={() => navigate.toThread(thread.id)}>
          <span className="min-w-0 flex-1 truncate">{thread.title}</span>
          <ThreadStatus status={thread.status} />
        </DropdownMenuItem>
      ))}
    </>
  );
}

/**
 * Archives the thread in view through bb's own flow, which confirms when bb's settings say to, counts child
 * threads, offers Undo and reports a failure itself. Null where no thread is open, or on a bb before 0.51.
 */
function useArchiveOpenThread(): (() => void) | null {
  const { threadId } = useBbContext();
  const requests = useThreadRequests();
  if (threadId === null || requests === null) return null;
  return () => void requests.requestArchive([threadId]).catch(reportFailure("Archive thread"));
}

function ArchiveThreadButton({ button, size, side }: { side: RailSide; button: RailButtonConfig; size: number }) {
  const archive = useArchiveOpenThread();
  return (
    <RailButton config={button} side={side} label={button.label} size={size} disabled={archive === null} onClick={archive ?? undefined}>
      <ActionIcon icon={button.icon} />
    </RailButton>
  );
}

function ArchiveThreadRow({ item }: { item: MenuItem }) {
  const archive = useArchiveOpenThread();
  if (archive === null) return <DisabledRow item={item} />;
  return (
    <DropdownMenuItem onSelect={archive}>
      <ActionIcon icon={item.icon} />
      {item.label}
    </DropdownMenuItem>
  );
}

/** A thread-menu action as menu rows: one row, or a labelled section of its choices. */
function ThreadActionRows({ item, thread }: { item: MenuItem & { action: { kind: "threadAction" } }; thread: ThreadTarget }) {
  const action = useThreadAction(thread, item.action.key);
  if (action === null) return <DisabledRow item={item} />;
  if (action.choices !== undefined) {
    return (
      <>
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{action.choices.heading ?? action.label}</DropdownMenuLabel>
        {action.choices.items.map((choice) => (
          <DropdownMenuItem key={choice.id} disabled={choice.disabled} onSelect={() => void action.run(choice.id).catch(reportFailure(action.label))}>
            <Icon name={choice.icon ?? (choice.selected ? "Check" : "Circle")} />
            <span className="min-w-0 flex-1 truncate">{choice.label}</span>
          </DropdownMenuItem>
        ))}
      </>
    );
  }
  return (
    <DropdownMenuItem disabled={action.disabled} onSelect={() => void action.run().catch(reportFailure(action.label))}>
      <ActionIcon icon={item.icon} />
      {action.label}
    </DropdownMenuItem>
  );
}

function DisabledRow({ item }: { item: MenuItem }) {
  return (
    <DropdownMenuItem disabled>
      <ActionIcon icon={item.icon} />
      {item.label}
    </DropdownMenuItem>
  );
}

function MenuRows({ items, showSettings }: { items: readonly MenuItem[]; showSettings: boolean }) {
  const deps = useActionDeps();
  const thread = useOpenThread();
  const features = useBbFeatures();
  // The recent threads are a section of their own, with a separator from their neighbours.
  const isSection = (item: MenuItem) => item.action.kind === "recentThreads";
  return (
    <>
      {showSettings && features.settings && !items.some(({ action }) => action.kind === "settings" && action.section === null) && (
        <>
          <DropdownMenuItem onSelect={() => runAction({ kind: "settings", section: null }, deps, "Duo Rail Plus settings")}>
            <ActionIcon icon="Settings" />
            Duo Rail Plus settings
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {items.map((item, index) => {
        const separated = index > 0 && (isSection(item) || isSection(items[index - 1] as MenuItem));
        let row: ReactNode;
        const { action } = item;
        // What this bb cannot run (a layout saved on a newer bb) is drawn, greyed out.
        if (!canRun(action, features)) row = <DisabledRow item={item} />;
        else if (action.kind === "recentThreads") row = <RecentThreadsSection count={action.count} />;
        else if (action.kind === "archiveThread") row = <ArchiveThreadRow item={item} />;
        else if (action.kind === "threadAction")
          row = thread === null ? <DisabledRow item={item} /> : <ThreadActionRows item={{ ...item, action }} thread={thread} />;
        else
          row = (
            <DropdownMenuItem onSelect={() => runAction(action, deps, item.label)}>
              <ActionIcon icon={item.icon} />
              {item.label}
            </DropdownMenuItem>
          );
        return (
          <Fragment key={item.id}>
            {separated && <DropdownMenuSeparator />}
            {row}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * The side a menu opens to on the wide layout: into the page, away from the strip, its bottom level with
 * its button's, since the rail stands on the bottom of the screen. Compact makes it a sheet.
 */
const menuSide = (side: RailSide) => (side === "right" ? "left" : "right");

function MenuButton({ button, label, icon, items, size, side }: { button: RailButtonConfig; label: string; icon: string; items: readonly MenuItem[]; size: number; side: RailSide }) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <RailButton config={button} side={side} label={label} size={size} openMenu={() => setOpen(true)}>
          <ActionIcon icon={icon} />
        </RailButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={menuSide(side)} align="end" mobileTitle={label}>
        <MenuRows items={items} showSettings={icon === "MoreHorizontal"} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThreadActionButton({ button, thread, size, side }: { button: RailButtonConfig; thread: ThreadTarget; size: number; side: RailSide }) {
  const key = button.action.kind === "threadAction" ? button.action.key : "";
  const action = useThreadAction(thread, key);
  if (action === null) return <RailButton config={button} side={side} label={button.label} size={size} disabled><ActionIcon icon={button.icon} /></RailButton>;
  if (action.choices !== undefined) {
    const item: MenuItem = { id: button.id, label: button.label, icon: button.icon, action: { kind: "threadAction", key } };
    return <MenuButton button={button} label={action.label} icon={button.icon} items={[item]} size={size} side={side} />;
  }
  return (
    <RailButton config={button} side={side} label={action.label} size={size} disabled={action.disabled} onClick={() => void action.run().catch(reportFailure(action.label))}>
      <ActionIcon icon={button.icon} />
    </RailButton>
  );
}

function RailItem({ button, size, side }: { button: RailButtonConfig; size: number; side: RailSide }) {
  const deps = useActionDeps();
  const thread = useOpenThread();
  const features = useBbFeatures();
  const { action } = button;
  if (!canRun(action, features)) return <RailButton config={button} side={side} label={button.label} size={size} disabled><ActionIcon icon={button.icon} /></RailButton>;
  if (action.kind === "archiveThread") return <ArchiveThreadButton side={side} button={button} size={size} />;
  if (action.kind === "menu") return <MenuButton button={button} label={button.label} icon={button.icon} items={action.items} size={size} side={side} />;
  if (action.kind === "recentThreads") return <MenuButton button={button} label={button.label} icon={button.icon} items={[{ ...button, action }]} size={size} side={side} />;
  if (action.kind === "threadAction") {
    if (thread === null) return <RailButton config={button} side={side} label={button.label} size={size} disabled><ActionIcon icon={button.icon} /></RailButton>;
    return <ThreadActionButton button={button} thread={thread} size={size} side={side} />;
  }
  return (
    <RailButton config={button} side={side} label={button.label} size={size} onClick={() => runAction(action, deps, button.label)}>
      <ActionIcon icon={button.icon} />
    </RailButton>
  );
}

export function DuoRail() {
  const { threadId } = useBbContext();
  const probe = useRef<HTMLDivElement | null>(null);
  const viewport = useViewport(probe);
  const display = displayFor(useIsCompactViewport());
  const settings = useSettings();
  const rail = useRef<HTMLElement | null>(null);
  // Nothing until the layout is read, so a custom rail does not flash the default buttons first.
  const { layout } = useStoredLayout();
  const saved = layout?.[display].buttons ?? [];
  const hasExpand = saved.some(({action}) => action.kind === "expand" ||
    (action.kind === "menu" && action.items.some(item => item.action.kind === "expand")));
  const addExpand = layout && !hasExpand && (settings.values?.mode === "manual" || settings.values?.mode === "auto");
  const proposed = addExpand ? [...saved, newButton(saved, "expand")] : saved;
  const options = railOptions(settings.values ?? {}, display);
  const { expanded, metrics, measuredCameraBlock, restoreButton } = useExpansion();
  const side = stripSide(viewport.insets);
  const chosenClearance = normalizeClearance(settings.values?.[CLEARANCE_SETTINGS[display]], DEFAULT_CLEARANCES[display]);
  const clearance = Math.max(chosenClearance, measuredCameraBlock === null ? 0 : measuredCameraBlock + 12);
  const placeAt = (buttonCount: number, cameraClearance: number, tighten: boolean) => railPlacement({
    options: {...options, below: options.show && options.below, tighten},
    insets: viewport.keyboardUp ? {
      ...viewport.insets,
      // The keyboard covers the home indicator. Reserve only the obscured viewport.
      bottom: Math.max(0, viewport.height - (viewport.visibleBottom ?? viewport.height)),
    } : viewport.insets,
    viewportHeight: viewport.height,
    cameraClearance,
    defaultClearance: DEFAULT_CLEARANCES[display],
    buttonCount,
  });
  const place = (buttonCount: number) => {
    if (expanded) return null;
    if (viewport.keyboardUp) return placeAt(buttonCount, clearance, true);
    // The setting alone decides whether the rail shows. A Live Activity only makes it tighter.
    const usual = placeAt(buttonCount, chosenClearance, false);
    return usual && clearance > chosenClearance ? placeAt(buttonCount, clearance, true) : usual;
  };
  const proposedPlacement = place(proposed.length);
  // A short viewport should never lose the owner's shortcuts to an extra button.
  const buttons = proposedPlacement ? proposed : saved;
  const placement = proposedPlacement ?? (addExpand ? place(saved.length) : null);
  const covered = useCovered(rail, placement);
  // A command still running when the page goes (or this copy of Duo Rail is unloaded) is stopped and its
  // terminal closed; the watchdog on the server stops it anyway if the close does not get out.
  useEffect(() => {
    window.addEventListener("pagehide", cancelBbRuns);
    return () => {
      window.removeEventListener("pagehide", cancelBbRuns);
      cancelBbRuns();
      // Unloaded: a sidebar page still being asked for must not open later.
      sidebarBridge.cancelAll();
    };
  }, []);
  const showDebug = (settings.values?.[DEBUG_SETTING] ?? DEFAULT_SHOW_DEBUG) === true;
  const laneOn = (settings.values?.[SCROLL_LANE_SETTING] ?? DEFAULT_SCROLL_LANE) === true;
  const lane = laneOn ? laneGeometry(placement, buttons.length, viewport.height) : null;
  const column = placement ? buttons.length * placement.buttonSize + (buttons.length - 1) * placement.gap : 0;
  const top = placement && options.below ? placement.cameraGap + column : clearance - 12;
  const bottom = placement && !options.below ? placement.bottom + column + 8 : viewport.insets.bottom + options.margin;
  const width = side ? viewport.insets[side] : 0;
  const shift = options.show ? railShift(width, Math.max(options.ringSize, placement?.buttonSize ?? 0)) : 0;
  const inset = width / 2 + shift;
  // Measure from the left edge of the rail, regardless of which side it occupies.
  const centreFromLeft = side === "left" ? inset : width - inset;
  // Settings and other non-thread pages already draw their own scrollbar.
  // Keep the drag lane there without adding its second track and thumb.
  const gutter = viewport.keyboardUp || !threadId ? 0 : options.show
    ? centreFromLeft - Math.max(44, options.ringSize) / 2 : undefined;
  const usage = expanded ? metrics : side && !covered && (placement || buttons.length === 0) ? {
    viewportWidth: window.innerWidth, viewportHeight: viewport.height, viewportTop: 0,
    safeAreaBottom: viewport.insets.bottom, railSide: side, railWidth: width,
    centre: side === "left" ? inset : window.innerWidth - inset,
    controlsBottom: top, stackBottom: viewport.height - bottom,
  } : null;
  return (
    <>
      {restoreButton && createPortal(<DockRestore />, restoreButton)}
      <div ref={probe} aria-hidden style={PROBE_STYLE} data-testid="duo-rail-probe" />
      {options.show && !viewport.keyboardUp && usage && <DuoUsageRailOverlay metrics={usage} display={display} />}
      {placement !== null && (
        <nav
          ref={rail}
          aria-label="Duo rail"
          aria-hidden={covered || undefined}
          inert={covered || undefined}
          data-testid="duo-rail"
          data-side={placement.side}
          data-display={display}
          data-covered={covered || undefined}
          style={railStyle(placement, covered, options.show && options.below, shift)}
        >
          {buttons.map((button) => (
            <RailItem key={button.id} button={button} size={placement.buttonSize} side={placement.side} />
          ))}
          {showDebug && <DebugReadout probe={probe} display={display} gap={placement.cameraGap} reported={measuredCameraBlock} />}
        </nav>
      )}
      {placement !== null && lane !== null && <ScrollLane side={placement.side} width={placement.width} geometry={lane} covered={covered} gutter={gutter} />}
    </>
  );
}
