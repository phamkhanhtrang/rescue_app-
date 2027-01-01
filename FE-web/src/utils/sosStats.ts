const CLOSED_STATUSES = ["RESOLVED", "CANCELLED"];

/** SOS khẩn cấp: còn mở, và có từ 3 người trở lên, hoặc mức nguy cấp, hoặc phao Bluetooth báo nguy kịch. */
export function isCriticalSos(sos: any): boolean {
  return (
    !CLOSED_STATUSES.includes(sos.status) &&
    ((sos.people_count || 1) >= 3 ||
      String(sos.severity || "").toUpperCase() === "CRITICAL" ||
      sos.supplies_needed?.ble_severity === 3)
  );
}

/** SOS khẩn cấp chưa có đội: chưa mời tham gia hỗ trợ riêng và vùng chứa nó cũng chưa có đội nào. */
export function isCriticalWithoutTeam(sos: any, zoneIdsWithTeam: { has(id: string): boolean }): boolean {
  return (
    isCriticalSos(sos) &&
    sos.verification_status !== "INCORRECT" &&
    !sos.assigned_mission &&
    !(sos.zone && zoneIdsWithTeam.has(sos.zone))
  );
}

/** Số SOS còn cần xử lý, không tính ca đã giải quyết hoặc đã hủy. */
export function countOpenSos(byStatus?: Record<string, number>): number {
  return ["PENDING", "ACKNOWLEDGED", "IN_PROGRESS"].reduce((sum, status) => sum + (byStatus?.[status] || 0), 0);
}

export function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : "0";
}
