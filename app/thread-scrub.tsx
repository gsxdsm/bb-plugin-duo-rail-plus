import { blurActiveKeyboardInputBeforeOverlayOpen } from "../components/ui/overlay-trigger";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { experimental_useSidebarThreads, useBbContext, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "../lib/portal-scope";
import { recentThreads, type RecentThread } from "./recent";
import type { RailSide } from "../shared/placement";

type Popup = { rows: RecentThread[]; top: number; left: number; width: number };

export function useThreadScrub(count: number, side: RailSide, delay: number, openMenu: () => void) {
  const { threads } = experimental_useSidebarThreads();
  const { threadId } = useBbContext();
  const navigate = useBbNavigate();
  const scope = usePortalScopeProps();
  const [popup, setPopup] = useState<Popup | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; x: number; y: number; timer: number } | null>(null);
  const suppressClick = useRef(false);

  function cancel() {
    if (!press.current) return;
    clearTimeout(press.current.timer);
    press.current = null;
    suppressClick.current = true;
    setPopup(null);
    setActive(null);
  }

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      window.removeEventListener("keydown", escape);
      cancel();
    };
  }, [count, side, threadId, delay]);

  function hit(e: PointerEvent) {
    for (const row of Array.from(list.current?.querySelectorAll<HTMLElement>("[data-thread-id]") ?? [])) {
      const r = row.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom)
        return row.dataset.threadId ?? null;
    }
    return null;
  }

  const handlers = count ? {
    title: "Hold and slide to a recent thread",
    style: { touchAction: "none", WebkitTouchCallout: "none", userSelect: "none" } as const,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0 || e.ctrlKey) return;
      // Radix otherwise opens the wide menu immediately on pointer down.
      e.preventDefault();
      const button = e.currentTarget;
      button.setPointerCapture?.(e.pointerId);
      suppressClick.current = false;
      const timer = window.setTimeout(() => {
        suppressClick.current = true;
        const box = button.getBoundingClientRect();
        const view = window.visualViewport;
        const height = view?.height ?? window.innerHeight;
        const first = (view?.offsetTop ?? 0) + 8;
        const rows = recentThreads(threads, threadId, Math.min(count, Math.max(1, Math.floor((height - 60) / 46))));
        const width = Math.min(332, (side === "right" ? box.left : window.innerWidth - box.right) - 20);
        const left = side === "right" ? box.left - width - 10 : box.right + 10;
        const h = 44 + Math.max(1, rows.length) * 46;
        setPopup({ rows, width, left, top: Math.max(first, Math.min(box.top - h / 2 + box.height / 2, first + height - h - 16)) });
      }, delay);
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, timer };
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) {
      const p = press.current;
      if (!p || p.id !== e.pointerId) return;
      if (popup) setActive(hit(e));
      else if (!suppressClick.current && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) cancel();
    },
    onPointerUp(e: PointerEvent<HTMLButtonElement>) {
      if (press.current?.id !== e.pointerId) return;
      const selected = hit(e);
      const tap = !suppressClick.current;
      cancel();
      suppressClick.current = !tap;
      if (selected && threads.some(t => t.id === selected && !t.isHidden && !t.isArchived)) navigate.toThread(selected);
    },
    onLostPointerCapture: cancel,
    onPointerCancel: cancel,
    onClickCapture(e: React.MouseEvent) {
      if (e.detail === 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (!suppressClick.current) {
        blurActiveKeyboardInputBeforeOverlayOpen();
        openMenu();
      }
    },
  } : {};

  const picker = popup && createPortal(
    <div {...scope} ref={list} role="listbox" aria-label="Recent threads" className="rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
      style={{ position:"fixed", pointerEvents:"none", zIndex:49, top:popup.top, left:popup.left, width:popup.width, padding:6 }}>
      <div className="px-2 text-xs font-semibold text-muted-foreground" style={{lineHeight:"30px"}}>Recent threads</div>
      {popup.rows.length === 0 && <div className="px-2 text-sm">No other threads</div>}
      {popup.rows.map(row => <div key={row.id} role="option" aria-selected={row.id === active} data-thread-id={row.id}
        className="flex items-center gap-2 rounded-lg px-2 text-sm" style={{height:46, background:row.id === active ? "var(--primary)" : undefined, color:row.id === active ? "var(--primary-foreground)" : undefined}}>
        <span className="truncate">{row.title}</span>{row.needsAttention && <span className="ml-auto">●</span>}
      </div>)}
    </div>, document.body);
  return { handlers, picker };
}
