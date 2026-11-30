/**
 * src/components/citizen/ble/BeaconPulseVisualizer.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hiệu ứng sóng sonar lan tỏa trực quan khi phao cứu sinh BLE đang phát.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const SEVERITY_META = {
  1: { label: 'Cần hỗ trợ', color: '#38BDF8' },
  2: { label: 'Ngập sâu / Thiếu đồ', color: '#F59E0B' },
  3: { label: 'Nguy kịch', color: '#EF4444' },
};

const BeaconPulseVisualizer = ({
  beaconId,
  elapsedText,
  peopleCount,
  hasElderly,
  hasChildren,
  hasInjury,
  severity,
  isSimulated,
  isMuted,
  onToggleMute,
}) => {
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const ring3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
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
    };
  }, []);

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
        <Animated.View style={[styles.pulseRing, ringStyle(ring1)]} />
        <Animated.View style={[styles.pulseRing, ringStyle(ring2)]} />
        <Animated.View style={[styles.pulseRing, ringStyle(ring3)]} />
        <View style={styles.centerCore}>
          <MaterialCommunityIcons name="broadcast" size={34} color="#FFF" />
        </View>
      </View>

      {/* Trạng thái & Đồng hồ */}
      <View style={styles.liveRow}>
        <View style={styles.liveDot} />
        <Text style={styles.liveText}>
          {isSimulated ? 'ĐANG PHÁT TÍN HIỆU (MÔ PHỎNG)' : 'PHAO CỨU SINH ĐANG PHÁT SÓNG'}
        </Text>
      </View>

      <Text style={styles.timerText}>{elapsedText}</Text>
      <Text style={styles.beaconIdText}>Mã phao: GP-#{beaconId || '----'}</Text>

      {/* Tóm tắt thông tin đang phát */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryChip}>
          <MaterialCommunityIcons name="account-group" size={13} color="#38BDF8" />
          <Text style={styles.summaryChipText}>{peopleCount} người</Text>
        </View>
        {hasElderly && (
          <View style={styles.summaryChip}>
            <Text style={styles.summaryChipText}>Người cao tuổi</Text>
          </View>
        )}
        {hasChildren && (
          <View style={styles.summaryChip}>
            <Text style={styles.summaryChipText}>Trẻ nhỏ</Text>
          </View>
        )}
        {hasInjury && (
          <View style={styles.summaryChip}>
            <Text style={styles.summaryChipText}>Chấn thương</Text>
          </View>
        )}
        <View style={[styles.summaryChip, { borderColor: sev.color, backgroundColor: `${sev.color}22` }]}>
          <View style={[styles.sevDot, { backgroundColor: sev.color }]} />
          <Text style={[styles.summaryChipText, { color: '#FFF', fontWeight: '700' }]}>
            {sev.label}
          </Text>
        </View>
      </View>

      {/* Lưu ý giữ màn hình + Nút tắt tiếng còi */}
      <View style={styles.footerControls}>
        <View style={styles.keepAwakeNote}>
          <MaterialCommunityIcons name="cellphone-lock" size={14} color="#94A3B8" />
          <Text style={styles.keepAwakeText}>
            Giữ ứng dụng mở để tín hiệu phát ổn định trong tầm 10–30m
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.muteBtn, isMuted && styles.muteBtnActive]}
          onPress={onToggleMute}
          activeOpacity={0.8}
        >
          <MaterialCommunityIcons
            name={isMuted ? 'volume-off' : 'volume-high'}
            size={16}
            color={isMuted ? '#FCA5A5' : '#38BDF8'}
          />
          <Text style={[styles.muteText, isMuted && styles.muteTextActive]}>
            {isMuted ? 'Đang tắt âm còi PING' : 'Âm còi PING: Bật'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#0B1324',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1.5,
    borderColor: 'rgba(34, 197, 94, 0.5)',
    alignItems: 'center',
    gap: 8,
  },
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
    borderWidth: 2,
    borderColor: '#22C55E',
    backgroundColor: 'rgba(34, 197, 94, 0.12)',
  },
  centerCore: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#16A34A',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#86EFAC',
    shadowColor: '#22C55E',
    shadowOpacity: 0.6,
    shadowRadius: 14,
    elevation: 8,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22C55E',
  },
  liveText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#4ADE80',
    letterSpacing: 0.8,
  },
  timerText: {
    fontSize: 34,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 2,
  },
  beaconIdText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#7DD3FC',
  },
  summaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
    marginTop: 4,
  },
  summaryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
  },
  summaryChipText: {
    fontSize: 11,
    color: '#E2E8F0',
    fontWeight: '600',
  },
  sevDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  footerControls: {
    width: '100%',
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    gap: 8,
    alignItems: 'center',
  },
  keepAwakeNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  keepAwakeText: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
  },
  muteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  muteBtnActive: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  muteText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7DD3FC',
  },
  muteTextActive: {
    color: '#FCA5A5',
  },
});

export default BeaconPulseVisualizer;
