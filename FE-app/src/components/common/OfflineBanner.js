/**
 * src/components/common/OfflineBanner.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Banner toàn cục hiển thị ở đỉnh màn hình khi mất kết nối Internet
 * hoặc vừa có mạng trở lại. Cho phép 1 chạm chuyển sang Phao Bluetooth.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const OfflineBanner = ({ isOffline, justReconnected, onOpenOfflineMode }) => {
  const insets = useSafeAreaInsets();

  if (!isOffline && !justReconnected) return null;

  const topPad = Math.max(insets.top, 6);

  if (justReconnected && !isOffline) {
    return (
      <View style={[styles.banner, styles.onlineBanner, { paddingTop: topPad }]}>
        <MaterialCommunityIcons name="wifi-check" size={16} color="#FFFFFF" />
        <Text style={styles.onlineText}>Đã kết nối lại Internet</Text>
      </View>
    );
  }

  return (
    <View style={[styles.banner, styles.offlineBanner, { paddingTop: topPad }]}>
      <View style={styles.leftRow}>
        <MaterialCommunityIcons name="wifi-off" size={16} color="#38BDF8" />
        <Text style={styles.offlineText} numberOfLines={1}>
          Mất kết nối Internet · Ngoại tuyến
        </Text>
      </View>

      {onOpenOfflineMode ? (
        <TouchableOpacity
          style={styles.blePill}
          onPress={onOpenOfflineMode}
          activeOpacity={0.8}
        >
          <MaterialCommunityIcons name="bluetooth-audio" size={13} color="#0F172A" />
          <Text style={styles.blePillText}>Phao BLE ›</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    paddingHorizontal: 14,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    zIndex: 9999,
  },
  offlineBanner: {
    backgroundColor: '#0F172A',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(56,189,248,0.35)',
    justifyContent: 'space-between',
  },
  onlineBanner: {
    backgroundColor: '#15803D',
  },
  leftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  offlineText: {
    flexShrink: 1,
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  onlineText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  blePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#38BDF8',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  blePillText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
  },
});

export default OfflineBanner;
