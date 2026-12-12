import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on the `sos_signals` table via Supabase Realtime.
 */
export function useSosRealtime(onSosChange: () => void, debounceMs = 300) {
  useTableRealtime("sos_signals", onSosChange, debounceMs);
}
