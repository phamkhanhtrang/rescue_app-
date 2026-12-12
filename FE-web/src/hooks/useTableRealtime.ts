import { useEffect, useId, useRef } from "react";
import { supabase } from "../lib/supabase";

/**
 * Subscribe to realtime changes on one or more Supabase tables.
 * Uses a ref for the callback and a short debounce so burst updates don't spam API fetches.
 */
export function useTableRealtime(
  tables: string | readonly string[],
  onChange: () => void,
  debounceMs = 300
) {
  const callbackRef = useRef(onChange);
  callbackRef.current = onChange;
  const instanceId = useId();
  const tableKey = typeof tables === "string" ? tables : tables.join(",");

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;

    const tableList = tableKey.split(",").filter(Boolean);
    if (tableList.length === 0) return;

    let timer: number | undefined;

    const triggerRefresh = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        callbackRef.current();
      }, debounceMs);
    };

    const channel = client.channel(`realtime-${tableList.join("-")}-${instanceId}`);
    for (const table of tableList) {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        triggerRefresh
      );
    }
    channel.subscribe();

    return () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      client.removeChannel(channel);
    };
  }, [tableKey, debounceMs, instanceId]);
}

