/**
 * src/constants/rescuer/theme.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Design tokens riêng cho RescuerStack — trích xuất từ Figma THE SENTINEL.
 * Phong cách chuyên nghiệp hơn CitizenStack: navy đậm, blue team, red alert.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { P } from '../palette';

export const RCOLORS = {
  // ── Thương hiệu ────────────────────────────────
  primary:       P.red700,   // Đỏ khẩn cấp (SOS, Ban Chỉ Huy, NGUY CẤP)
  primaryDark:   P.red900,
  primaryLight:  P.red50,
  action:        P.blue700,   // Nút, liên kết, mục đang chọn (không phải khẩn cấp)

  // ── Nền ────────────────────────────────────────
  bgApp:         P.slate50,   // Nền toàn ứng dụng
  bgWhite:       P.white,
  bgDark:        P.slate900,   // Header tối, bản đồ đêm
  bgNavy:        P.slate800,   // Card tối command center
  bgNavyLight:   P.slate700,   // Card navy nhạt hơn
  bgTeal:        P.green700,   // Hỗ trợ hoạt động cứu hộ
  bgBlue:        P.blue700,   // Blue accent

  // ── Văn bản ────────────────────────────────────
  textPrimary:   P.slate900,
  textSecondary: P.slate500,
  textHint:      P.slate400,
  textWhite:     P.white,
  textBlue:      P.blue700,
  textTeal:      P.green700,
  textRed:       P.red700,

  // ── Trạng thái ─────────────────────────────────
  statusGreen:   P.green600,
  statusOrange:  P.orange600,
  statusRed:     P.red700,
  statusBlue:    P.blue700,
  statusPurple:  P.purple600,

  // ── Độ thiếu hụt nhân lực ─────────────────────
  urgentRed:     P.red700,   // THIẾU X - CẦN GẤP
  urgentOrange:  P.orange600,   // Cảnh báo
  sufficientGreen:P.green600,  // ĐỦ QUÂN SỐ

  // ── UI ─────────────────────────────────────────
  border:        P.slate200,
  borderDark:    P.slate700,
  shadow:        'rgba(15,23,42,0.08)',
  shadowRed:     'rgba(183,19,26,0.35)',
  overlay:       'rgba(15,23,42,0.65)',
  blockchain:    P.blue700,
};

export const RFONTS = {
  xs:        12,
  sm:        13,
  base:      14,
  md:        16,
  lg:        18,
  xl:        22,
  xxl:       28,
  hero:      36,
  regular:   '400',
  medium:    '500',
  semiBold:  '600',
  bold:      '700',
  extraBold: '800',
  black:     '900',
};

export const RSPACING = {
 xs:  4,
  sm:  8,
  md:  12,
  base:16,
  lg:  20,
  xl:  24,
  xxl: 32,
  xxxl:48,
};
export const RRADIUS = {
  sm:   6,
  md:   10,
  lg:   14,
  xl:   20,
  full: 9999,
};

export const RSHADOWS = {
  card: {
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  elevated: {
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 6,
  },
};

export const RLAYOUT = {
  headerHeight:  56,
  tabBarHeight:  64,
  screenPadding: 16,
};
