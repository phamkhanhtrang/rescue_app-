/**
 * src/components/citizen/ble/BeaconPulseVisualizer.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hiệu ứng sóng sonar lan tỏa trực quan khi phao cứu sinh BLE đang phát.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BEACON_SEVERITY_LABEL, beaconName } from '../../../utils/beaconDisplay';
import { P } from '../../../constants/palette';
import { EMERGENCY_TYPE } from '../../../constants/symbols';

const SEVERITY_META = {
  1: { label: BEACON_SEVERITY_LABEL[1], color: P.sky300 },
  2: { label: BEACON_SEVERITY_LABEL[2], color: P.amber400 },
  3: { label: BEACON_SEVERITY_LABEL[3], color: P.red300 },
};

const BeaconPulseVisualizer = ({
  beaconId,
  elapsedText,
  peopleCount,
  hasElderly,
  hasChildren,
  hasInjury,
  severity,
  need,
  description = '',
  isSimulated,
  hasFault = false,
  sharedPhone = '',
  isMuted,
  onToggleMute,
}) => {
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const ring3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (hasFault) return undefined; // không phát được thì không vẽ sóng lan tỏa
    const createLoop = (val, delay) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: 2400, useNativeDriver: true }),
        ])
      );

    const a1 = createLoop(ring1, 0);
    const a2 = createLoop(ring2, 800);
    const a3 = createLoop(ring3, 1600);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
      [ring1, ring2, ring3].forEach((ring) => ring.setValue(0));
    };
  }, [hasFault]);

  const ringStyle = (anim) => ({
    transform: [
      {
        scale: anim.interpolate({
          inputRange: [0, 1],
          outputRange: [0.45, 1.45],
        }),
      },
    ],
    opacity: anim.interpolate({
      inputRange: [0, 0.3, 1],
      outputRange: [0.7, 0.35, 0],
    }),
  });

  const sev = SEVERITY_META[severity] || SEVERITY_META[2];

  return (
    <View style={styles.card}>
      {/* Vùng sóng sonar */}
      <View style={styles.sonarStage}>
        {!hasFault && [ring1, ring2, ring3].map((ring, i) => (
          <Animated.View key={i} style={[styles.pulseRing, ringStyle(ring)]} />
        ))}
        <View style={[styles.centerCore, hasFault && styles.centerCoreFault]}>
          <MaterialCommunityIcons name={hasFault ? 'broadcast-off' : 'broadcast'} size={34} color={P.white} />
        </View>
      </View>

      {/* Trạng thái & Đồng hồ */}
      <View style={styles.liveRow}>
        <View style={[styles.liveDot, hasFault && { backgroundColor: P.amber400 }]} />
        <Text style={[styles.liveText, hasFault && { color: P.amber400 }]}>
          {hasFault ? 'Đang chờ phát lại' : isSimulated ? 'Đang phát tín hiệu (mô phỏng)' : 'Phao đang phát tín hiệu'}
        </Text>
      </View>

      <Text style={styles.timerText}>{elapsedText}</Text>
      <Text style={styles.beaconIdText}>{beaconName(beaconId)}</Text>

      {/* Tóm tắt thông tin đang phát */}
      <View style={styles.summary}>
        <Text style={[styles.severityText, { color: sev.color }]}>{sev.label}</Text>
        <Text style={styles.summaryText}>
          {[
            `${peopleCount} người`,
            hasElderly && 'có người cao tuổi',
            hasChildren && 'có trẻ nhỏ',
            hasInjury && 'có người bị thương',
          ].filter(Boolean).join(', ')}
        </Text>
        {!!EMERGENCY_TYPE[need] && <Text style={styles.summaryText}>Cần: {EMERGENCY_TYPE[need].label}</Text>}
        {!!description && <Text style={styles.summaryText}>{description}</Text>}
        {!!sharedPhone && <Text style={styles.summaryText}>Đội thấy được số {sharedPhone}</Text>}
      </View>

      {/* Lưu ý giữ màn hình + Nút tắt tiếng còi */}
      <View style={styles.footerControls}>
        <Text style={styles.keepAwakeText}>
          Giữ ứng dụng mở. Đội dò thấy bạn trong khoảng 10–30 m.
        </Text>

        <TouchableOpacity
          style={styles.muteBtn}
          onPress={onToggleMute}
          activeOpacity={0.8}
          accessibilityRole="switch"
          accessibilityState={{ checked: !isMuted }}
        >
          <MaterialCommunityIcons
            name={isMuted ? 'volume-off' : 'volume-high'}
            size={20}
            color={isMuted ? P.amber400 : P.white}
          />
          <Text style={[styles.muteText, isMuted && styles.muteTextActive]}>
            {isMuted ? 'Đã tắt tiếng còi (vẫn báo trên màn hình)' : 'Tiếng còi khi cứu hộ gọi: Bật'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: { backgroundColor: P.slate800, borderRadius: 14, padding: 16, alignItems: 'center', gap: 8 },
  sonarStage: {
    width: 136,
    height: 136,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  pulseRing: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: 'rgba(34, 197, 94, 0.3)',
  },
  centerCore: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: P.green700,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerCoreFault: { backgroundColor: P.slate600 },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: P.green600,
  },
  liveText: { fontSize: 15, fontWeight: '700', color: P.green400 },
  timerText: { fontSize: 32, fontWeight: '800', color: P.white },
  beaconIdText: { fontSize: 14, color: P.slate300 },
  footerControls: { width: '100%', marginTop: 8, gap: 10 },
  keepAwakeText: { fontSize: 14, lineHeight: 20, color: P.slate300, textAlign: 'center' },
  muteBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: P.slate700,
  },
  muteText: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: P.white },
  muteTextActive: { color: P.amber400 },
  summary: { alignItems: 'center', gap: 2, marginTop: 4 },
  severityText: { fontSize: 16, fontWeight: '700' },
  summaryText: { fontSize: 15, lineHeight: 21, color: P.white, textAlign: 'center' },
});

export default BeaconPulseVisualizer;
