/**
 * src/constants/citizen/theme.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Design tokens cho CitizenStack — trích xuất từ thiết kế Figma SENTINEL.
 * Import file này thay vì hardcode màu/kích thước ở từng component.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { P } from '../palette';

// ─── Màu sắc ─────────────────────────────────────────────────────────────────

export const COLORS = {
  // Thương hiệu
  primary:      P.red700,   // Đỏ SOS — dùng cho nút SOS, badge active, đường viền khẩn
  primaryDark:  P.red900,   // Đỏ đậm — pressed state, bóng đổ
  primaryLight: P.red50,   // Đỏ nhạt — background badge nhẹ
  action:       P.blue700,   // Nút, liên kết, mục đang chọn (không phải khẩn cấp)

  // Nền tảng
  bgLight:      P.slate50,   // Nền ứng dụng chính
  bgWhite:      P.white,   // Card, input, header
  bgDark:       P.slate900,   // Header tối, bản đồ tối, màn hình offline
  bgNavy:       P.slate800,   // Card tối thứ cấp
  bgTeal:       P.slate800,   // Card tối phụ trợ
  bgTealDark:   P.slate900,   // Pressed state cho card tối

  // Văn bản
  textPrimary:  P.slate900,   // Text chính (Slate-900)
  textSecondary:P.slate500,   // Text phụ (Slate-500)
  textHint:     P.slate400,   // Placeholder, text nhạt (Slate-400)
  textWhite:    P.white,   // Text trên nền tối/đỏ
  textTeal:     P.blue700,   // Text accent xanh lam

  // Trạng thái
  statusGreen:  P.green600,   // An toàn, verified, resolved
  statusOrange: P.orange600,   // Cảnh báo, warning
  statusRed:    P.red700,   // Nguy hiểm, active threat
  statusBlue:   P.blue700,   // Thông tin, rescue info

  // UI
  border:       P.slate200,   // Đường viền card, input
  borderFocus:  P.blue700,   // Đường viền khi focus input
  shadow:       'rgba(0,0,0,0.08)',
  shadowRed:    'rgba(183,19,26,0.35)', // Bóng đổ nút SOS
  overlay:      'rgba(15,23,42,0.6)',   // Overlay tối trên bản đồ

  // Đặc biệt
  accent:       P.blue700,   // Màu accent
  verified:     P.green600,   // Màu đã xác thực
  blockchain:   P.blue700,   // Backward-compatibility token
  mapDark:      P.slate800,   // Nền map placeholder tối
  liveBadge:    P.red700,   // Badge "LIVE ALERT"
};

// ─── Typography ──────────────────────────────────────────────────────────────

export const FONTS = {
  // Kích thước
  xs:   12,
  sm:   13,
  base: 14,
  md:   16,
  lg:   18,
  xl:   22,
  xxl:  28,
  hero: 36,

  // Độ đậm
  regular:    '400',
  medium:     '500',
  semiBold:   '600',
  bold:       '700',
  extraBold:  '800',
  black:      '900',

  // Font family (Expo default system font; thay bằng Google Fonts nếu cần)
  family: undefined, // React Native tự dùng system font theo platform
};

// ─── Spacing ─────────────────────────────────────────────────────────────────

export const SPACING = {
  xs:  4,
  sm:  8,
  md:  12,
  base:16,
  lg:  20,
  xl:  24,
  xxl: 32,
  xxxl:48,
};

// ─── Border Radius ────────────────────────────────────────────────────────────

export const RADIUS = {
  sm:    6,
  md:    10,
  lg:    14,
  xl:    20,
  xxl:   28,
  full:  9999,
};

// ─── Shadows ─────────────────────────────────────────────────────────────────

export const SHADOWS = {
  card: {
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  sos: {
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 6,
    elevation: 4,
  },
  tab: {
    shadowColor: P.black,
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 8,
  },
};

// ─── Layout ───────────────────────────────────────────────────────────────────

export const LAYOUT = {
  headerHeight:   56,
  tabBarHeight:   65,
  screenPadding:  16,
  cardRadius:     RADIUS.lg,
};
