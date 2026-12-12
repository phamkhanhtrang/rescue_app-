import { useEffect, useId, useRef } from "react";
import { supabase } from "../lib/supabase";

/**
 * Subscribe to realtime changes on the `sos_signals` table via Supabase Realtime.
 * Uses a ref for the callback and a short debounce so burst updates don't spam API fetches.
 */
export function useSosRealtime(onSosChange: () => void, debounceMs = 300) {
  const callbackRef = useRef(onSosChange);
  callbackRef.current = onSosChange;
  const instanceId = useId();

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;

    let timer: number | undefined;

    const triggerRefresh = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        callbackRef.current();
      }, debounceMs);
    };

    const channel = client
      .channel(`sos-realtime-${instanceId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "sos_signals" },
        triggerRefresh
      )
      .subscribe();

    return () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      client.removeChannel(channel);
    };
  }, [debounceMs, instanceId]);
}

