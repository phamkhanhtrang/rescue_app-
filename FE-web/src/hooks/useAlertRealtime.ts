import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on `alerts` and `alert_votes` tables via Supabase Realtime.
 */
export function useAlertRealtime(onAlertChange: () => void, debounceMs = 300) {
  useTableRealtime(["alerts", "alert_votes"], onAlertChange, debounceMs);
}

