export const NOTIFICATIONS_READ_EVENT = "admin:notifications-read";
export const NOTIFICATIONS_CHANGED_EVENT = "admin:notifications-changed";

export interface AdminNotification {
  id: string;
  title: string;
  message: string;
  report_id: string | null;
  zone_id: string | null;
  mission_id: string | null;
  is_read: boolean;
  created_at: string;
}
