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
  TouchableOpacity, ActivityIndicator, Modal, Linking,
} from 'react-native';
import * as Location from 'expo-location';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import MapView, { Marker, Circle, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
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
  rice: 'Lương khô/Gạo',
  medicine: 'Thuốc men',
  first_aid: 'Bộ sơ cứu',
  oxygen: 'Bình oxy',
  life_jacket: 'Áo phao',
  rescue_rope: 'Dây cứu sinh',
  flashlight: 'Đèn pin/Bộ đàm',
  blanket: 'Chăn ấm',
  clothes: 'Quần áo',
};

const SOS_STATUS_META = {
  PENDING: { label: 'Chờ xử lý', bg: '#FEF3C7', color: '#B45309' },
  ACKNOWLEDGED: { label: 'Đã tiếp nhận', bg: '#DBEAFE', color: '#1D4ED8' },
  IN_PROGRESS: { label: 'Đang xử lý', bg: '#E0E7FF', color: '#4338CA' },
  RESOLVED: { label: 'Đã giải quyết', bg: '#DCFCE7', color: '#15803D' },
  CANCELLED: { label: 'Đã hủy', bg: '#F1F5F9', color: '#475569' },
};

const VERIFY_STATUS_META = {
  VERIFIED: { label: 'Đã xác minh', bg: '#DCFCE7', color: '#15803D' },
  CHECKING: { label: 'Đang kiểm tra', bg: '#E0F2FE', color: '#0369A1' },
  UNVERIFIED: { label: 'Chưa xác minh', bg: '#FEF3C7', color: '#B45309' },
  INCORRECT: { label: 'Tin giả / Hủy', bg: '#FEE2E2', color: '#B91C1C' },
};

const TRUST_TIER_META = {
  AUTO_VERIFIED: { label: 'Tin cậy cao', bg: '#DCFCE7', color: '#15803D' },
  NEED_REVIEW: { label: 'Cần kiểm tra', bg: '#FEF3C7', color: '#B45309' },
  AUTO_REJECTED: { label: 'Nghi tin giả', bg: '#FEE2E2', color: '#B91C1C' },
};

