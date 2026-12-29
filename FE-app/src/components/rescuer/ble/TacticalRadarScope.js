/**
 * src/components/rescuer/ble/TacticalRadarScope.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Radar Sonar chuyên nghiệp cho Đội cứu hộ:
 * - Tia quét hình quạt có vệt mờ (sweep sector) xoay mượt 60fps quanh tâm.
 * - Vạch chia độ la bàn (0°-360°) & 4 hướng B/Đ/N/T xoay theo heading.
 * - Thang đo tự phóng to khi tới gần phao đang chọn; nút + / − để chỉnh tay.
 * - Phao chưa rõ hướng vẽ thành vòng tròn cự ly, không vẽ thành chấm vì sẽ chỉ sai hướng.
 * - Chấm mục tiêu phân màu theo mức độ nguy kịch, có nhãn ID & cự ly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  TouchableOpacity,
  Easing,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { formatDistance } from '../../../utils/beaconDisplay';
import { autoRange, stepRange } from '../../../utils/radarRange';
import { P } from '../../../constants/palette';

const SEVERITY_COLORS = {
  1: P.sky400,
  2: P.amber600,
  3: P.red600,
};

const COMPASS_POINTS = [
  { deg: 0, label: 'B', color: P.red400 },
  { deg: 90, label: 'Đ', color: P.slate400 },
  { deg: 180, label: 'N', color: P.slate400 },
  { deg: 270, label: 'T', color: P.slate400 },
];

// Bỏ 4 hướng chính vì vạch sẽ đè lên chữ B/Đ/N/T.
const TICK_DEGREES = [30, 60, 120, 150, 210, 240, 300, 330];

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

  useEffect(() => {
    if (!isScanning) {
      sweepAnim.setValue(0);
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

    sweepLoop.start();
    return () => sweepLoop.stop();
  }, [isScanning]);

  // Tính tầm quét hiệu dụng (mét)
  const selected = signals.find((s) => s.sosId === selectedSosId) || null;
  const isAuto = rangeMode === 'AUTO';
  const lastRangeRef = useRef(null);
  const effectiveMaxM = isAuto ? autoRange(selected?.distanceM, lastRangeRef.current) : rangeMode;
  useEffect(() => { lastRangeRef.current = effectiveMaxM; }, [effectiveMaxM]);

  const hasBearing = (sig) => hasPosition && sig.bearing != null;
  const unknownBearingCount = signals.filter((s) => !hasBearing(s)).length;

  const spinDeg = sweepAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const center = size / 2;
  const outerRingRadius = size * 0.43;

  const getTargetXY = (sig) => {
    const dist = sig.distanceM ?? effectiveMaxM;
    const clampedRatio = Math.min(Math.max(dist / effectiveMaxM, 0.1), 0.94);
    const radius = outerRingRadius * clampedRatio;
    const relDeg = sig.bearing - (heading ?? 0);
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
        <Text style={styles.headingText}>
          {heading != null ? 'Xoay theo điện thoại' : 'Chưa có la bàn'}
        </Text>
        <View style={styles.rangeRow}>
          <TouchableOpacity
            style={[styles.rangePill, isAuto && styles.rangePillActive]}
            onPress={() => onChangeRangeMode?.('AUTO')}
            accessibilityRole="button"
            accessibilityState={{ selected: isAuto }}
            accessibilityLabel="Tự phóng to theo cự ly phao đang chọn"
          >
            <Text style={[styles.rangeText, isAuto && styles.rangeTextActive]}>Tự động</Text>
          </TouchableOpacity>
          {[
            { icon: 'minus', dir: 1, label: 'Thu nhỏ để nhìn xa hơn' },
            { icon: 'plus', dir: -1, label: 'Phóng to để nhìn gần hơn' },
          ].map(({ icon, dir, label }) => {
            const next = stepRange(effectiveMaxM, dir);
            const atEnd = next === effectiveMaxM;
            return (
              <TouchableOpacity
                key={icon}
                style={[styles.zoomBtn, atEnd && { opacity: 0.4 }]}
                onPress={() => onChangeRangeMode?.(next)}
                disabled={atEnd}
                accessibilityRole="button"
                accessibilityLabel={label}
              >
                <MaterialCommunityIcons name={icon} size={22} color={P.white} />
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
            <View style={styles.tickMark} />
          </View>
        ))}

        {/* 4 mốc hướng B/Đ/N/T xoay theo la bàn */}
        {COMPASS_POINTS.map((pt) => {
            const rad = ((pt.deg - (heading ?? 0)) * Math.PI) / 180;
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
          {formatDistance(effectiveMaxM)}
        </Text>
        <Text style={[styles.distLabel, { top: center - outerRingRadius * 0.67 - 2 }]}>
          {formatDistance(effectiveMaxM * 0.67)}
        </Text>
        <Text style={[styles.distLabel, { top: center - outerRingRadius * 0.35 - 2 }]}>
          {formatDistance(effectiveMaxM * 0.35)}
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
          <MaterialCommunityIcons name="ferry" size={18} color={P.white} />
        </View>

        {/* Phao đang chọn chưa rõ hướng: nằm đâu đó trên vòng tròn này */}
        {selected && !hasBearing(selected) && selected.distanceM != null && (
          <View
            pointerEvents="none"
            style={[styles.unknownRing, (() => {
              const d = 2 * outerRingRadius * Math.min(Math.max(selected.distanceM / effectiveMaxM, 0.18), 1);
              return {
                width: d, height: d, borderRadius: d / 2, opacity: selected.isStale ? 0.45 : 1,
                borderColor: SEVERITY_COLORS[selected.severity] || P.sky400,
              };
            })()]}
          />
        )}

        {/* Các phao đã rõ hướng */}
        {signals.filter(hasBearing).map((sig) => {
          const isBeyond = sig.distanceM != null && sig.distanceM > effectiveMaxM;
          const isSelected = sig.sosId === selectedSosId;
          const color = SEVERITY_COLORS[sig.severity] || P.sky400;
          const { x, y } = getTargetXY(sig);

          return (
            <TouchableOpacity
              key={sig.id || sig.sosId}
              style={[
                styles.blipWrap,
                {
                  left: x - 16,
                  top: y - 16,
                  opacity: sig.isStale || isBeyond ? 0.45 : 1,
                },
              ]}
              onPress={() => onSelectSignal?.(sig.sosId)}
              hitSlop={8}
              activeOpacity={0.8}
            >
              {isSelected && (
                <View style={styles.blipRing} />
              )}
              <View
                style={[
                  styles.blipDot,
                  { backgroundColor: color },
                ]}
              />
              <View style={[styles.blipTag, isSelected && styles.blipTagSelected]}>
                <Text style={styles.blipTagText}>
                  {/* Dấu cách không ngắt dòng để nhãn luôn nằm trên một hàng */}
                  {[`#${String(sig.sosId).slice(-4)}`, formatDistance(sig.distanceM)]
                    .filter(Boolean).join(' · ').replace(/ /g, '\u00A0')}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={styles.hint}>
        {heading != null
          ? 'Phía trên radar là hướng điện thoại đang chĩa tới.'
          : 'Phía trên radar là hướng Bắc (chưa có la bàn).'}
      </Text>
      {unknownBearingCount > 0 && (
        <Text style={styles.unknownHint}>
          {selected && !hasBearing(selected)
            ? selected.distanceM == null
              ? 'Phao đang chọn chưa đo được hướng và cự ly nên chưa hiện trên radar.'
              : 'Chưa rõ hướng phao đang chọn: vòng tròn chỉ cho biết cự ly. Đi thử vài bước, số mét giảm là đúng hướng.'
            : `${unknownBearingCount} phao chưa rõ hướng, xem trong danh sách bên dưới.`}
        </Text>
      )}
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
  headingText: { flexShrink: 1, fontSize: 14, color: P.slate300 },
  rangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rangePill: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: P.slate700,
  },
  rangePillActive: { backgroundColor: P.blue700 },
  zoomBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: P.slate700,
  },
  unknownRing: {
    position: 'absolute',
    borderWidth: 3,
  },
  unknownHint: { fontSize: 14, lineHeight: 20, color: P.amber400, textAlign: 'center' },
  rangeText: { fontSize: 14, fontWeight: '700', color: P.slate200 },
  rangeTextActive: {
    color: P.white,
  },

  scopeOuter: {
    backgroundColor: P.night,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(148, 163, 184, 0.35)' },
  crossH: { position: 'absolute', width: '100%', height: 1, backgroundColor: 'rgba(148, 163, 184, 0.18)' },
  crossV: { position: 'absolute', height: '100%', width: 1, backgroundColor: 'rgba(148, 163, 184, 0.18)' },
  tickWrap: {
    position: 'absolute',
    alignItems: 'center',
  },
  tickMark: { width: 1.5, height: 5, backgroundColor: 'rgba(148, 163, 184, 0.4)' },
  compassLabel: { position: 'absolute', width: 16, textAlign: 'center', fontSize: 12, fontWeight: '700' },
  distLabel: {
    position: 'absolute',
    fontSize: 12,
    fontWeight: '600',
    color: P.slate300,
    backgroundColor: 'rgba(11, 17, 32, 0.8)',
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
  sweepLeadingBeam: { width: 2, backgroundColor: P.sky400 },
  centerBoat: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: P.blue700,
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
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: P.white,
  },
  blipDot: { width: 14, height: 14, borderRadius: 7 },
  blipTag: {
    position: 'absolute',
    top: 27,
    backgroundColor: P.slate800,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  blipTagSelected: { backgroundColor: P.blue700 },
  blipTagText: { fontSize: 12, fontWeight: '700', color: P.white },
  hint: { fontSize: 13, lineHeight: 18, color: P.slate300, textAlign: 'center' },
});

export default TacticalRadarScope;
