/**
 * src/components/rescuer/ble/TacticalRadarScope.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Radar Sonar chuyên nghiệp cho Đội cứu hộ:
 * - Tia quét hình quạt có vệt mờ (sweep sector) xoay mượt 60fps quanh tâm.
 * - Vạch chia độ la bàn (0°-360°) & 4 hướng B/Đ/N/T xoay theo heading.
 * - Thang đo động (30m / 50m / 150m / Tự động) tránh mục tiêu bị kẹt ở mép.
 * - Chấm mục tiêu phân màu theo mức độ nguy kịch, có nhãn ID & cự ly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  TouchableOpacity,
  Easing,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const RANGE_OPTIONS = [
  { key: 'AUTO', label: 'Tự động' },
  { key: 30, label: '30m' },
  { key: 50, label: '50m' },
  { key: 150, label: '150m' },
];

const SEVERITY_COLORS = {
  1: '#38BDF8',
  2: '#F59E0B',
  3: '#EF4444',
};

const COMPASS_POINTS = [
  { deg: 0, label: 'B', color: '#F87171' },
  { deg: 90, label: 'Đ', color: '#94A3B8' },
  { deg: 180, label: 'N', color: '#94A3B8' },
  { deg: 270, label: 'T', color: '#94A3B8' },
];

const TICK_DEGREES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

// Các lớp tạo hình quạt quét mờ dần sau tia chính (góc 0° là hướng 12h)
const SWEEP_TRAIL_LAYERS = [
  { offsetDeg: -8, opacity: 0.24 },
  { offsetDeg: -16, opacity: 0.16 },
  { offsetDeg: -24, opacity: 0.1 },
  { offsetDeg: -32, opacity: 0.05 },
];

const TacticalRadarScope = ({
  size = 280,
  isScanning = true,
  signals = [],
  selectedSosId = null,
  onSelectSignal,
  heading = null,
  hasPosition = false,
  rangeMode = 'AUTO',
  onChangeRangeMode,
}) => {
  const sweepAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!isScanning) {
      sweepAnim.setValue(0);
      pulseAnim.setValue(1);
      return undefined;
    }

    const sweepLoop = Animated.loop(
      Animated.timing(sweepAnim, {
        toValue: 1,
        duration: 2800,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );

    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.45,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 650,
          useNativeDriver: true,
        }),
      ])
    );

    sweepLoop.start();
    pulseLoop.start();

    return () => {
      sweepLoop.stop();
      pulseLoop.stop();
    };
  }, [isScanning]);

  // Tính tầm quét hiệu dụng (mét)
  const effectiveMaxM = useMemo(() => {
    if (typeof rangeMode === 'number') return rangeMode;
    const maxDist = signals.reduce((acc, s) => Math.max(acc, s.distanceM || 0), 0);
    if (maxDist <= 30) return 30;
    if (maxDist <= 50) return 50;
    if (maxDist <= 100) return 100;
    return Math.ceil(maxDist / 50) * 50;
  }, [rangeMode, signals]);

  const spinDeg = sweepAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const center = size / 2;
  const outerRingRadius = size * 0.43;

  const getTargetXY = (sig) => {
    const dist = sig.distanceM ?? effectiveMaxM * 0.65;
    const clampedRatio = Math.min(Math.max(dist / effectiveMaxM, 0.1), 0.94);
    const radius = outerRingRadius * clampedRatio;
    const relDeg = sig.bearing == null ? 0 : sig.bearing - (heading ?? 0);
    const rad = (relDeg * Math.PI) / 180;
    return {
      x: center + Math.sin(rad) * radius,
      y: center - Math.cos(rad) * radius,
    };
  };

  return (
    <View style={styles.wrapper}>
      {/* Thanh chọn tầm quét */}
      <View style={styles.topBar}>
        <View style={styles.headingBadge}>
          <MaterialCommunityIcons name="compass-outline" size={14} color="#38BDF8" />
          <Text style={styles.headingText}>
            {heading != null ? `Hướng mũi: ${heading}°` : 'Chưa có la bàn'}
          </Text>
        </View>
        <View style={styles.rangeRow}>
          {RANGE_OPTIONS.map((opt) => {
            const active = rangeMode === opt.key;
            return (
              <TouchableOpacity
                key={String(opt.key)}
                style={[styles.rangePill, active && styles.rangePillActive]}
                onPress={() => onChangeRangeMode?.(opt.key)}
                activeOpacity={0.8}
              >
                <Text style={[styles.rangeText, active && styles.rangeTextActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Mặt Radar chính */}
      <View style={[styles.scopeOuter, { width: size, height: size, borderRadius: size / 2 }]}>
        {/* 3 vòng đồng tâm */}
        <View style={[styles.ring, { width: size * 0.86, height: size * 0.86, borderRadius: size * 0.43 }]} />
        <View style={[styles.ring, { width: size * 0.58, height: size * 0.58, borderRadius: size * 0.29 }]} />
        <View style={[styles.ring, { width: size * 0.30, height: size * 0.30, borderRadius: size * 0.15 }]} />

        {/* Trục chữ thập */}
        <View style={styles.crossH} />
        <View style={styles.crossV} />

        {/* Vạch chia độ 30° quanh viền */}
        {TICK_DEGREES.map((deg) => (
          <View
            key={deg}
            style={[
              styles.tickWrap,
              {
                width: size,
                height: size,
                transform: [{ rotate: `${deg - (heading ?? 0)}deg` }],
              },
            ]}
            pointerEvents="none"
          >
            <View style={[styles.tickMark, deg % 90 === 0 && styles.tickMarkMajor]} />
          </View>
        ))}

        {/* 4 mốc hướng B/Đ/N/T xoay theo la bàn */}
        {heading != null &&
          COMPASS_POINTS.map((pt) => {
            const rad = ((pt.deg - heading) * Math.PI) / 180;
            const r = size * 0.465;
            return (
              <Text
                key={pt.label}
                style={[
                  styles.compassLabel,
                  {
                    color: pt.color,
                    left: center + Math.sin(rad) * r - 8,
                    top: center - Math.cos(rad) * r - 8,
                  },
                ]}
              >
                {pt.label}
              </Text>
            );
          })}

        {/* Nhãn cự ly theo thang đo động */}
        <Text style={[styles.distLabel, { top: center - outerRingRadius - 2 }]}>
          {effectiveMaxM}m
        </Text>
        <Text style={[styles.distLabel, { top: center - outerRingRadius * 0.67 - 2 }]}>
          {Math.round(effectiveMaxM * 0.67)}m
        </Text>
        <Text style={[styles.distLabel, { top: center - outerRingRadius * 0.35 - 2 }]}>
          {Math.round(effectiveMaxM * 0.35)}m
        </Text>

        {/* Tia quét hình quạt xoay mượt quanh tâm */}
        {isScanning && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sweepOverlay,
              {
                width: size,
                height: size,
                transform: [{ rotate: spinDeg }],
              },
            ]}
          >
            {SWEEP_TRAIL_LAYERS.map((layer, idx) => (
              <View
                key={idx}
                style={[
                  styles.sweepTrailWrap,
                  {
                    width: size,
                    height: size,
                    transform: [{ rotate: `${layer.offsetDeg}deg` }],
                  },
                ]}
              >
                <View
                  style={[
                    styles.sweepWedgeSlice,
                    {
                      height: center,
                      backgroundColor: `rgba(56, 189, 248, ${layer.opacity})`,
                    },
                  ]}
                />
              </View>
            ))}
            {/* Tia dẫn đầu sáng rõ */}
            <View style={[styles.sweepLeadingBeam, { height: center }]} />
          </Animated.View>
        )}

        {/* Tâm tàu cứu hộ */}
        <View style={styles.centerBoat}>
          <MaterialCommunityIcons name="ferry" size={16} color="#38BDF8" />
        </View>

        {/* Các điểm mục tiêu */}
        {signals.map((sig) => {
          const isSelected = sig.sosId === selectedSosId;
          const color = SEVERITY_COLORS[sig.severity] || '#38BDF8';
          const { x, y } = getTargetXY(sig);

          return (
            <TouchableOpacity
              key={sig.id || sig.sosId}
              style={[
                styles.blipWrap,
                {
                  left: x - 16,
                  top: y - 16,
                  opacity: sig.isStale ? 0.45 : 1,
                },
              ]}
              onPress={() => onSelectSignal?.(sig.sosId)}
              activeOpacity={0.8}
            >
              {isSelected && (
                <Animated.View
                  style={[
                    styles.blipRing,
                    {
                      borderColor: color,
                      transform: [{ scale: pulseAnim }],
                    },
                  ]}
                />
              )}
              <View
                style={[
                  styles.blipDot,
                  {
                    backgroundColor: color,
                    borderColor: isSelected ? '#FFFFFF' : 'rgba(255,255,255,0.5)',
                    borderWidth: isSelected ? 2 : 1,
                  },
                ]}
              />
              <View style={[styles.blipTag, isSelected && styles.blipTagSelected]}>
                <Text style={styles.blipTagText}>
                  #{String(sig.sosId).slice(-4)}
                  {sig.distanceM != null ? `·${sig.distanceM}m` : ''}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={styles.hint}>
        {heading != null && hasPosition
          ? 'Hướng trên cùng (12h) là hướng điện thoại đang chĩa tới.'
          : 'Chưa đủ GPS/La bàn: Radar hiển thị cự ly tương đối theo cường độ sóng.'}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    gap: 8,
  },
  topBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
  },
  headingText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#BAE6FD',
  },
  rangeRow: {
    flexDirection: 'row',
    gap: 4,
  },
  rangePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  rangePillActive: {
    backgroundColor: '#0284C7',
    borderColor: '#7DD3FC',
  },
  rangeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94A3B8',
  },
  rangeTextActive: {
    color: '#FFFFFF',
  },

  scopeOuter: {
    backgroundColor: '#030712',
    borderWidth: 2,
    borderColor: '#0EA5E9',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#0284C7',
    shadowOpacity: 0.4,
    shadowRadius: 18,
    elevation: 10,
  },
  ring: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: 'rgba(14, 165, 233, 0.28)',
    borderStyle: 'dashed',
  },
  crossH: {
    position: 'absolute',
    width: '100%',
    height: 1,
    backgroundColor: 'rgba(14, 165, 233, 0.2)',
  },
  crossV: {
    position: 'absolute',
    height: '100%',
    width: 1,
    backgroundColor: 'rgba(14, 165, 233, 0.2)',
  },
  tickWrap: {
    position: 'absolute',
    alignItems: 'center',
  },
  tickMark: {
    width: 1.5,
    height: 5,
    backgroundColor: 'rgba(56, 189, 248, 0.35)',
  },
  tickMarkMajor: {
    width: 2,
    height: 9,
    backgroundColor: 'rgba(56, 189, 248, 0.75)',
  },
  compassLabel: {
    position: 'absolute',
    width: 16,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '900',
  },
  distLabel: {
    position: 'absolute',
    fontSize: 9,
    fontWeight: '800',
    color: 'rgba(125, 211, 252, 0.75)',
    backgroundColor: 'rgba(3, 7, 18, 0.7)',
    paddingHorizontal: 3,
    borderRadius: 3,
  },
  sweepOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
  },
  sweepTrailWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
  },
  sweepWedgeSlice: {
    width: 22,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
  },
  sweepLeadingBeam: {
    width: 2.5,
    backgroundColor: '#38BDF8',
    shadowColor: '#38BDF8',
    shadowOpacity: 1,
    shadowRadius: 8,
  },
  centerBoat: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(2, 132, 199, 0.28)',
    borderWidth: 1.5,
    borderColor: '#38BDF8',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 4,
  },
  blipWrap: {
    position: 'absolute',
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  blipRing: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
  },
  blipDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  blipTag: {
    position: 'absolute',
    top: 23,
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  blipTagSelected: {
    borderColor: '#38BDF8',
    backgroundColor: '#0369A1',
  },
  blipTagText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  hint: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
  },
});

export default TacticalRadarScope;
