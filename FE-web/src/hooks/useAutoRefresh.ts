import { useEffect, useRef } from "react";

const AUTO_REFRESH_MS = 15_000;

/**
 * Silently refetch page data on an interval. Pauses while the tab is hidden, catches up
 * when it becomes visible again, and never starts a refresh while one is still running.
 */
export function useAutoRefresh(refresh: () => Promise<unknown>, intervalMs = AUTO_REFRESH_MS) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    let running = false;
    const tick = async () => {
      if (document.hidden || running) return;
      running = true;
      try {
        await refreshRef.current();
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs]);
}
