/**
 * src/services/offlineSession.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Logic thuần (không phụ thuộc React Native) để kiểm tra phiên đăng nhập ngoại
 * tuyến và quyền mở Radar cứu nạn theo vai trò / trạng thái tài khoản.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const OFFLINE_GRACE_MS = 14 * 24 * 3600 * 1000; // Tối đa 14 ngày không mạng

export function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    if (typeof atob === 'function') {
      return JSON.parse(atob(base64));
    }
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    const str = base64.replace(/=+$/, '');
    let output = '';
    for (
      let bc = 0, bs = 0, buffer, idx = 0;
      (buffer = str.charAt(idx++));
      ~buffer && (bs = bc % 4 ? bs * 64 + buffer : buffer, bc++ % 4)
        ? (output += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6))))
        : 0
    ) {
      buffer = chars.indexOf(buffer);
    }
    return JSON.parse(output);
  } catch {
    return null;
  }
}

export function buildOfflineSessionMeta({ role, userInfo, refreshToken, now = Date.now() }) {
  const refreshPayload = refreshToken ? decodeJwtPayload(refreshToken) : null;
  const refreshExp = refreshPayload?.exp ? refreshPayload.exp * 1000 : null;
  const accountStatus =
    userInfo?.account_status || (userInfo?.is_active === false ? 'BANNED' : 'ACTIVE');
  const rescuerStatus = userInfo?.rescuer_profile?.status || null;
  return {
    userId: userInfo?.id || null,
    role,
    fullName: userInfo?.full_name || '',
    accountStatus,
    rescuerStatus,
    refreshExp,
    lastVerifiedAt: now,
  };
}

export function evaluateOfflineSession({
  storedToken,
  storedRefresh,
  storedRole,
  storedInfo,
  offlineMeta,
  now = Date.now(),
}) {
  if (!storedToken || !storedRole || !storedInfo?.id) {
    return { status: 'INVALID', reason: 'Thiếu dữ liệu phiên.' };
  }
  if (!['CITIZEN', 'RESCUER'].includes(storedRole)) {
    return { status: 'INVALID', reason: 'Vai trò không hợp lệ.' };
  }
  const accessPayload = decodeJwtPayload(storedToken);
  if (accessPayload?.role && accessPayload.role !== storedRole) {
    return { status: 'INVALID', reason: 'Vai trò phiên không khớp.' };
  }

  const accountStatus = offlineMeta?.accountStatus || storedInfo?.account_status || (storedInfo?.is_active === false ? 'BANNED' : 'ACTIVE');
  if (accountStatus !== 'ACTIVE') {
    return { status: 'INVALID', reason: 'Tài khoản chưa được kích hoạt hoặc đã bị khóa.' };
  }
  if (storedRole === 'RESCUER') {
    const rescuerStatus = offlineMeta?.rescuerStatus || storedInfo?.rescuer_profile?.status;
    if (rescuerStatus && rescuerStatus !== 'ACTIVE') {
      return { status: 'INVALID', reason: 'Tài khoản cứu hộ chưa được duyệt hoạt động.' };
    }
  }

  const accessExpired = Boolean(accessPayload?.exp && accessPayload.exp * 1000 <= now);
  if (!accessExpired) {
    return { status: 'VALID_ONLINE', reason: null };
  }

  if (!storedRefresh) {
    return { status: 'EXPIRED', reason: 'Thiếu refresh token cho phiên ngoại tuyến.' };
  }
  const refreshPayload = decodeJwtPayload(storedRefresh);
  const refreshExp = refreshPayload?.exp ? refreshPayload.exp * 1000 : offlineMeta?.refreshExp;
  if (!refreshExp || refreshExp <= now) {
    return { status: 'EXPIRED', reason: 'Thời hạn đăng nhập đã hết.' };
  }
  const lastVerifiedAt = offlineMeta?.lastVerifiedAt;
  if (!lastVerifiedAt || now - lastVerifiedAt > OFFLINE_GRACE_MS) {
    return { status: 'EXPIRED', reason: 'Phiên ngoại tuyến đã quá hạn xác thực.' };
  }

  return { status: 'VALID_OFFLINE', reason: null };
}

export function canAccessRescuerRadar({
  userRole,
  userInfo,
  offlineMeta,
  isOfflineSession = false,
  now = Date.now(),
}) {
  if (userRole !== 'RESCUER') return false;
  const accountStatus = userInfo?.account_status || offlineMeta?.accountStatus;
  const rescuerStatus = userInfo?.rescuer_profile?.status || offlineMeta?.rescuerStatus;
  if (accountStatus !== 'ACTIVE' || rescuerStatus !== 'ACTIVE') return false;
  if (isOfflineSession && offlineMeta?.refreshExp && offlineMeta.refreshExp <= now) {
    return false;
  }
  return true;
}
