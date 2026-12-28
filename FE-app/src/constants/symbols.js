// Bộ ký hiệu chuẩn dùng chung cho người dân, đội cứu hộ và admin.
// Bản tương ứng trên web: FE-web/src/constants/symbols.ts — sửa một bên thì sửa cả hai.

// Quy ước màu: đỏ = nguy cấp, cam/vàng = cần chú ý, xanh dương = đang xử lý, xanh lá = xong, xám = còn lại.
export const SEVERITY = {
  CRITICAL: { label: 'Nguy cấp', emoji: '🔴', color: '#DC2626', fill: 'rgba(220, 38, 38, 0.12)', bg: '#FEF2F2', border: '#FCA5A5', icon: 'alert-decagram' },
  HIGH: { label: 'Cao', emoji: '🟠', color: '#EA580C', fill: 'rgba(234, 88, 12, 0.12)', bg: '#FFF7ED', border: '#FDBA74', icon: 'alert' },
  MEDIUM: { label: 'Trung bình', emoji: '🟡', color: '#CA8A04', fill: 'rgba(202, 138, 4, 0.12)', bg: '#FEFCE8', border: '#FDE047', icon: 'alert-circle-outline' },
  LOW: { label: 'Thấp', emoji: '⚪', color: '#64748B', fill: 'rgba(100, 116, 139, 0.12)', bg: '#F1F5F9', border: '#CBD5E1', icon: 'shield-check-outline' },
};

export const getSeverity = (severity) =>
  SEVERITY[String(severity || '').toUpperCase()] || SEVERITY.MEDIUM;

export const SOS_STATUS = {
  PENDING: { label: 'Chờ xử lý', color: '#B45309', bg: '#FEF3C7' },
  ACKNOWLEDGED: { label: 'Đang xử lý', color: '#1D4ED8', bg: '#EFF6FF' },
  IN_PROGRESS: { label: 'Đang xử lý', color: '#1D4ED8', bg: '#EFF6FF' },
  RESOLVED: { label: 'Đã giải quyết', color: '#15803D', bg: '#DCFCE7' },
  CANCELLED: { label: 'Đã hủy', color: '#64748B', bg: '#F1F5F9' },
};

// glyph: ký hiệu nằm trong điểm SOS trên bản đồ
export const SOS_VERIFICATION = {
  UNVERIFIED: { label: 'Chưa xác minh', glyph: 'SOS', color: '#EA580C', bg: '#FFF7ED' },
  CHECKING: { label: 'Đang xác minh', glyph: '📞', color: '#2563EB', bg: '#EFF6FF' },
  VERIFIED: { label: 'Đã xác minh', glyph: '✓', color: '#16A34A', bg: '#F0FDF4' },
  INCORRECT: { label: 'Thông tin không chính xác', glyph: '✕', color: '#64748B', bg: '#F1F5F9' },
};

export const getSosVerification = (status) =>
  SOS_VERIFICATION[String(status || '').toUpperCase()] || SOS_VERIFICATION.UNVERIFIED;

export const EMERGENCY_TYPE = {
  RESCUE: { label: 'Cứu hộ / Sơ tán', icon: '🚨' },
  EVACUATION: { label: 'Cứu hộ / Sơ tán', icon: '🚨' },
  MEDICAL: { label: 'Y tế / Cấp cứu', icon: '🏥' },
  FOOD: { label: 'Lương thực / Tiếp tế', icon: '🍽️' },
  SUPPLY: { label: 'Lương thực / Tiếp tế', icon: '🍽️' },
  FIRE: { label: 'Hỏa hoạn', icon: '🔥' },
  BLE: { label: 'Cứu nạn ngoại tuyến BLE', icon: '📡' },
  OTHER: { label: 'Khác', icon: 'ℹ️' },
};

export const getEmergencyTypeWithIcon = (type) => {
  const meta = EMERGENCY_TYPE[String(type || '').toUpperCase()];
  return meta ? `${meta.icon} ${meta.label}` : type;
};

export const HAZARD_ICON = {
  FLOOD: '🌊',
  FALLEN_TREE: '🌲',
  LANDSLIDE: '⛰️',
  POWER_LINE: '⚡',
  ROAD_BLOCKED: '🚧',
};

export const getHazardIcon = (type) => HAZARD_ICON[type] || '⚠️';

export const HAZARD_STATUS = [
  { label: 'Chờ xác thực', color: '#EA580C' },
  { label: 'Đã xác thực', color: '#DC2626' },
  { label: 'Nước đang rút', color: '#D97706' },
  { label: 'Đã thông', color: '#16A34A' },
];

export const TEAM = { icon: '🛟', color: '#1D4ED8' };
export const ZONE = { icon: '🎯' };

// Nhiệm vụ còn hiệu lực: vùng có ít nhất một nhiệm vụ như vậy được coi là đã có đội.
export const ACTIVE_MISSION_STATUSES = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'];