const haversineKm = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const formatDistanceLabel = (km) => {
  if (!Number.isFinite(km)) return null;
  if (km < 1) return `${Math.max(10, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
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
  const [userLocation, setUserLocation] = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') return;
        const last = await Location.getLastKnownPositionAsync().catch(() => null);
        if (active && last?.coords) setUserLocation(last.coords);
        const cur = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (active && cur?.coords) setUserLocation(cur.coords);
      } catch {
        // Ignore GPS errors; distance is optional.
      }
    })();
    return () => { active = false; };
  }, []);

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
  const distanceKm =
    hasValidCoords && userLocation
      ? haversineKm(userLocation.latitude, userLocation.longitude, lat, lng)
      : null;
  const distanceText = formatDistanceLabel(distanceKm);

  const teamsNeeded = displayZone.rescuers_needed || 0;
  const remainingTeams = Math.max(0, teamsNeeded - missionsCount);
  const teamProgressPct = teamsNeeded > 0 ? Math.min(100, Math.round((missionsCount / teamsNeeded) * 100)) : 0;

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

          {distanceText && (
            <View style={styles.distanceBadge}>
              <MaterialCommunityIcons name="map-marker-distance" size={14} color="#FFF" />
              <Text style={styles.distanceBadgeText}>Cách {distanceText}</Text>
            </View>
          )}

          <View style={styles.zoneNameOverlay}>
            <Text style={styles.zoneNameText} numberOfLines={2}>{cleanZoneName}</Text>
            {hasValidCoords && (
              <Text style={styles.coordSub}>
                Tọa độ: {lat.toFixed(5)}, {lng.toFixed(5)}
                {distanceText ? ` · Cách bạn ${distanceText}` : ''}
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
            <View style={{ flex: 1 }}>
              <Text style={styles.demandLabel}>SỐ NGƯỜI CẦN CỨU TRONG VÙNG</Text>
              <Text style={styles.demandNumber}>
                {displayZone.people_affected || sosSignals.reduce((sum, s) => sum + (s.people_count || 1), 0)} Người
              </Text>
              {distanceText && (
                <Text style={styles.demandDistance}>📍 Khoảng cách từ vị trí của bạn: {distanceText}</Text>
              )}
            </View>

            <TouchableOpacity
              style={styles.sosMini}
              activeOpacity={0.85}
              onPress={() => setShowSosList(true)}
            >
              <MaterialCommunityIcons name="alert-decagram" size={16} color="#FFF" />
              <Text style={styles.sosMiniText}>{sosSignals.length} SOS</Text>
              <MaterialCommunityIcons name="chevron-right" size={16} color="#FFF" />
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

      <Modal
        visible={showSosList}
        animationType="slide"
        transparent
        onRequestClose={() => setShowSosList(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFillObject}
            activeOpacity={1}
            onPress={() => setShowSosList(false)}
          />
          <SafeAreaView edges={['bottom']} style={styles.sosModalSheet}>
            <View style={styles.sosModalHandle} />
            <View style={styles.sosModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sosModalTitle}>Danh sách SOS trong vùng ({sosSignals.length})</Text>
                <Text style={styles.sosModalSub} numberOfLines={1}>{cleanZoneName}</Text>
              </View>
              <TouchableOpacity style={styles.sosModalCloseBtn} onPress={() => setShowSosList(false)}>
                <MaterialCommunityIcons name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.sosList}
              contentContainerStyle={styles.sosListContent}
              showsVerticalScrollIndicator={false}
            >
              {sosSignals.length === 0 ? (
                <View style={styles.sosEmptyBox}>
                  <MaterialCommunityIcons name="shield-check-outline" size={40} color={RCOLORS.textHint} />
                  <Text style={styles.sosEmptyText}>Chưa có tín hiệu SOS nào trong vùng này.</Text>
                </View>
              ) : (
                sosSignals.map((sos, index) => {
                  const { cleanNote, address } = parseSosDetails(sos);
                  const sMeta = SOS_STATUS_META[sos.status] || { label: sos.status || 'Chờ xử lý', bg: '#F1F5F9', color: '#475569' };
                  const vMeta = VERIFY_STATUS_META[sos.verification_status || 'UNVERIFIED'] || VERIFY_STATUS_META.UNVERIFIED;
                  const tMeta = sos.trust_tier ? TRUST_TIER_META[sos.trust_tier] : null;
                  const supplyItems = getSosSupplyNeeds(sos).map(([item, qty]) => {
                    const label = SUPPLY_LABELS[item] || item;
                    return qty ? `${label} (${qty})` : label;
                  });
                  const senderName = sos.contact_name || sos.citizen_name || 'Người dân cần cứu trợ';
                  const phone = sos.contact_phone || '';
                  const sosDistance =
                    userLocation && Number.isFinite(Number(sos.location_lat)) && Number.isFinite(Number(sos.location_lng))
                      ? formatDistanceLabel(
                        haversineKm(userLocation.latitude, userLocation.longitude, Number(sos.location_lat), Number(sos.location_lng))
                      )
                      : null;

                  return (
                    <View
                      key={sos.id || index}
                      style={[styles.sosItemCard, sos.fake_sos_warning && styles.sosItemCardWarn]}
                    >
                      <View style={styles.sosItemTop}>
                        <Text style={styles.sosItemIndex}>#{index + 1}</Text>
                        <Text style={styles.sosItemName} numberOfLines={1}>{senderName}</Text>
                        <Text style={styles.sosItemPeople}>👥 {sos.people_count || 1} người</Text>
                      </View>

                      <View style={styles.sosBadgeRow}>
                        <View style={[styles.sosBadge, { backgroundColor: '#EFF6FF' }]}>
                          <Text style={[styles.sosBadgeText, { color: '#1D4ED8' }]}>
                            {getEmergencyTypeLabel(sos.emergency_type)}
                          </Text>
                        </View>
                        <View style={[styles.sosBadge, { backgroundColor: sMeta.bg }]}>
                          <Text style={[styles.sosBadgeText, { color: sMeta.color }]}>{sMeta.label}</Text>
                        </View>
                        <View style={[styles.sosBadge, { backgroundColor: vMeta.bg }]}>
                          <Text style={[styles.sosBadgeText, { color: vMeta.color }]}>{vMeta.label}</Text>
                        </View>
                        {tMeta && (
                          <View style={[styles.sosBadge, { backgroundColor: tMeta.bg }]}>
                            <Text style={[styles.sosBadgeText, { color: tMeta.color }]}>{tMeta.label}</Text>
                          </View>
                        )}
                      </View>

                      {!!sos.fake_sos_warning && (
                        <View style={styles.sosWarnBox}>
                          <Text style={styles.sosWarnText}>⚠️ {sos.fake_sos_warning}</Text>
                        </View>
                      )}

                      {!!address && (
                        <Text style={styles.sosInfoLine}>
                          📍 {address}{sosDistance ? ` (cách ${sosDistance})` : ''}
                        </Text>
                      )}
                      {!address && sosDistance && (
                        <Text style={styles.sosInfoLine}>📍 Cách vị trí của bạn: {sosDistance}</Text>
                      )}

                      <Text style={styles.sosNoteLine}>
                        📝 {cleanNote || 'Chưa có mô tả chi tiết.'}
                      </Text>

                      {supplyItems.length > 0 && (
                        <Text style={styles.sosSupplyLine}>
                          📦 Tiếp tế cần: {supplyItems.join(', ')}
                        </Text>
                      )}

                      <View style={styles.sosItemFooter}>
                        <Text style={styles.sosTimeText}>
                          {sos.sent_at ? new Date(sos.sent_at).toLocaleString('vi-VN') : ''}
                        </Text>
                        {!!phone && (
                          <TouchableOpacity
                            style={styles.sosCallBtn}
                            onPress={() => Linking.openURL(`tel:${phone}`)}
                          >
                            <MaterialCommunityIcons name="phone" size={14} color="#FFF" />
                            <Text style={styles.sosCallText}>{phone}</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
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
  distanceBadge: {
    position: 'absolute',
    top: 14,
    right: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RRADIUS.full,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  distanceBadgeText: { color: '#FFF', fontSize: 11, fontWeight: '700' },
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
  demandDistance: { fontSize: 12, fontWeight: '700', color: RCOLORS.bgBlue, marginTop: 4 },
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
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.55)', justifyContent: 'flex-end' },
  sosModalSheet: {
    maxHeight: '84%',
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: 'hidden',
    paddingTop: 8,
  },
  sosModalHandle: { width: 42, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', alignSelf: 'center', marginBottom: 6 },
  sosModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sosModalTitle: { fontSize: 16, fontWeight: '800', color: RCOLORS.textPrimary },
  sosModalSub: { fontSize: 12, color: RCOLORS.textSecondary, marginTop: 2 },
  sosModalCloseBtn: { padding: 6, borderRadius: 999, backgroundColor: '#F1F5F9' },
  sosList: { width: '100%', flexGrow: 0, flexShrink: 1 },
  sosListContent: { padding: 14, gap: 12, paddingBottom: 28 },
  sosEmptyBox: { padding: 32, alignItems: 'center', gap: 8 },
  sosEmptyText: { fontSize: 13, color: RCOLORS.textSecondary },
  sosItemCard: {
    backgroundColor: '#FFF',
    borderRadius: 14,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...RSHADOWS.card,
  },
  sosItemCardWarn: { borderColor: '#FCA5A5', backgroundColor: '#FFFBFB' },
  sosItemTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sosItemIndex: { fontSize: 13, fontWeight: '900', color: RCOLORS.primary },
  sosItemName: { flex: 1, fontSize: 15, fontWeight: '800', color: RCOLORS.textPrimary },
  sosItemPeople: { fontSize: 12, fontWeight: '700', color: '#475569' },
  sosBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sosBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  sosBadgeText: { fontSize: 11, fontWeight: '700' },
  sosWarnBox: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 8, padding: 8 },
  sosWarnText: { fontSize: 12, fontWeight: '700', color: '#991B1B' },
  sosInfoLine: { fontSize: 12, color: '#334155', lineHeight: 18 },
  sosNoteLine: { fontSize: 13, color: '#0F172A', lineHeight: 19, backgroundColor: '#F8FAFC', padding: 8, borderRadius: 8 },
  sosSupplyLine: { fontSize: 12, fontWeight: '700', color: RCOLORS.primary },
  sosItemFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  sosTimeText: { fontSize: 11, color: RCOLORS.textHint },
  sosCallBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#16A34A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  sosCallText: { fontSize: 12, fontWeight: '800', color: '#FFF' },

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
