import { blurActiveKeyboardInputBeforeOverlayOpen } from "../components/ui/overlay-trigger";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { experimental_useSidebarThreads, useBbContext, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "../lib/portal-scope";
import { recentThreads, threadStatus, type RecentThread } from "./recent";
import { ThreadStatus } from "./thread-status";
import type { RailSide } from "../shared/placement";

type Popup = { rows: RecentThread[]; visible: number; top: number; left: number; width: number };

export function useThreadScrub(count: number, side: RailSide, delay: number, openMenu: () => void) {
  const { threads } = experimental_useSidebarThreads();
  const { threadId } = useBbContext();
  const navigate = useBbNavigate();
  const scope = usePortalScopeProps();
  const [popup, setPopup] = useState<Popup | null>(null);
  const [offset, setOffset] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const edgeTimer = useRef<number | undefined>(undefined);
  const edge = useRef(0);
  const visibleRows = popup?.rows.slice(offset, offset + popup.visible) ?? [];
  // Keep row positions stable under the finger while statuses update.
  const live = useMemo(() => popup && new Map<string, RecentThread["status"]>(
    threads.map(thread => [thread.id, threadStatus(thread)]),
  ), [popup, threads]);

  function holdEdge(direction: number) {
    if (edge.current === direction) return;
    edge.current = direction;
    window.clearInterval(edgeTimer.current);
    if (!popup || !direction || popup.rows.length <= popup.visible) return;
    const last = popup.rows.length - popup.visible;
    edgeTimer.current = window.setInterval(() => {
      setOffset(current => Math.max(0, Math.min(last, current + direction)));
    }, 350);
  }

  const list = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; x: number; y: number; timer: number } | null>(null);
  const suppressClick = useRef(false);

  function cancel() {
    if (!press.current) return;
    clearTimeout(press.current.timer);
    press.current = null;
    suppressClick.current = true;
    setPopup(null);
    holdEdge(0);
    setHover(null);
    setOffset(0);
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
    const rows = list.current?.querySelectorAll<HTMLElement>("[data-thread-id]");
    if (!rows) return null;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index]!;
      const r = row.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom)
        return { index, direction: index === 0 && e.clientY < r.top + 18 ? -1 :
          index === rows.length - 1 && e.clientY >= r.bottom - 18 ? 1 : 0 };
    }
    // The title and bottom padding are safe places to hold without
    // selecting a thread when the finger lifts.
    const box = list.current?.getBoundingClientRect();
    if (box && e.clientX >= box.left && e.clientX < box.right && e.clientY >= box.top && e.clientY < box.bottom) {
      if (e.clientY < box.top + 37) return { index: null, direction: -1 };
      if (e.clientY >= box.bottom - 7) return { index: null, direction: 1 };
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
        const rows = recentThreads(threads, threadId, threads.length);
        const visible = Math.min(rows.length, count, Math.max(1, Math.floor((height - 60) / 46)));
        const width = Math.min(332, (side === "right" ? box.left : window.innerWidth - box.right) - 20);
        const left = side === "right" ? box.left - width - 10 : box.right + 10;
        const h = 44 + Math.max(1, visible) * 46;
        setPopup({ rows, visible, width, left, top: Math.max(first, Math.min(box.top - h / 2 + box.height / 2, first + height - h - 16)) });
      }, delay);
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, timer };
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) {
      const p = press.current;
      if (!p || p.id !== e.pointerId) return;
      if (popup) {
        const target = hit(e);
        setHover(target?.index ?? null);
        holdEdge(target?.direction ?? 0);
      }
      else if (!suppressClick.current && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) cancel();
    },
    onPointerUp(e: PointerEvent<HTMLButtonElement>) {
      if (press.current?.id !== e.pointerId) return;
      const target = hit(e);
      const selected = target?.index != null ? visibleRows[target.index]?.id : null;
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
      <div className="px-2 text-xs font-semibold text-muted-foreground" style={{lineHeight:"30px"}}>Recent threads
        {popup.rows.length > popup.visible && <span className="float-right">
          {offset > 0 && "↑ "}{offset + 1}–{offset + popup.visible} of {popup.rows.length}{offset + popup.visible < popup.rows.length && " ↓"}
        </span>}
      </div>
      {popup.rows.length === 0 && <div className="px-2 text-sm">No other threads</div>}
      {visibleRows.map((row, index) => <div key={row.id} role="option" aria-selected={index === hover} data-thread-id={row.id}
        className="flex items-center gap-2 rounded-lg px-2 text-sm" style={{height:46, background:index === hover ? "var(--primary)" : undefined, color:index === hover ? "var(--primary-foreground)" : undefined}}>
        <span className="min-w-0 flex-1 truncate">{row.title}</span>
        <ThreadStatus status={live?.get(row.id) ?? null} selected={index === hover} />
      </div>)}
    </div>, document.body);
  return { handlers, picker };
}
