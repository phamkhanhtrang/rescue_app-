// Bộ ký hiệu chuẩn dùng chung cho admin, người dân và đội cứu hộ.
// Bản tương ứng trên app: FE-app/src/constants/symbols.js — sửa một bên thì sửa cả hai.

// Quy ước màu: đỏ = nguy cấp, cam/vàng = cần chú ý, xanh dương = đang xử lý, xanh lá = xong, xám = còn lại.
export const SEVERITY: Record<string, {
  label: string; emoji: string; hex: string;
  bg: string; text: string; border: string; bar: string; badge: string;
}> = {
  CRITICAL: { label: "Nguy cấp", emoji: "🔴", hex: "#DC2626", bg: "bg-red-50", text: "text-red-700", border: "border-red-200", bar: "bg-red-600", badge: "bg-red-50 text-red-700 border-red-200" },
  HIGH: { label: "Cao", emoji: "🟠", hex: "#EA580C", bg: "bg-orange-50", text: "text-orange-700", border: "border-orange-200", bar: "bg-orange-600", badge: "bg-orange-50 text-orange-700 border-orange-200" },
  MEDIUM: { label: "Trung bình", emoji: "🟡", hex: "#CA8A04", bg: "bg-yellow-50", text: "text-yellow-800", border: "border-yellow-200", bar: "bg-yellow-600", badge: "bg-yellow-50 text-yellow-800 border-yellow-200" },
  LOW: { label: "Thấp", emoji: "⚪", hex: "#64748B", bg: "bg-slate-100", text: "text-slate-600", border: "border-slate-200", bar: "bg-slate-500", badge: "bg-slate-100 text-slate-600 border-slate-200" },
};

export const SOS_STATUS: Record<string, { label: string; dot: string; text: string; badge: string }> = {
  PENDING: { label: "Chờ xử lý", dot: "bg-amber-500", text: "text-amber-700", badge: "bg-amber-50 text-amber-700 border-amber-200" },
  ACKNOWLEDGED: { label: "Đang xử lý", dot: "bg-blue-500", text: "text-blue-700", badge: "bg-blue-50 text-blue-700 border-blue-200" },
  IN_PROGRESS: { label: "Đang xử lý", dot: "bg-blue-500", text: "text-blue-700", badge: "bg-blue-50 text-blue-700 border-blue-200" },
  RESOLVED: { label: "Đã giải quyết", dot: "bg-green-500", text: "text-green-700", badge: "bg-green-50 text-green-700 border-green-200" },
  CANCELLED: { label: "Đã hủy", dot: "bg-slate-400", text: "text-slate-500", badge: "bg-slate-100 text-slate-500 border-slate-200" },
};

// glyph: ký hiệu nằm trong điểm SOS trên bản đồ
export const SOS_VERIFICATION: Record<string, {
  label: string; icon: string; glyph: string; hex: string;
  bg: string; text: string; border: string; badge: string;
}> = {
  UNVERIFIED: { label: "Chưa xác minh", icon: "⚠️", glyph: "SOS", hex: "#EA580C", bg: "bg-orange-50", text: "text-orange-700", border: "border-orange-200", badge: "bg-orange-50 text-orange-700 border-orange-200" },
  CHECKING: { label: "Đang xác minh", icon: "📞", glyph: "📞", hex: "#2563EB", bg: "bg-blue-50", text: "text-blue-700", border: "border-blue-200", badge: "bg-blue-50 text-blue-700 border-blue-200" },
  VERIFIED: { label: "Đã xác minh", icon: "✓", glyph: "✓", hex: "#16A34A", bg: "bg-green-50", text: "text-green-700", border: "border-green-200", badge: "bg-green-50 text-green-700 border-green-200" },
  INCORRECT: { label: "Thông tin không chính xác", icon: "✕", glyph: "✕", hex: "#64748B", bg: "bg-slate-100", text: "text-slate-600", border: "border-slate-200", badge: "bg-slate-100 text-slate-600 border-slate-200" },
};

export const getSosVerification = (status?: string | null) =>
  SOS_VERIFICATION[String(status || "").toUpperCase()] ?? SOS_VERIFICATION.UNVERIFIED;

export const EMERGENCY_TYPE: Record<string, { label: string; icon: string }> = {
  RESCUE: { label: "Cứu hộ / Sơ tán", icon: "🚨" },
  EVACUATION: { label: "Cứu hộ / Sơ tán", icon: "🚨" },
  MEDICAL: { label: "Y tế / Cấp cứu", icon: "🏥" },
  FOOD: { label: "Lương thực / Tiếp tế", icon: "🍽️" },
  SUPPLY: { label: "Lương thực / Tiếp tế", icon: "🍽️" },
  FIRE: { label: "Hỏa hoạn", icon: "🔥" },
  // Chỉ còn ở SOS từ phao đời cũ. Web luôn ghi nguồn "Phao Bluetooth" ngay bên cạnh nên ở đây nói về nhu cầu.
  BLE: { label: "Chưa rõ nhu cầu", icon: "📡" },
  OTHER: { label: "Khác", icon: "ℹ️" },
};

/** Tên loại khẩn cấp để hiển thị. Backend lưu SOS từ phao bằng cả câu tiếng Việt thay vì mã BLE. */
export const getEmergencyTypeLabel = (type?: string | null, fallback = "Cứu hộ") => {
  const key = String(type || "").trim().toUpperCase();
  if (key === "CỨU NẠN NGOẠI TUYẾN BLE") return EMERGENCY_TYPE.BLE.label;
  return EMERGENCY_TYPE[key]?.label || type || fallback;
};

export const HAZARD_ICON: Record<string, string> = {
  FLOOD: "🌊",
  FALLEN_TREE: "🌲",
  LANDSLIDE: "⛰️",
  POWER_LINE: "⚡",
  ROAD_BLOCKED: "🚧",
};

export const HAZARD_STATUS: { label: string; hex: string }[] = [
  { label: "Chờ xác thực", hex: "#EA580C" },
  { label: "Đã xác thực", hex: "#DC2626" },
  { label: "Nước đang rút", hex: "#D97706" },
  { label: "Đã thông", hex: "#16A34A" },
];

export const TEAM = { icon: "🛟", hex: "#1D4ED8", offDutyHex: "#64748B" };
export const ZONE = { icon: "🎯", resolvedIcon: "✓", resolvedHex: "#16A34A", teamDash: "8, 6" };

// Viền liền: chưa có đội; viền đứt: đã có đội; xanh lá kèm ✓: đã giải quyết.
export const getZoneSymbol = (zone: { status?: string; severity?: string }, hasTeam: boolean) => {
  const resolved = zone.status === "RESOLVED";
  return {
    hex: resolved ? ZONE.resolvedHex : (SEVERITY[zone.severity ?? ""] ?? SEVERITY.MEDIUM).hex,
    icon: resolved ? ZONE.resolvedIcon : ZONE.icon,
    dash: !resolved && hasTeam ? ZONE.teamDash : undefined,
  };
};
