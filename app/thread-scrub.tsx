import { blurActiveKeyboardInputBeforeOverlayOpen } from "../components/ui/overlay-trigger";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { experimental_useSidebarThreads, useBbContext, useBbNavigate, useSettings } from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "../lib/portal-scope";
import { recentThreads, threadStatus, type RecentThread } from "./recent";
import { colors, ThreadStatus } from "./thread-status";
import { useBackHold } from "./back-hold";
import type { RailButton } from "../shared/layout";
import { DEFAULT_POPUP_ROWS, holdMs, popupRows } from "../shared/plus";
import type { RailSide } from "../shared/placement";

type Popup = { rows: RecentThread[]; visible: number; top: number; left: number; width: number };

export function useButtonHold(button: RailButton | undefined, side: RailSide | "composer", openMenu?: () => void) {
  const { values } = useSettings();
  const delay = holdMs(values?.longHoldMs);
  const action = button?.holdAction ?? (button?.action.kind === "back" && values?.holdBackSidebar === true ? "sidebar" : "recentThreads");
  const sidebar = useBackHold(action === "sidebar", delay, openMenu);
  const count = action === "recentThreads" ? popupRows.safeParse(values?.popupRows).data ?? DEFAULT_POPUP_ROWS : 0;
  const { threads } = experimental_useSidebarThreads();
  const { threadId } = useBbContext();
  const showStatus = button?.showStatus ?? button?.icon === "MoreHorizontal";
  const status = useMemo(() => {
    if (!showStatus) return null;
    let unread = false;
    for (const thread of threads) {
      if (thread.isHidden || thread.isArchived || thread.id === threadId) continue;
      if (threadStatus(thread) === "Needs you") return "Needs you";
      if (thread.isUnread) unread = true;
    }
    return unread ? "Unread" : null;
  }, [threads, threadId, showStatus]);
  const dot = status && <span aria-hidden="true" data-thread-status={status}
    style={{position:"absolute", right:"8%", top:"8%", width:8, height:8, borderRadius:"50%",
      pointerEvents:"none", background:colors[status], boxShadow:"0 0 0 1px var(--background)"}} />;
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
  const press = useRef<{ id: number; x: number; y: number; timer: number;
    drag?: { rail: HTMLElement; start: number; snap: string } } | null>(null);
  const suppressClick = useRef(false);

  function cancel() {
    if (!press.current) return;
    clearTimeout(press.current.timer);
    const drag = press.current.drag;
    if (drag) drag.rail.style.scrollSnapType = drag.snap;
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
    style: { touchAction: "none", WebkitTouchCallout: "none", WebkitUserSelect:"none", userSelect: "none" } as const,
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
        const above = box.top - first - 10;
        const below = first + height - 26 - box.bottom;
        const space = side === "composer" ? Math.max(above, below) : height - 16;
        const visible = Math.min(rows.length, count, Math.max(1, Math.floor((space - 44) / 46)));
        const available = view?.width || window.innerWidth;
        // Native expansion can dock Restore on the opposite side of the rail.
        const origin = view?.offsetLeft ?? 0;
        const before = box.left - origin;
        const after = origin + available - box.right;
        const width = Math.min(332, side === "composer" ? available - 16 :
          Math.max(0, Math.max(before, after) - 20));
        const left = side === "composer" ? origin + (available - width) / 2 :
          before > after ? box.left - width - 10 : box.right + 10;
        const h = 44 + Math.max(1, visible) * 46;
        const top = side === "composer" ? (above >= below ? box.top - h - 10 : box.bottom + 10)
          : box.top - h / 2 + box.height / 2;
        setPopup({ rows, visible, width, left, top: Math.max(first, Math.min(top, first + height - h - 16)) });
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
      // Pointer capture keeps a held drag in the picker. A swipe before the
      // delay belongs to the button column instead, even with touch-action none.
      else if (p.drag) {
        p.drag.rail.scrollTop = p.drag.start + p.y - e.clientY;
      } else if (!suppressClick.current && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) {
        const rail = e.currentTarget.closest<HTMLElement>('[data-testid="duo-rail"]');
        if (!rail || rail.scrollHeight <= rail.clientHeight) return cancel();
        clearTimeout(p.timer);
        suppressClick.current = true;
        p.drag = { rail, start: rail.scrollTop, snap: rail.style.scrollSnapType };
        rail.style.scrollSnapType = "none";
        rail.scrollTop = p.drag.start + p.y - e.clientY;
      }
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
      if (e.detail === 0 || (!openMenu && !suppressClick.current)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!suppressClick.current) {
        blurActiveKeyboardInputBeforeOverlayOpen();
        openMenu?.();
      }
    },
  } : sidebar;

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
  return { handlers, picker, dot, status };
}
