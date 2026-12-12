import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on rescuer profile tables via Supabase Realtime.
 */
export function useRescuerRealtime(onRescuerChange: () => void, debounceMs = 300) {
  useTableRealtime(["rescuer_profiles", "profiles"], onRescuerChange, debounceMs);
}

