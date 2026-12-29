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
import { P } from '../../constants/palette';

const OfflineBanner = ({ isOffline, justReconnected, isRescuer = false, onOpenOfflineMode }) => {
  const insets = useSafeAreaInsets();

  if (!isOffline && !justReconnected) return null;

  const topPad = Math.max(insets.top, 6);

  if (justReconnected && !isOffline) {
    return (
      <View style={[styles.banner, styles.onlineBanner, { paddingTop: topPad }]}>
        <MaterialCommunityIcons name="wifi-check" size={16} color={P.white} />
        <Text style={styles.onlineText}>Đã kết nối lại Internet</Text>
      </View>
    );
  }

  return (
    <View style={[styles.banner, styles.offlineBanner, { paddingTop: topPad }]}>
      <View style={styles.leftRow}>
        <MaterialCommunityIcons name="wifi-off" size={16} color={P.sky400} />
        <Text style={styles.offlineText} numberOfLines={1}>
          Mất kết nối Internet
        </Text>
      </View>

      {onOpenOfflineMode ? (
        <TouchableOpacity
          style={styles.blePill}
          onPress={onOpenOfflineMode}
          activeOpacity={0.8}
        >
          <MaterialCommunityIcons name="bluetooth-audio" size={13} color={P.slate900} />
          <Text style={styles.blePillText}>{isRescuer ? 'Mở Radar Bluetooth' : 'Mở Phao Bluetooth'}</Text>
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
    backgroundColor: P.slate900,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(56,189,248,0.35)',
    justifyContent: 'space-between',
  },
  onlineBanner: {
    backgroundColor: P.green700,
  },
  leftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  offlineText: {
    flexShrink: 1,
    color: P.slate200,
    fontSize: 12,
    fontWeight: '600',
  },
  onlineText: {
    color: P.white,
    fontSize: 12,
    fontWeight: '700',
  },
  blePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: P.sky400,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  blePillText: {
    color: P.slate900,
    fontSize: 12,
    fontWeight: '800',
  },
});

export default OfflineBanner;
