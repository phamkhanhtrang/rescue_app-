/**
 * src/utils/rescuerFormatters.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Bộ hàm chuẩn hóa dữ liệu hiển thị dùng chung cho phân hệ Đội Cứu Hộ.
 * Giúp loại bỏ chuỗi kỹ thuật thô (Zone AI, [Tên: ... | SĐT: ...]) khỏi UI.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const formatZoneDisplayName = (name, description, id) => {
  const shortId = id ? `#${String(id).slice(-4).toUpperCase()}` : '';
  const cleanDesc =
    description &&
      !description.includes('ngoài vùng tập trung') &&
      !description.includes('chưa xác định') &&
      !description.includes('chưa có địa chỉ')
      ? description.trim()
      : '';

  if (!name) {
    return cleanDesc ? `Khu vực ${cleanDesc}` : `Vùng cứu hộ ${shortId}`.trim();
  }

  if (/Zone\s*AI/i.test(name)) {
    if (cleanDesc) {
      return `Khu vực ${cleanDesc}`;
    }
    // Trích xuất phần ngày giờ nếu có để giữ ngữ cảnh gọn gàng
    const countMatch = name.match(/\((\d+\s*SOS)\)/i);
    const countPart = countMatch ? ` · ${countMatch[1]}` : '';
    return `Vùng cứu nạn trọng điểm${shortId ? ` ${shortId}` : ''}${countPart}`;
  }

  return name.trim();
};

export const parseSosDetails = (sos) => {
  if (!sos) {
    return {
      name: 'Người dân cần cứu hộ',
      phone: null,
      address: 'Chưa có địa chỉ chi tiết',
      cleanNote: '',
    };
  }

  let phone = sos.contact_phone || sos.phone || null;
  let address = sos.address || null;
  let name = sos.reporter_name || sos.user_name || null;
  let cleanNote = sos.note || '';

  if (cleanNote) {
    if (!phone) {
      const pMatch = cleanNote.match(/(?:SĐT|SDT|Điện thoại|Phone|Tel)[:\s]*([0-9]{7,11})/i);
      if (pMatch) phone = pMatch[1];
    }
    if (!address || address.includes('chưa có địa chỉ') || address.includes('chưa xác định')) {
      const aMatch = cleanNote.match(/Địa chỉ[:\s]*([^|\]]+)/i);
      if (aMatch && aMatch[1].trim()) address = aMatch[1].trim();
    }
    if (!name) {
      const nMatch = cleanNote.match(/Tên[:\s]*([^|\]]+)/i);
      if (nMatch && nMatch[1].trim()) name = nMatch[1].trim();
    }

    // Xóa phần metadata [Tên: ... | SĐT: ... | Địa chỉ: ...] để lấy ghi chú thuần
    cleanNote = cleanNote
      .replace(/\[[^\]]*(?:Tên|SĐT|SDT|Địa chỉ)[^\]]*\]/gi, '')
      .replace(/^[\s|·\-:]+|[\s|·\-:]+$/g, '')
      .trim();
  }

  const displayName =
    name && name.trim().length > 1
      ? name.trim()
      : 'Người dân cầu cứu';

  return {
    name: displayName,
    phone,
    address:
      address && !address.includes('chưa có địa chỉ')
        ? address.trim()
        : 'Hiện trường chưa có địa chỉ cụ thể',
    cleanNote: cleanNote || '',
  };
};

export const formatTimeAgo = (isoString) => {
  if (!isoString) return '';
  const ts = new Date(isoString).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} ngày trước`;
};

export const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const nLat1 = Number(lat1);
  const nLon1 = Number(lon1);
  const nLat2 = Number(lat2);
  const nLon2 = Number(lon2);
  if (
    !Number.isFinite(nLat1) ||
    !Number.isFinite(nLon1) ||
    !Number.isFinite(nLat2) ||
    !Number.isFinite(nLon2)
  ) {
    return null;
  }
  const R = 6371;
  const dLat = ((nLat2 - nLat1) * Math.PI) / 180;
  const dLon = ((nLon2 - nLon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((nLat1 * Math.PI) / 180) *
    Math.cos((nLat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

export const formatDistanceKm = (km) => {
  if (km == null || !Number.isFinite(km)) return '';
  if (km < 1) return `${Math.max(10, Math.round(km * 1000))} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
};

export const formatDistanceMeters = (meters) => {
  if (meters == null || !Number.isFinite(meters)) return '...';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
};

export const getSeverityMeta = (severity) => {
  switch (String(severity || '').toUpperCase()) {
    case 'CRITICAL':
      return {
        label: 'Nguy cấp',
        shortLabel: 'NGUY CẤP',
        color: '#B7131A',
        bg: '#FEF2F2',
        border: '#FCA5A5',
        icon: 'alert-decagram',
      };
    case 'HIGH':
      return {
        label: 'Mức độ cao',
        shortLabel: 'CAO',
        color: '#EA580C',
        bg: '#FFF7ED',
        border: '#FDBA74',
        icon: 'alert',
      };
    case 'MEDIUM':
      return {
        label: 'Trung bình',
        shortLabel: 'TRUNG BÌNH',
        color: '#1D4ED8',
        bg: '#EFF6FF',
        border: '#93C5FD',
        icon: 'alert-circle-outline',
      };
    case 'LOW':
      return {
        label: 'Mức độ thấp',
        shortLabel: 'THẤP',
        color: '#16A34A',
        bg: '#F0FDF4',
        border: '#86EFAC',
        icon: 'shield-check-outline',
      };
    default:
      return {
        label: 'Đang theo dõi',
        shortLabel: 'THEO DÕI',
        color: '#64748B',
        bg: '#F8FAFC',
        border: '#CBD5E1',
        icon: 'information-outline',
      };
  }
};

const SOS_VERIFICATION = {
  VERIFIED: { label: 'Đã xác minh', color: '#166534', backgroundColor: '#DCFCE7' },
  UNVERIFIED: { label: 'Chưa xác minh', color: '#475569', backgroundColor: '#F1F5F9' },
  CHECKING: { label: 'Đang xác minh', color: '#92400E', backgroundColor: '#FEF3C7' },
  INCORRECT: { label: 'Thông tin không chính xác', color: '#991B1B', backgroundColor: '#FEE2E2' },
};

export const getSosVerificationMeta = (status) => {
  const key = String(status || '').toUpperCase();
  return SOS_VERIFICATION[key] || SOS_VERIFICATION.UNVERIFIED;
};

const QUANTITY_OPTIONAL_SUPPLIES = ['food', 'life_jacket', 'medicine', 'water'];

export const getSosSupplyNeeds = (sos) => {
  const stored = sos.supplies_needed;
  const types = Array.isArray(stored) ? stored : stored?.supply_types;
  const needs = new Map();
  if (Array.isArray(types)) {
    for (const item of types) {
      if (typeof item === 'string') needs.set(item, null);
    }
  }
  if (stored && !Array.isArray(stored)) {
    for (const [item, value] of Object.entries(stored)) {
      if (value === null && QUANTITY_OPTIONAL_SUPPLIES.includes(item)) {
        needs.set(item, null);
      } else if ((typeof value === 'number' || typeof value === 'string') && Number(value) > 0) {
        needs.set(item, Number(value));
      }
    }
  }
  return [...needs];
};

export const getEmergencyTypeLabel = (type) => {
  const map = {
    RESCUE: 'Cứu người',
    MEDICAL: 'Hỗ trợ y tế',
    FOOD: 'Tiếp tế lương thực',
    FIRE: 'Hỏa hoạn',
    BLE: 'Cứu nạn Ngoại tuyến BLE',
    OTHER: 'Khác',

  };
  return map[String(type || '').toUpperCase()] || type || 'Cầu cứu khẩn cấp';
};
