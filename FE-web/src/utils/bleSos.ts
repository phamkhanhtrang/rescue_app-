// SOS thu qua phao Bluetooth: đổi dữ liệu kỹ thuật thành câu người trực đọc được.

const BLE_SEVERITY: Record<number, string> = { 1: 'Cần hỗ trợ', 2: 'Khẩn cấp', 3: 'Nguy kịch' };

/** Dữ liệu kỹ thuật backend lưu chung trong supplies_needed, không phải hàng cần tiếp tế. */
const BLE_META_KEYS = ['has_elderly', 'has_children', 'has_injury', 'carrier_device', 'carrier_devices', 'synced_offline', 'raw_hex'];

export const isBleMetaKey = (key: string) => key.startsWith('ble_') || BLE_META_KEYS.includes(key);

// Vài API không trả location_source nên nhận thêm theo loại khẩn cấp.
export const isBleSos = (sos: any) =>
  sos?.location_source === 'BLE_OFFLINE' || sos?.emergency_type === 'Cứu nạn Ngoại tuyến BLE';

/** Ghi chú để hiển thị. SOS thường: giữ nguyên lời người gửi. */
export function getSosNote(sos: any): string {
  const note = String(sos?.note || sos?.description || '');
  if (!isBleSos(sos)) return note;

  const meta = sos.supplies_needed && !Array.isArray(sos.supplies_needed) ? sos.supplies_needed : {};
  const severity = BLE_SEVERITY[meta.ble_severity];
  const people = [
    meta.has_injury && 'người bị thương',
    meta.has_children && 'trẻ em',
    meta.has_elderly && 'người già',
  ].filter(Boolean).join(', ');

  let rest = note
    .replace(/\[BLE Offline Grid\]\s*/g, '')
    .replace(/BLE_SOS_ID:\s*\d+\.?\s*/g, '')
    .replace(/\[Cập nhật offline\]:\s*/g, 'Cập nhật: ')
    .replace(/\[Cứu hộ Ngoại tuyến\]\s*/g, 'Đội cứu hộ báo: ');
  // Mức độ lấy theo gói mới nhất, không theo lúc tạo SOS.
  if (severity) rest = rest.replace(/^\s*Mức độ: [^.]*\.\s*/, '');

  return [
    [severity && `Mức độ: ${severity}.`, people && `Có ${people}.`].filter(Boolean).join(' '),
    rest.trim(),
  ].filter(Boolean).join('\n');
}
