/**
 * src/services/permissionService.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Dịch vụ tập trung kiểm tra & xin quyền thiết bị cho toàn bộ app:
 * - location      : Vị trí GPS (Location.getForegroundPermissionsAsync)
 * - bluetooth     : Bluetooth / Thiết bị ở gần (Android 12+ SCAN/ADVERTISE/CONNECT + GPS)
 * - notifications : Thông báo đẩy khẩn cấp (expo-notifications)
 * - camera        : Camera & Đèn Flash (expo-camera / ImagePicker)
 * - mediaLibrary  : Thư viện ảnh (expo-image-picker)
 *
 * Hỗ trợ cơ chế cooldown ("Để sau" 12h) trong AsyncStorage để không làm phiền
 * người dùng khi tự động kiểm tra ở màn hình chính.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

const COOLDOWN_PREFIX = 'gp_perm_cooldown_v1_';
const DEFAULT_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 giờ

export const PERMISSION_META = {
  location: {
    key: 'location',
    title: 'Vị trí GPS',
    icon: 'map-marker-radius-outline',
    color: '#38BDF8',
    reason: 'Xác định toạ độ chính xác khi gửi SOS, xem bản đồ ngập và định hướng cứu hộ.',
  },
  bluetooth: {
    key: 'bluetooth',
    title: 'Bluetooth & Thiết bị gần',
    icon: 'bluetooth-connect',
    color: '#60A5FA',
    reason: 'Phát phao cứu sinh và quét Radar tìm nạn nhân tầm gần khi mất sóng 4G/Wi-Fi.',
  },
  notifications: {
    key: 'notifications',
    title: 'Thông báo khẩn cấp',
    icon: 'bell-ring-outline',
    color: '#F59E0B',
    reason: 'Nhận cảnh báo thiên tai, lệnh điều phối và trạng thái ứng cứu theo thời gian thực.',
  },
  camera: {
    key: 'camera',
    title: 'Camera & Đèn Flash',
    icon: 'camera-outline',
    color: '#34D399',
    reason: 'Chụp ảnh hiện trường báo cáo và tự động chớp đèn Flash khi cứu hộ PING định vị.',
  },
  mediaLibrary: {
    key: 'mediaLibrary',
    title: 'Thư viện ảnh',
    icon: 'image-multiple-outline',
    color: '#A78BFA',
    reason: 'Đính kèm ảnh hiện trường đã lưu trên máy vào báo cáo hoặc yêu cầu SOS.',
  },
};

function getNotificationsModule() {
  if (
    Platform.OS === 'web' ||
    Constants.executionEnvironment === 'storeClient' ||
    !Device.isDevice
  ) {
    return null;
  }
  try {
    return require('expo-notifications');
  } catch {
    return null;
  }
}

function normalizeExpoPerm(key, perm) {
  if (!perm) {
    return { key, status: 'unavailable', granted: false, canAskAgain: false };
  }
  if (perm.granted || perm.status === 'granted') {
    return { key, status: 'granted', granted: true, canAskAgain: true };
  }
  const canAskAgain = perm.canAskAgain !== false;
  return {
    key,
    status: canAskAgain ? 'denied' : 'blocked',
    granted: false,
    canAskAgain,
  };
}

function getAndroidBluetoothPermissions() {
  const P = PermissionsAndroid.PERMISSIONS;
  if (Platform.Version >= 31) {
    return [
      P.BLUETOOTH_SCAN,
      P.BLUETOOTH_ADVERTISE,
      P.BLUETOOTH_CONNECT,
      P.ACCESS_FINE_LOCATION,
    ].filter(Boolean);
  }
  return [P.ACCESS_FINE_LOCATION].filter(Boolean);
}

/**
 * Kiểm tra trạng thái hiện tại của một quyền (không bật popup hệ thống).
 */
export async function checkPermissionStatus(key) {
  try {
    if (key === 'location') {
      const perm = await Location.getForegroundPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    if (key === 'bluetooth') {
      if (Platform.OS !== 'android') {
        // Trên iOS / Web, BLE native không hỗ trợ hoặc chạy mô phỏng
        return { key, status: 'granted', granted: true, canAskAgain: true };
      }
      const wanted = getAndroidBluetoothPermissions();
      const checks = await Promise.all(wanted.map((p) => PermissionsAndroid.check(p)));
      const allGranted = checks.every(Boolean);
      return {
        key,
        status: allGranted ? 'granted' : 'denied',
        granted: allGranted,
        canAskAgain: true,
      };
    }

    if (key === 'notifications') {
      const Notifications = getNotificationsModule();
      if (!Notifications) {
        return { key, status: 'unavailable', granted: true, canAskAgain: false };
      }
      const perm = await Notifications.getPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    if (key === 'camera') {
      const perm = await ImagePicker.getCameraPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    if (key === 'mediaLibrary') {
      const perm = await ImagePicker.getMediaLibraryPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    return { key, status: 'unavailable', granted: false, canAskAgain: false };
  } catch {
    return { key, status: 'denied', granted: false, canAskAgain: true };
  }
}

/**
 * Xin cấp một quyền cụ thể (bật hộp thoại hệ điều hành).
 */
export async function requestSinglePermission(key) {
  try {
    if (key === 'location') {
      const perm = await Location.requestForegroundPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    if (key === 'bluetooth') {
      if (Platform.OS !== 'android') {
        return { key, status: 'granted', granted: true, canAskAgain: true };
      }
      const wanted = getAndroidBluetoothPermissions();
      const result = await PermissionsAndroid.requestMultiple(wanted);
      const values = wanted.map((p) => result[p]);
      const allGranted = values.every((v) => v === PermissionsAndroid.RESULTS.GRANTED);
      const neverAskAgain = values.some((v) => v === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
      return {
        key,
        status: allGranted ? 'granted' : neverAskAgain ? 'blocked' : 'denied',
        granted: allGranted,
        canAskAgain: !neverAskAgain,
      };
    }

    if (key === 'notifications') {
      const Notifications = getNotificationsModule();
      if (!Notifications) {
        return { key, status: 'unavailable', granted: true, canAskAgain: false };
      }
      const perm = await Notifications.requestPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    if (key === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    if (key === 'mediaLibrary') {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      return normalizeExpoPerm(key, perm);
    }

    return { key, status: 'unavailable', granted: false, canAskAgain: false };
  } catch {
    return { key, status: 'denied', granted: false, canAskAgain: true };
  }
}

/**
 * Kiểm tra danh sách quyền và trả về cả toàn bộ trạng thái lẫn các quyền còn thiếu.
 */
export async function checkPermissionsBatch(keys = []) {
  const results = await Promise.all(keys.map((k) => checkPermissionStatus(k)));
  const missing = results.filter((r) => !r.granted && r.status !== 'unavailable');
  return { results, missing };
}

/**
 * Mở trang Cài đặt ứng dụng của hệ điều hành.
 */
export async function openAppSettings() {
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Kiểm tra cooldown tự động nhắc quyền cho một scope (ví dụ 'home_auto' hoặc 'dashboard_auto').
 */
export async function isPermissionPromptInCooldown(scope) {
  try {
    const raw = await AsyncStorage.getItem(`${COOLDOWN_PREFIX}${scope}`);
    if (!raw) return false;
    const until = Number(raw);
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

export async function markPermissionPromptCooldown(scope, durationMs = DEFAULT_COOLDOWN_MS) {
  try {
    await AsyncStorage.setItem(`${COOLDOWN_PREFIX}${scope}`, String(Date.now() + durationMs));
  } catch {
    // Bỏ qua lỗi lưu trữ
  }
}
