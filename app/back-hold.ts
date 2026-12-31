import { useEffect, useRef, type PointerEvent } from "react";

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

export function useBackHold(enabled: boolean, delay: number) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const popup = useRef<AbortController | null>(null);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => () => {
    cancel();
    popup.current?.abort();
  }, [enabled, delay]);
  if (!enabled) return {};
  return {
    title: "Hold to show sidebar",
    style: { WebkitTouchCallout: "none", userSelect: "none" } as const,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.button !== 0 || !event.isPrimary) return;
      cancel();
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
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClickCapture(event: React.MouseEvent) {
      if (held.current && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
      }
      held.current = false;
    },
  };
}
