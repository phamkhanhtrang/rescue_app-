import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on the `missions` table via Supabase Realtime.
 */
export function useRescueRealtime(onRescueChange: () => void, debounceMs = 300) {
  useTableRealtime("missions", onRescueChange, debounceMs);
}

