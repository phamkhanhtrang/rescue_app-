import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on the `notifications` table via Supabase Realtime.
 */
export function useNotificationRealtime(onNotificationChange: () => void, debounceMs = 300) {
  useTableRealtime("notifications", onNotificationChange, debounceMs);
}

