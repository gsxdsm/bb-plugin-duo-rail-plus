import { useEffect, useRef, type PointerEvent } from "react";
import { blurActiveKeyboardInputBeforeOverlayOpen } from "../components/ui/overlay-trigger";

export function sidebarTrigger() {
  return document.querySelector<HTMLButtonElement>('[data-testid="app-sidebar-trigger-overlay"] [data-sidebar="trigger"]')
    ?? document.querySelector<HTMLButtonElement>('[data-sidebar="trigger"]');
}

// Compact bb already opens a drawer. On wide screens keep the collapsed
// sidebar's footprint while its real panel floats over the page.
function showSidebar(controller: AbortController) {
  const { signal } = controller;
  const trigger = sidebarTrigger();
  if (!trigger || trigger.disabled || trigger.getAttribute("aria-expanded") === "true") return;
  const panel = document.querySelector<HTMLElement>('[data-variant="sidebar"][data-state="collapsed"] > [data-sidebar="panel"]');
  const gap = panel?.parentElement?.querySelector<HTMLElement>('[data-sidebar="gap"]');
  if (panel && gap) {
    const previous = gap.style.maxWidth;
    const z = panel.style.zIndex;
    gap.style.maxWidth = gap.getBoundingClientRect().width + "px";
    panel.style.zIndex = "48";
    const observer = new MutationObserver(() => {
      if (trigger.getAttribute("aria-expanded") === "false") controller.abort();
    });
    observer.observe(trigger, { attributes: true, attributeFilter: ["aria-expanded"] });
    const close = () => {
      observer.disconnect();
      gap.style.maxWidth = previous;
      panel.style.zIndex = z;
      if (trigger.isConnected && trigger.getAttribute("aria-expanded") === "true") trigger.click();
    };
    signal.addEventListener("abort", close, { once: true });
  }
  trigger.click();
}

export function useBackHold(enabled: boolean, delay: number, openMenu?: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const selectionGuard = useRef<AbortController | null>(null);
  const popup = useRef<AbortController | null>(null);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => () => {
    cancel();
    selectionGuard.current?.abort();
    popup.current?.abort();
  }, [enabled, delay]);
  if (!enabled) return {};
  return {
    title: "Hold to show sidebar",
    style: { touchAction: "pan-y", WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" } as const,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
      selectionGuard.current?.abort();
      const { pointerId } = event;
      const guard = new AbortController();
      selectionGuard.current = guard;
      const options = { capture: true, signal: guard.signal };
      // WebKit can start selecting before the hold timer fires, and the panel
      // beneath the contact changes when the drawer opens. Cover both frames.
      const style = document.createElement("style");
      style.textContent = `body, body * {
        -webkit-user-select: none !important;
        user-select: none !important;
        -webkit-touch-callout: none !important;
        -webkit-tap-highlight-color: transparent !important;
      }`;
      document.head.append(style);
      guard.signal.addEventListener("abort", () => style.remove(), { once: true });
      document.addEventListener("selectstart", e => e.preventDefault(), options);
      document.addEventListener("contextmenu", e => e.preventDefault(), options);
      // The drawer can make Back inert and move the thread under the finger.
      // Follow the original press even when its release targets another element.
      const release = (e: globalThis.PointerEvent) => {
        if (e.pointerId === pointerId) guard.abort();
      };
      guard.signal.addEventListener("abort", cancel, { once: true });
      window.addEventListener("pointerup", release, options);
      window.addEventListener("pointercancel", release, options);
      window.addEventListener("blur", () => guard.abort(), { signal: guard.signal });
      document.addEventListener("pointerdown", () => guard.abort(), options);
      held.current = false;
      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        held.current = true;
        popup.current?.abort();
        const controller = new AbortController();
        popup.current = controller;
        showSidebar(controller);
        document.addEventListener("pointerdown", e => {
          if (!(e.target instanceof Element && e.target.closest('[data-sidebar="panel"], [data-sidebar="trigger"]'))) controller.abort();
        }, { capture: true, signal: controller.signal });
        document.addEventListener("keydown", e => {
          if (e.key === "Escape") controller.abort();
        }, { signal: controller.signal });
      }, delay);
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      if (Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y) > 10) cancel();
    },
    onPointerLeave: cancel,
    onClickCapture(event: React.MouseEvent) {
      if ((held.current || openMenu) && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
        if (!held.current && openMenu) {
          blurActiveKeyboardInputBeforeOverlayOpen();
          openMenu();
        }
      }
      held.current = false;
    },
  };
}
