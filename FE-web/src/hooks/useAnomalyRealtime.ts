import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on the `rescuer_anomaly_logs` table via Supabase Realtime.
 */
export function useAnomalyRealtime(onAnomalyChange: () => void, debounceMs = 300) {
  useTableRealtime("rescuer_anomaly_logs", onAnomalyChange, debounceMs);
}

