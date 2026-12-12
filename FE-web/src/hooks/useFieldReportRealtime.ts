import { useTableRealtime } from "./useTableRealtime";

/**
 * Subscribe to realtime changes on `field_reports` and `field_report_votes` tables via Supabase Realtime.
 */
export function useFieldReportRealtime(onFieldReportChange: () => void, debounceMs = 300) {
  useTableRealtime(["field_reports", "field_report_votes"], onFieldReportChange, debounceMs);
}

