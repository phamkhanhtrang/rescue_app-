/**
 * src/components/common/PermissionPromptModal.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Dialog xin quyền thân thiện, hỗ trợ:
 * - Chế độ Đơn lẻ (Single Rationale) hoặc Checklist Nhiều quyền (Auto Readiness).
 * - Tự động nhận biết quyền bị chặn vĩnh viễn -> hiển thị nút "Mở Cài đặt".
 * - Đồng bộ giao diện Light / Dark theo màn hình gọi.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  ActivityIndicator,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  PERMISSION_META,
  requestSinglePermission,
  openAppSettings,
} from '../../services/permissionService';


const PALETTES = {
  light: {
    overlay: 'rgba(15, 23, 42, 0.62)',
    card: '#FFFFFF',
    border: '#E2E8F0',
    title: '#0F172A',
    subtitle: '#475569',
    rowBg: '#F8FAFC',
    rowBorder: '#E2E8F0',
    cancelBg: '#F1F5F9',
    cancelText: '#475569',
    primaryBg: '#1D4ED8',
    settingsBg: '#DC2626',
  },
  dark: {
    overlay: 'rgba(2, 6, 23, 0.78)',
    card: '#111827',
    border: 'rgba(56, 189, 248, 0.28)',
    title: '#F8FAFC',
    subtitle: '#94A3B8',
    rowBg: '#0B1120',
    rowBorder: 'rgba(255, 255, 255, 0.08)',
    cancelBg: '#1E293B',
    cancelText: '#CBD5E1',
    primaryBg: '#0284C7',
    settingsBg: '#DC2626',
  },
};

const PermissionPromptModal = ({
  visible = false,
  theme = 'light',
  title = 'Cấp quyền để sẵn sàng ứng cứu',
  subtitle = 'Ứng dụng cần các quyền dưới đây để hoạt động chính xác trong tình huống khẩn cấp.',
  permissions = [], // Array of { key, status, granted, canAskAgain }
  onUpdatePermissions,
  onClose,
  onDismissLater,
}) => {
  const palette = PALETTES[theme] || PALETTES.light;
  const [busyKey, setBusyKey] = useState(null);
  const scaleAnim = useRef(new Animated.Value(0.92)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      scaleAnim.setValue(0.92);
      opacityAnim.setValue(0);
      Animated.parallel([
        Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true, tension: 85, friction: 9 }),
        Animated.timing(opacityAnim, { toValue: 1, duration: 180, useNativeDriver: true }),
      ]).start();
    }
  }, [visible]);

  if (!visible || permissions.length === 0) return null;

  const missingList = permissions.filter((p) => !p.granted && p.status !== 'unavailable');
  const allGranted = missingList.length === 0;
  const allBlocked = missingList.length > 0 && missingList.every((p) => p.status === 'blocked');

  const handleRequestOne = async (item) => {
    if (busyKey) return;
    if (item.status === 'blocked') {
      await openAppSettings();
      return;
    }
    setBusyKey(item.key);
    try {
      const updated = await requestSinglePermission(item.key);
      const next = permissions.map((p) => (p.key === item.key ? updated : p));
      onUpdatePermissions?.(next);
    } finally {
      setBusyKey(null);
    }
  };

  const handleGrantAllMissing = async () => {
    if (busyKey) return;
    if (allGranted) {
      onClose?.();
      return;
    }
    if (allBlocked) {
      await openAppSettings();
      return;
    }

    setBusyKey('ALL');
    let next = [...permissions];
    try {
      for (const item of missingList) {
        if (item.status === 'blocked') continue;
        const res = await requestSinglePermission(item.key);
        next = next.map((p) => (p.key === item.key ? res : p));
      }
      onUpdatePermissions?.(next);
      const remaining = next.filter((p) => !p.granted && p.status !== 'unavailable');
      if (remaining.length === 0) {
        onClose?.();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleLater = () => {
    onDismissLater?.();
    onClose?.();
  };

  const singleMode = permissions.length === 1;
  const singleMeta = singleMode ? PERMISSION_META[permissions[0].key] : null;

  return (
    <Modal transparent animationType="none" visible={visible} onRequestClose={handleLater}>
      <Animated.View style={[styles.overlay, { backgroundColor: palette.overlay, opacity: opacityAnim }]}>
        <Animated.ScrollView
          contentContainerStyle={styles.cardContent}
          style={[
            styles.card,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          {/* Header Icon */}
          <View
            style={[
              styles.heroIconWrap,
              {
                backgroundColor: singleMeta
                  ? `${singleMeta.color}20`
                  : 'rgba(56, 189, 248, 0.16)',
                borderColor: singleMeta ? `${singleMeta.color}55` : 'rgba(56, 189, 248, 0.45)',
              },
            ]}
          >
            <MaterialCommunityIcons
              name={singleMeta ? singleMeta.icon : 'shield-check-outline'}
              size={30}
              color={singleMeta ? singleMeta.color : '#38BDF8'}
            />
          </View>

          <Text style={[styles.title, { color: palette.title }]}>{title}</Text>
          <Text style={[styles.subtitle, { color: palette.subtitle }]}>{subtitle}</Text>

          {/* Danh sách quyền */}
          <View style={styles.list}>
            {permissions.map((perm) => {
              const meta = PERMISSION_META[perm.key] || {
                title: perm.key,
                icon: 'shield-outline',
                color: '#38BDF8',
                reason: '',
              };
              const isBusy = busyKey === perm.key || (busyKey === 'ALL' && !perm.granted);
              const statusLabel = perm.granted
                ? 'Đã cấp'
                : perm.status === 'blocked'
                ? 'Mở Cài đặt'
                : 'Cấp quyền';
              const statusColor = perm.granted
                ? '#22C55E'
                : perm.status === 'blocked'
                ? '#EF4444'
                : '#F59E0B';

              return (
                <TouchableOpacity
                  key={perm.key}
                  style={[
                    styles.permRow,
                    { backgroundColor: palette.rowBg, borderColor: palette.rowBorder },
                  ]}
                  onPress={() => !perm.granted && handleRequestOne(perm)}
                  disabled={perm.granted || !!busyKey}
                  activeOpacity={0.78}
                >
                  <View style={[styles.permIconBox, { backgroundColor: `${meta.color}1E` }]}>
                    <MaterialCommunityIcons name={meta.icon} size={20} color={meta.color} />
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text style={[styles.permTitle, { color: palette.title }]}>{meta.title}</Text>
                    <Text style={[styles.permReason, { color: palette.subtitle }]}>
                      {meta.reason}
                    </Text>
                  </View>

                  <View style={[styles.statusBadge, { backgroundColor: `${statusColor}1A`, borderColor: `${statusColor}55` }]}>
                    {isBusy ? (
                      <ActivityIndicator size="small" color={statusColor} />
                    ) : (
                      <Text style={[styles.statusText, { color: statusColor }]}>{statusLabel}</Text>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Footer Buttons */}
          <View style={styles.btnRow}>
            {!allGranted && (
              <TouchableOpacity
                style={[styles.btn, styles.btnLater, { backgroundColor: palette.cancelBg }]}
                onPress={handleLater}
                disabled={!!busyKey}
                activeOpacity={0.75}
              >
                <Text style={[styles.btnLaterText, { color: palette.cancelText }]}>Để sau</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.btn,
                styles.btnPrimary,
                {
                  backgroundColor: allBlocked ? palette.settingsBg : palette.primaryBg,
                },
              ]}
              onPress={handleGrantAllMissing}
              disabled={!!busyKey}
              activeOpacity={0.85}
            >
              {busyKey === 'ALL' ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Text style={styles.btnPrimaryText}>
                  {allGranted
                    ? 'Hoàn tất'
                    : allBlocked
                    ? 'Mở Cài đặt'
                    : singleMode
                    ? 'Cấp quyền ngay'
                    : 'Cấp quyền còn thiếu'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </Animated.ScrollView>
      </Animated.View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  card: {
    width: '100%',
    maxWidth: 390,
    maxHeight: '100%',
    flexGrow: 0,
    borderRadius: 24,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 20,
    elevation: 12,
  },
  cardContent: { padding: 20, alignItems: 'center' },
  heroIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
  },
  list: {
    width: '100%',
    gap: 8,
    marginBottom: 16,
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  permIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  permReason: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 1,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    minWidth: 68,
    alignItems: 'center',
  },
  statusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  btn: {
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  btnLater: {
    flex: 0.85,
  },
  btnLaterText: {
    fontSize: 14,
    fontWeight: '700',
  },
  btnPrimary: {
    flex: 1.35,
  },
  btnPrimaryText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});

export default PermissionPromptModal;
