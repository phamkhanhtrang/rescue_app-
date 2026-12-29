// Cách gọi tên và hiển thị cự ly của phao Bluetooth, dùng chung cho người dân và đội cứu hộ.

/** 4 số cuối: đủ để hai bên đọc cho nhau nghe và đối chiếu. */
export const beaconName = (sosId) => (sosId == null ? 'Phao' : `Phao #${String(sosId).slice(-4)}`);

export const BEACON_SEVERITY_LABEL = { 1: 'Cần hỗ trợ', 2: 'Khẩn cấp', 3: 'Nguy kịch' };

/** Cự ly luôn là số ước lượng nên làm tròn, không ghi số lẻ. */
export function formatDistance(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return null;
  if (meters >= 1000) return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
  return `${Math.max(1, Math.round(meters))} m`;
}

const TREND_WINDOW_MS = 12000;
const TREND_MIN_SPAN_MS = 5000;

/** Thêm một lần đo vào lịch sử của phao; đổi nguồn đo (GPS / sóng) thì bắt đầu lại. */
export function addDistanceSample(history, signal, now = Date.now()) {
  if (signal.distanceM == null) return [];
  const previous = history || [];
  const base = previous.length && previous[0].source !== signal.distanceSource ? [] : previous;
  return [
    ...base.filter((s) => now - s.at <= TREND_WINDOW_MS),
    { at: now, distanceM: signal.distanceM, source: signal.distanceSource },
  ];
}

/** 'closer' | 'farther' | null (chưa đủ dữ liệu hoặc thay đổi còn trong sai số). */
export function distanceTrend(history) {
  if (!history || history.length < 4) return null;
  const first = history[0];
  const last = history[history.length - 1];
  if (last.at - first.at < TREND_MIN_SPAN_MS) return null;
  const half = Math.floor(history.length / 2);
  const mean = (list) => list.reduce((sum, s) => sum + s.distanceM, 0) / list.length;
  const before = mean(history.slice(0, half));
  const change = mean(history.slice(-half)) - before;
  const threshold = first.source === 'GPS' ? 4 : Math.max(1.5, before * 0.15);
  if (Math.abs(change) < threshold) return null;
  return change < 0 ? 'closer' : 'farther';
}
