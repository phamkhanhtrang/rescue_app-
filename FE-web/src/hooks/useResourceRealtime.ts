import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on the `resources` table via Supabase Realtime.
 */
export function useResourceRealtime(onResourceChange: () => void, debounceMs = 300) {
  useTableRealtime("resources", onResourceChange, debounceMs);
}

