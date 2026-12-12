import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Bell, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../services/api";
import { NOTIFICATIONS_READ_EVENT, NOTIFICATIONS_CHANGED_EVENT } from "../services/adminNotifications";
import NotificationFeed from "./NotificationFeed";
import { useNotificationRealtime } from "../hooks/useNotificationRealtime";

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const notificationSnapshot = useRef<string | null>(null);
  const { key: locationKey } = useLocation();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [locationKey]);

  const refreshBell = useRef<() => void>(() => {});

  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = async () => {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const { data } = await api.notifications.getUnreadCount(signal);
        if (signal.aborted) return;
        setUnreadCount(data.count);
        const snapshot = `${data.latest_id ?? ""}:${data.count}`;
        const changed = notificationSnapshot.current !== null && notificationSnapshot.current !== snapshot;
        notificationSnapshot.current = snapshot;
        if (changed) window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      } catch {
        // Keep the previous count during a connection interruption.
      }
    };
    refreshBell.current = () => {
      void refresh();
    };
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, refresh);
    return () => {
      controller?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, refresh);
    };
  }, []);

  useNotificationRealtime(() => {
    refreshBell.current();
  });

  useEffect(() => {
    if (!open) return;

    closeButton.current?.focus();
    const handlePointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`btn-ghost relative flex items-center justify-center ${open ? "bg-teal-50 text-teal-950" : ""}`}
        title="Thông báo"
        aria-label="Thông báo"
        aria-description={unreadCount > 0 ? `${unreadCount} thông báo chưa đọc` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={18} aria-hidden="true" />
        {unreadCount > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-labelledby={`${id}-title`}
          className="absolute right-2 top-full mt-2 flex max-h-[calc(100dvh-4.5rem)] w-[calc(100vw-1rem)] max-w-[42rem] flex-col rounded-2xl border border-slate-200 bg-white shadow-xl sm:right-4"
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
            <h2 id={`${id}-title`} className="text-lg font-bold tracking-tight text-slate-950">Thông báo</h2>
            <div className="flex min-w-0 items-center gap-2">

              <button
                ref={closeButton}
                type="button"
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700"
                aria-label="Đóng thông báo"
                onClick={() => { setOpen(false); trigger.current?.focus(); }}
              >
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain rounded-b-2xl bg-slate-50">
            <NotificationFeed compact />
          </div>
        </div>
      )}
    </>
  );
}
