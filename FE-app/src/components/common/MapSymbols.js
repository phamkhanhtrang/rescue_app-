import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Circle, Marker, Polyline } from './AppMap';
import {
  getSeverity, getSosVerification, HAZARD_ICON, HAZARD_STATUS, SEVERITY, SOS_VERIFICATION, TEAM, ZONE,
} from '../../constants/symbols';

const EARTH_RADIUS_M = 6371000;

const circlePath = (latitude, longitude, radius) => {
  const dLat = (radius / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.cos((latitude * Math.PI) / 180);
  return Array.from({ length: 73 }, (_, i) => {
    const angle = (i * 5 * Math.PI) / 180;
    return { latitude: latitude + dLat * Math.sin(angle), longitude: longitude + dLng * Math.cos(angle) };
  });
};

// Viền liền: chưa có đội; viền đứt: đã có đội. Circle của react-native-maps không vẽ được
// nét đứt trên Android nên viền đứt được vẽ bằng Polyline.
export const ZoneArea = ({ latitude, longitude, radius, severity, hasTeam, strokeWidth = 2 }) => {
  const { color, fill } = getSeverity(severity);
  const path = useMemo(
    () => (hasTeam ? circlePath(latitude, longitude, radius) : null),
    [hasTeam, latitude, longitude, radius]
  );
  return (
    <>
      <Circle
        center={{ latitude, longitude }}
        radius={radius}
        fillColor={fill}
        strokeColor={hasTeam ? 'transparent' : color}
        strokeWidth={hasTeam ? 0 : strokeWidth}
        zIndex={1}
      />
      {path && (
        <Polyline coordinates={path} strokeColor={color} strokeWidth={strokeWidth} lineDashPattern={[12, 8]} zIndex={1} />
      )}
    </>
  );
};

// Ghim tròn: vùng sự cố, đội cứu hộ, báo cáo hiện trường
export const RoundPin = ({ color, icon, size = 28, borderColor = '#FFFFFF' }) => (
  <View
    collapsable={false}
    pointerEvents="none"
    style={[styles.center, {
      width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor, backgroundColor: color,
    }]}
  >
    <Text style={[styles.glyph, { fontSize: Math.round(size * 0.46) }]}>{icon}</Text>
  </View>
);

export const ZonePin = ({ severity }) => <RoundPin color={getSeverity(severity).color} icon={ZONE.icon} />;
export const TeamPin = () => <RoundPin color={TEAM.color} icon={TEAM.icon} size={34} />;

// Hình thoi, màu theo trạng thái xác minh
export const SosPin = ({ verificationStatus, size = 26 }) => {
  const { color, glyph } = getSosVerification(verificationStatus);
  const box = Math.ceil(size * 1.45);
  return (
    <View collapsable={false} pointerEvents="none" style={[styles.center, { width: box, height: box }]}>
      <View style={[styles.center, styles.diamond, { width: size, height: size, borderRadius: size * 0.28, backgroundColor: color }]}>
        <Text style={[styles.glyph, styles.upright, { fontSize: Math.round(size * 0.35) }]}>{glyph}</Text>
      </View>
    </View>
  );
};

// Nhãn gom các ký hiệu cùng loại khi thu nhỏ bản đồ, ví dụ "🎯 3"
const ClusterPill = ({ icon, color, count }) => (
  <View collapsable={false} pointerEvents="none" style={[styles.center, styles.pill, { borderColor: color }]}>
    <Text style={styles.pillText}>{icon} {count > 99 ? '99+' : count}</Text>
  </View>
);

// Vẽ các cụm, và đường nối từ ký hiệu bị đẩy lệch về vị trí thật
export const MapClusters = ({ placed, mapRef }) => {
  const zoomIn = ({ members }) => {
    const lats = members.map((m) => m.lat);
    const lngs = members.map((m) => m.lng);
    const span = (values) => Math.max(...values) - Math.min(...values);
    const middle = (values) => (Math.max(...values) + Math.min(...values)) / 2;
    mapRef.current?.animateToRegion({
      latitude: middle(lats),
      longitude: middle(lngs),
      latitudeDelta: Math.max(span(lats) * 1.6, 0.01),
      longitudeDelta: Math.max(span(lngs) * 1.6, 0.01),
    }, 500);
  };
  return placed.map((p) => {
    if (p.members.length > 1) {
      return (
        <Marker
          key={`${p.key}-${p.icon}-${p.color}-${p.members.length}`}
          coordinate={{ latitude: p.lat, longitude: p.lng }}
          anchor={{ x: 0.5, y: 0.5 }}
          zIndex={6}
          onPress={() => zoomIn(p)}
        >
          <ClusterPill icon={p.icon} color={p.color} count={p.members.length} />
        </Marker>
      );
    }
    return p.isOffset ? (
      <Polyline
        key={`line-${p.key}`}
        coordinates={[{ latitude: p.origLat, longitude: p.origLng }, { latitude: p.lat, longitude: p.lng }]}
        strokeColor={p.color}
        strokeWidth={1.5}
        zIndex={2}
      />
    ) : null;
  });
};

const Row = ({ children, label, color }) => (
  <View style={styles.row}>
    <View style={[styles.center, styles.symbol]}>{children}</View>
    <Text style={[styles.label, { color }]}>{label}</Text>
  </View>
);

const Dots = ({ items, color }) => (
  <View style={styles.dots}>
    {items.map((item) => (
      <View key={item.label} style={styles.dotItem}>
        <View style={[styles.dot, { backgroundColor: item.color }]} />
        <Text style={[styles.dotLabel, { color }]}>{item.label}</Text>
      </View>
    ))}
  </View>
);

// Nội dung chú giải chung cho bản đồ người dân và đội cứu hộ
export const MapLegendRows = ({ showSos = false, showAlerts = false, color = '#1E293B' }) => (
  <View style={styles.legend}>
    {showSos && (
      <>
        <Row label="Điểm SOS của người dân" color={color}><SosPin size={14} /></Row>
        <Dots
          color={color}
          items={[SOS_VERIFICATION.UNVERIFIED, SOS_VERIFICATION.CHECKING, SOS_VERIFICATION.VERIFIED]}
        />
      </>
    )}
    <Row label="Vùng sự cố, màu theo mức độ" color={color}>
      <RoundPin color={SEVERITY.CRITICAL.color} icon={ZONE.icon} size={20} />
    </Row>
    <Dots color={color} items={Object.values(SEVERITY)} />
    <Row label="Viền liền: chưa có đội" color={color}>
      <View style={[styles.ring, { borderColor: color }]} />
    </Row>
    <Row label="Viền đứt: đã có đội" color={color}>
      <View style={[styles.ring, { borderColor: color, borderStyle: 'dashed' }]} />
    </Row>
    {showAlerts && (
      <Row label="Vòng tròn không có 🎯: vùng cảnh báo" color={color}>
        <View style={[styles.ring, { borderColor: SEVERITY.HIGH.color }]} />
      </Row>
    )}
    <Row label="Đội cứu hộ" color={color}><RoundPin color={TEAM.color} icon={TEAM.icon} size={20} /></Row>
    <Row label="Báo cáo hiện trường (số: lượt vote)" color={color}>
      <RoundPin color={HAZARD_STATUS[1].color} icon={HAZARD_ICON.FLOOD} size={20} />
    </Row>
    <Text style={[styles.dotLabel, { color }]}>🌊 Ngập  🌲 Cây đổ  ⛰️ Sạt lở  ⚡ Điện  🚧 Chặn đường</Text>
    <Dots color={color} items={HAZARD_STATUS} />
    <View style={styles.row}>
      <ClusterPill icon={ZONE.icon} color={SEVERITY.CRITICAL.color} count={3} />
      <Text style={[styles.label, { color }]}>Cụm 3 điểm cùng loại, chạm để phóng to</Text>
    </View>
  </View>
);

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  glyph: { color: '#FFFFFF', fontWeight: '900', textAlign: 'center', includeFontPadding: false },
  diamond: { borderWidth: 2, borderColor: '#FFFFFF', transform: [{ rotate: '45deg' }] },
  upright: { transform: [{ rotate: '-45deg' }] },
  pill: { width: 50, height: 28, borderRadius: 14, borderWidth: 3, backgroundColor: '#FFFFFF' },
  pillText: { color: '#0F172A', fontSize: 12, fontWeight: '900', includeFontPadding: false },
  legend: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  symbol: { width: 22, height: 22 },
  ring: { width: 18, height: 18, borderRadius: 9, borderWidth: 2 },
  label: { flex: 1, fontSize: 11.5, fontWeight: '600' },
  dots: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 3 },
  dotItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotLabel: { fontSize: 10, fontWeight: '500' },
});
