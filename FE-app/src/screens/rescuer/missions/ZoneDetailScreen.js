/**
 * src/screens/rescuer/missions/ZoneDetailScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Chi tiết Vùng cứu hộ — Phiên bản nâng cấp:
 *  - Mini-Map tương tác hiển thị tâm vùng, bán kính ngập và các điểm SOS bên trong.
 *  - Chuẩn hóa tên vùng & ghi chú SOS sạch sẽ, không lộ chuỗi thô.
 *  - Thanh tiến độ nhân lực & chip loại hình khẩn cấp trực quan.
 *  - Sticky Footer cố định ở đáy với nút Dẫn đường & Tham gia vùng cứu hộ.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, RefreshControl,
  TouchableOpacity, ActivityIndicator,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import MapView, { Marker, Circle, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import { RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT } from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import {
  formatZoneDisplayName,
  parseSosDetails,
  getSeverityMeta,
  getEmergencyTypeLabel,
  getSosSupplyNeeds,
} from '../../../utils/rescuerFormatters';

const SUPPLY_LABELS = {
  water: 'Nước uống',
  food: 'Thực phẩm/mì',
  medicine: 'Thuốc men',
  life_jacket: 'Áo phao',
  blanket: 'Chăn ấm',
  clothes: 'Quần áo',
};

const ZoneDetailScreen = ({ navigation, route }) => {
  const { zoneId, zoneName: initialZoneName } = route?.params ?? {};
  const [zone, setZone] = useState(null);
  const [sosSignals, setSosSignals] = useState([]);
  const [missionsCount, setMissionsCount] = useState(0);
  const [missions, setMissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [showSosList, setShowSosList] = useState(false);

  const fetchData = useCallback(async (isRefresh = false) => {
    if (!zoneId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (isRefresh) setRefreshing(true);
    try {
      const [zoneData, sosData, missionData] = await Promise.all([
        API.zones.getDetails(zoneId),
        API.sos.getAll({ zone: zoneId }),
        API.missions.getAll({ zone_id: zoneId }),
      ]);
      setZone(zoneData);
      setSosSignals(sosData.results || []);
      const allMissions = missionData.results || [];
      const activeMissions = allMissions.filter(m =>
        ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'].includes(m.status)
      );
      setMissions(allMissions);
      setMissionsCount(activeMissions.length);
    } catch (err) {
      console.error('Fetch detail error:', err);
      setError('Không thể tải thông tin vùng cứu hộ.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [zoneId]);

  useFocusEffect(
    useCallback(() => {
      fetchData();
      const interval = setInterval(() => {
        fetchData();
      }, 10000);
      return () => clearInterval(interval);
    }, [fetchData])
  );

  const NEEDD = [
    { id: 'RESCUE', roleName: 'Đội Cứu hộ', label: 'Cứu hộ' },
    { id: 'MEDICAL', roleName: 'Đội Y tế', label: 'Y tế' },
    { id: 'FOOD', roleName: 'Đội Hậu cần', label: 'Lương thực' },
  ];

  if (loading) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <RescuerHeader showBack onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator size="large" color={RCOLORS.primary} />
          <Text style={styles.loadingText}>Đang tải chi tiết vùng cứu hộ...</Text>
        </View>
      </ScreenSafeArea>
    );
  }

  const displayZone = zone || { name: initialZoneName || 'Vùng sự cố' };
  const sevMeta = getSeverityMeta(displayZone.severity);
  const cleanZoneName = formatZoneDisplayName(displayZone.name, displayZone.description, displayZone.id);

  const lat = Number(displayZone.location_lat);
  const lng = Number(displayZone.location_lng);
  const hasValidCoords = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  const teamsNeeded = displayZone.rescuers_needed || 0;
  const remainingTeams = Math.max(0, teamsNeeded - missionsCount);
  const teamProgressPct = teamsNeeded > 0 ? Math.min(100, Math.round((missionsCount / teamsNeeded) * 100)) : 0;

  const sosEntries = sosSignals.map(sos => {
    const { cleanNote, address } = parseSosDetails(sos);
    return { id: sos.id, text: cleanNote || address };
  });
  const cleanNotes = sosEntries.map(entry => entry.text).filter(Boolean);

  const emergencyTypes = [...new Set(sosSignals.map(s => s.emergency_type).filter(Boolean))];

  const suppliesByItem = new Map();
  sosSignals.forEach(sos => {
    if (sos.status === 'CANCELLED') return;
    getSosSupplyNeeds(sos).forEach(([item, quantity]) => {
      const summary = suppliesByItem.get(item) || { total: 0, remaining: 0, unquantified: false };
      if (quantity === null) {
        summary.unquantified = true;
      } else {
        const delivered = Number(sos.supplies_delivered?.[item] || 0);
        summary.total += quantity;
        summary.remaining += Math.max(0, quantity - delivered);
      }
      suppliesByItem.set(item, summary);
    });
  });
  const suppliesText = [...suppliesByItem].map(([item, { total, remaining, unquantified }]) => {
    const label = SUPPLY_LABELS[item] || item;
    if (total === 0) return label;
    const quantities = remaining < total ? `${total} (còn ${remaining})` : total;
    return `${label}: ${quantities}${unquantified ? ' + nhu cầu chưa định lượng' : ''}`;
  }).join(', ') || 'Chưa có yêu cầu';

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader showBack onBack={() => navigation.goBack()} showAvatar={false} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => fetchData(true)} colors={[RCOLORS.primary]} />
        }
      >
        {/* ── MINI-MAP TƯƠNG TÁC HIỂN THỊ VÙNG SỰ CỐ ──────────────────────── */}
        <View style={styles.mapHeader}>
          {hasValidCoords ? (
            <MapView
              provider={PROVIDER_GOOGLE}
              style={StyleSheet.absoluteFillObject}
              initialRegion={{
                latitude: lat,
                longitude: lng,
                latitudeDelta: 0.018,
                longitudeDelta: 0.018,
              }}
              scrollEnabled={false}
              zoomEnabled={false}
              pitchEnabled={false}
            >
              <Circle
                center={{ latitude: lat, longitude: lng }}
                radius={Number(displayZone.radius_meters) || 600}
                fillColor="rgba(183, 19, 26, 0.18)"
                strokeColor={sevMeta.color}
                strokeWidth={2}
              />
              <Marker coordinate={{ latitude: lat, longitude: lng }}>
                <View style={[styles.zoneCenterPin, { backgroundColor: sevMeta.color }]}>
                  <MaterialCommunityIcons name="map-marker-alert" size={18} color="#FFF" />
                </View>
              </Marker>
              {sosSignals
                .filter(s => Number.isFinite(Number(s.location_lat)) && Number.isFinite(Number(s.location_lng)))
                .slice(0, 12)
                .map(s => (
                  <Marker
                    key={`z-sos-${s.id}`}
                    coordinate={{ latitude: Number(s.location_lat), longitude: Number(s.location_lng) }}
                  >
                    <View style={styles.miniSosDot} />
                  </Marker>
                ))}
            </MapView>
          ) : (
            <View style={styles.zoneVisual}>
              <MaterialCommunityIcons name="map-marker-radius-outline" size={64} color="rgba(255,255,255,0.75)" />
            </View>
          )}

          <View style={[styles.levelBadge, { backgroundColor: sevMeta.color }]}>
            <MaterialCommunityIcons name={sevMeta.icon} size={14} color="#FFF" />
            <Text style={styles.levelBadgeText}>{sevMeta.shortLabel}</Text>
          </View>

          <View style={styles.zoneNameOverlay}>
            <Text style={styles.zoneNameText} numberOfLines={2}>{cleanZoneName}</Text>
            {hasValidCoords && (
              <Text style={styles.coordSub}>
                Tọa độ: {lat.toFixed(5)}, {lng.toFixed(5)}
                {displayZone.sector_code ? ` · Mã ${displayZone.sector_code}` : ''}
              </Text>
            )}
          </View>
        </View>

        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{error}</Text>
          </View>
        ) : null}

        {/* ── THẺ TỔNG QUAN TÌNH HÌNH ──────────────────────────────────────── */}
        <View style={styles.demandCard}>
          <View style={styles.demandTopRow}>
            <View>
              <Text style={styles.demandLabel}>SỐ NGƯỜI CẦN CỨU TRONG VÙNG</Text>
              <Text style={styles.demandNumber}>
                {displayZone.people_affected || sosSignals.reduce((sum, s) => sum + (s.people_count || 1), 0)} Người
              </Text>
            </View>

            <TouchableOpacity
              style={styles.sosMini}
              onPress={() => setShowSosList(true)}
            >
              <MaterialCommunityIcons name="alert-decagram" size={16} color="#FFF" />
              <Text style={styles.sosMiniText}>{sosSignals.length} SOS</Text>
            </TouchableOpacity>
          </View>

          {emergencyTypes.length > 0 && (
            <View style={styles.typeChipsRow}>
              {emergencyTypes.map(t => (
                <View key={t} style={styles.typeChip}>
                  <Text style={styles.typeChipText}>{getEmergencyTypeLabel(t)}</Text>
                </View>
              ))}
            </View>
          )}

          <View style={styles.noteBox}>
            <Text style={styles.demandUrgent}>Tình hình thực địa:</Text>
            <Text style={styles.demandDesc}>
              {cleanNotes.length > 0
                ? cleanNotes[0]
                : (displayZone.description || 'Chưa có mô tả chi tiết.')}
              {cleanNotes.length > 1 ? ` (+${cleanNotes.length - 1} báo cáo khác)` : ''}
            </Text>
            {sosSignals.some(s => s.fake_sos_warning) && (
              <View style={{ marginTop: 8, padding: 8, borderRadius: 8, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#991B1B' }}>
                  ⚠️ {sosSignals.find(s => s.fake_sos_warning)?.fake_sos_warning}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* ── ĐỘI NGŨ & TIẾN ĐỘ NHÂN LỰC ──────────────────────────────────── */}
        <View style={styles.personnelCard}>
          <View style={styles.personnelTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.personnelHeaderTitle}>ĐỘI NGŨ & ĐIỀU PHỐI LỰC LƯỢNG</Text>
              <Text style={styles.personnelSubTitle}>
                {remainingTeams > 0
                  ? `Cần điều động thêm ${remainingTeams} đội cứu hộ`
                  : 'Đã đủ quân số theo yêu cầu'}
              </Text>
            </View>
            <View
              style={[
                styles.personnelStatus,
                { backgroundColor: missionsCount >= teamsNeeded && teamsNeeded > 0 ? '#DCFCE7' : '#FEF2F2' },
              ]}
            >

              <Text
                style={[
                  styles.personnelStatusText,
                  { color: missionsCount >= teamsNeeded && teamsNeeded > 0 ? '#15803D' : RCOLORS.primary },
                ]}
              >
                {teamsNeeded > 0 ? `${missionsCount}/${teamsNeeded} ĐỘI` : `${missionsCount} ĐỘI`}
              </Text>
            </View>
          </View>

          <View style={styles.progressBarBg}>
            <View
              style={[
                styles.progressBarFill,
                {
                  width: `${teamProgressPct}%`,
                  backgroundColor: missionsCount >= teamsNeeded && teamsNeeded > 0 ? '#16A34A' : RCOLORS.primary,
                },
              ]}
            />
          </View>
          <Text style={styles.personnelSubTitle}>
            Cần tiếp tế:{' '}
            <Text style={{ fontWeight: '700', color: suppliesByItem.size > 0 ? RCOLORS.primary : RCOLORS.textSecondary }}>
              {suppliesText}
            </Text>
          </Text>
          <View style={styles.needBreakdown}>
            {NEEDD.map(n => {
              const isRequested = sosSignals.some(s => s.emergency_type?.toUpperCase() === n.id.toUpperCase());
              const activeCount = missions.filter(m => {
                const r = m.role?.toLowerCase() || '';
                return (
                  (r.includes(n.label.toLowerCase()) || r.includes(n.roleName.toLowerCase())) &&
                  ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'].includes(m.status)
                );
              }).length;

              return (
                <View key={n.id} style={styles.needRow}>
                  <Text style={styles.needRoleName}>{n.roleName}</Text>
                  <Text style={[styles.needStatusText, isRequested && activeCount === 0 && { color: RCOLORS.primary, fontWeight: '700' }]}>
                    {activeCount > 0 ? `Đã có ${activeCount} đội` : isRequested ? 'Đang thiếu đội' : 'Dự phòng'}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>

      {/* ── STICKY FOOTER HÀNH ĐỘNG ───────────────────────────────────────── */}
      <View style={styles.stickyFooter}>
        {hasValidCoords && (
          <TouchableOpacity
            style={styles.navFooterBtn}
            onPress={() =>
              navigation.navigate('MapTab', {
                screen: 'MissionNavScreen',
                params: { targetLat: lat, targetLng: lng, zoneName: cleanZoneName },
              })
            }
          >
            <MaterialCommunityIcons name="navigation-variant" size={20} color="#0F172A" />
            <Text style={styles.navFooterText}>Dẫn đường</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.joinButton}
          onPress={() =>
            navigation.navigate('JoinConfirmScreen', {
              zoneId: displayZone.id,
              zoneName: cleanZoneName,
              missionsCount,
              rescuersNeeded: displayZone.rescuers_needed,
            })
          }
        >
          <MaterialCommunityIcons name="lightning-bolt" size={20} color="#FDE047" />
          <Text style={styles.joinText}>THAM GIA VÙNG CỨU HỘ</Text>
        </TouchableOpacity>
      </View>

      <CustomModal
        visible={showSosList}
        title={`Chi tiết ${sosEntries.length} tín hiệu SOS`}
        message={sosEntries.length === 0 ? 'Chưa có tín hiệu SOS trong vùng.' : ''}
        confirmText="Đóng"
        onConfirm={() => setShowSosList(false)}
        onCancel={() => setShowSosList(false)}
      >
        {sosEntries.length > 0 && (
          <ScrollView style={styles.sosList} contentContainerStyle={styles.sosListContent}>
            {sosEntries.map(({ id, text }, index) => (
              <View key={id} style={styles.sosListRow}>
                <Text style={styles.sosListNumber}>{index + 1}.</Text>
                <Text style={styles.sosListText}>
                  {text ? text.replace(/\s*\r?\n\s*/g, ' ') : 'Chưa có thông tin hiện trường.'}
                </Text>
              </View>
            ))}
          </ScrollView>
        )}
      </CustomModal>
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary },
  content: { paddingBottom: 100, gap: RSPACING.md },

  mapHeader: { height: 220, position: 'relative', overflow: 'hidden', backgroundColor: '#1E293B' },
  zoneVisual: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', paddingBottom: 40 },
  zoneCenterPin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: '#FFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniSosDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#EF4444',
    borderWidth: 2,
    borderColor: '#FFF',
  },
  levelBadge: {
    position: 'absolute',
    top: 14,
    left: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RRADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  levelBadgeText: { color: '#FFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.4 },
  zoneNameOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: 'rgba(15, 23, 42, 0.84)',
  },
  zoneNameText: { color: '#FFF', fontSize: 19, fontWeight: '800', lineHeight: 24 },
  coordSub: { color: '#CBD5E1', fontSize: 11, marginTop: 3, fontWeight: '500' },

  errorBanner: { marginHorizontal: 16, padding: 12, borderRadius: 10, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5' },
  errorBannerText: { color: RCOLORS.primary, fontSize: 13, fontWeight: '600' },

  demandCard: {
    marginHorizontal: RLAYOUT.screenPadding,
    backgroundColor: RCOLORS.bgWhite,
    borderRadius: 16,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...RSHADOWS.card,
  },
  demandTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  demandLabel: { fontSize: 11, fontWeight: '700', color: RCOLORS.textSecondary, letterSpacing: 0.6 },
  demandNumber: { fontSize: 24, fontWeight: '900', color: RCOLORS.textPrimary, marginTop: 2 },
  sosMini: {
    backgroundColor: RCOLORS.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sosMiniText: { color: '#FFF', fontSize: 13, fontWeight: '800' },
  sosList: { width: '100%', maxHeight: 280, flexGrow: 0, flexShrink: 1, marginBottom: 18 },
  sosListContent: { gap: 8 },
  sosListRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  sosListNumber: { minWidth: 24, color: RCOLORS.primary, fontSize: 14, fontWeight: '800', lineHeight: 20 },
  sosListText: { flex: 1, color: RCOLORS.textPrimary, fontSize: 14, lineHeight: 20, textAlign: 'left' },

  typeChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  typeChip: { backgroundColor: '#EFF6FF', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: '#BFDBFE' },
  typeChipText: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },

  noteBox: { backgroundColor: '#F8FAFC', padding: 12, borderRadius: 10, gap: 4, borderWidth: 1, borderColor: '#E2E8F0' },
  demandUrgent: { fontSize: 12, fontWeight: '800', color: RCOLORS.primary },
  demandDesc: { fontSize: 13, color: '#334155', lineHeight: 19 },

  personnelCard: {
    marginHorizontal: RLAYOUT.screenPadding,
    backgroundColor: RCOLORS.bgWhite,
    borderRadius: 16,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...RSHADOWS.card,
  },
  personnelTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  personnelHeaderTitle: { fontSize: 12, fontWeight: '800', color: RCOLORS.textSecondary, letterSpacing: 0.5 },
  personnelSubTitle: { fontSize: 14, fontWeight: '700', color: RCOLORS.textPrimary, marginTop: 2 },
  personnelStatus: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center' },
  personnelStatusText: { fontSize: 12, fontWeight: '900' },

  progressBarBg: { height: 8, backgroundColor: '#F1F5F9', borderRadius: 999, overflow: 'hidden' },
  progressBarFill: { height: '100%', borderRadius: 999 },

  needBreakdown: { gap: 8, marginTop: 2 },
  needRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  needRoleName: { fontSize: 13, fontWeight: '600', color: '#334155' },
  needStatusText: { fontSize: 12, color: '#64748B', fontWeight: '600' },

  stickyFooter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    gap: 10,
  },
  navFooterBtn: {
    height: 48,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  navFooterText: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  joinButton: {
    flex: 1,
    height: 48,
    backgroundColor: RCOLORS.primary,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...RSHADOWS.redGlow,
  },
  joinText: { color: '#FFF', fontSize: 14, fontWeight: '800', letterSpacing: 0.4 },
});

export default ZoneDetailScreen;
