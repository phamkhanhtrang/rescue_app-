import { useCallback, useEffect, useRef } from "react";

/**
 * Automatically calls `onMarkSeen(id)` when an unread item (`is_seen_by_admin === false`)
 * enters the viewport and stays visible for `dwellMs` (default 500ms).
 */
export function useAutoMarkSeenOnScroll(
  onMarkSeen: (id: string) => void | Promise<void>,
  dwellMs = 500,
) {
  const callbackRef = useRef(onMarkSeen);
  callbackRef.current = onMarkSeen;

  const elementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());
  const triggeredRef = useRef<Set<string>>(new Set());
  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const id = el.dataset.seenId;
          if (!id || triggeredRef.current.has(id)) continue;

          if (entry.isIntersecting) {
            if (!timersRef.current.has(id)) {
              const timer = window.setTimeout(() => {
                timersRef.current.delete(id);
                if (triggeredRef.current.has(id)) return;
                triggeredRef.current.add(id);
                observer.unobserve(el);
                void callbackRef.current(id);
              }, dwellMs);
              timersRef.current.set(id, timer);
            }
          } else {
            const existing = timersRef.current.get(id);
            if (existing !== undefined) {
              window.clearTimeout(existing);
              timersRef.current.delete(id);
            }
          }
        }
      },
      { threshold: 0.25 },
    );

    observerRef.current = observer;
    for (const el of elementsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      for (const timer of timersRef.current.values()) {
        window.clearTimeout(timer);
      }
      timersRef.current.clear();
      observer.disconnect();
      observerRef.current = null;
    };
  }, [dwellMs]);

  const registerRef = useCallback((id: string, isUnread: boolean) => {
    return (el: HTMLElement | null) => {
      const prev = elementsRef.current.get(id);
      if (prev && prev !== el) {
        observerRef.current?.unobserve(prev);
        const t = timersRef.current.get(id);
        if (t !== undefined) {
          window.clearTimeout(t);
          timersRef.current.delete(id);
        }
        elementsRef.current.delete(id);
      }
      if (!el || !isUnread || triggeredRef.current.has(id)) return;
      el.dataset.seenId = id;
      elementsRef.current.set(id, el);
      observerRef.current?.observe(el);
    };
  }, []);

  return registerRef;
}
