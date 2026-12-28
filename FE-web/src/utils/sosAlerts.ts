export interface SosBaseline {
  known: Set<string>;
  /** Tin gửi trước mốc này là tin cũ trôi vào danh sách, không phải tin mới. */
  floor: number;
}

const sentAt = (sos: any) => Date.parse(sos.sent_at) || 0;

/** SOS còn cần admin để ý: chưa ai mở xem, còn mở và không bị loại là tin sai. */
export function needsAlert(sos: any): boolean {
  return (
    sos.is_seen_by_admin === false &&
    !["RESOLVED", "CANCELLED"].includes(sos.status) &&
    sos.verification_status !== "INCORRECT"
  );
}

/**
 * So danh sách mới nhất với những tin đã biết. Lần gọi đầu (`baseline` là null) chỉ ghi
 * nhận các tin đang có, nên tải lại trang không báo lại tin cũ.
 */
export function detectNewSos(baseline: SosBaseline | null, rows: any[]): { baseline: SosBaseline; fresh: any[] } {
  if (!baseline) {
    return {
      baseline: {
        known: new Set(rows.map((sos) => sos.id)),
        floor: rows.length ? Math.min(...rows.map(sentAt)) : 0,
      },
      fresh: [],
    };
  }
  const fresh = rows.filter((sos) => !baseline.known.has(sos.id) && sentAt(sos) >= baseline.floor && needsAlert(sos));
  return {
    baseline: { known: new Set([...baseline.known, ...rows.map((sos) => sos.id)]), floor: baseline.floor },
    fresh,
  };
}

/** Thêm tin mới lên đầu; cập nhật hoặc bỏ tin đang hiện nếu đã có người xem hay đã đóng. */
export function mergeAlerts(current: any[], fresh: any[], rows: any[]): any[] {
  const latest = new Map(rows.map((sos) => [sos.id, sos]));
  return [...fresh, ...current.map((sos) => latest.get(sos.id) || sos)].filter(needsAlert);
}
