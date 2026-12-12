import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on the `zones` table via Supabase Realtime.
 */
export function useZoneRealtime(onZoneChange: () => void, debounceMs = 300) {
  useTableRealtime("zones", onZoneChange, debounceMs);
}

