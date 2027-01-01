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
  TouchableOpacity, ActivityIndicator, Modal,
} from 'react-native';
import * as Location from 'expo-location';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import MapView, { Marker, Circle, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import { useAuth } from '../../../context/AuthContext';
import { RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT } from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import {
  formatZoneDisplayName,
  parseSosDetails,
  getSeverityMeta,
  getEmergencyTypeLabel,
  getSosSupplyNeeds,
} from '../../../utils/rescuerFormatters';
import { getSosVerification, SOS_STATUS } from '../../../constants/symbols';
import SosInfo from '../../../components/rescuer/common/SosInfo';
import { P } from '../../../constants/palette';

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

const TRUST_TIER_META = {
  AUTO_VERIFIED: { label: 'Tin cậy cao' },
  NEED_REVIEW: { label: 'Cần kiểm tra' },
  AUTO_REJECTED: { label: 'Nghi tin giả' },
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
  const { userInfo } = useAuth();
  const [zone, setZone] = useState(null);
  const [sosSignals, setSosSignals] = useState([]);
  const [missionsCount, setMissionsCount] = useState(0);
  const [missions, setMissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [showSosList, setShowSosList] = useState(false);
  const [showDutyModal, setShowDutyModal] = useState(false);
  const [pendingOtherInvite, setPendingOtherInvite] = useState(null);
  const [showPendingInviteModal, setShowPendingInviteModal] = useState(false);
  const [isOnDuty, setIsOnDuty] = useState(
    Boolean(userInfo?.rescuer_profile?.is_on_duty ?? userInfo?.profile?.is_on_duty)
  );
  const [userLocation, setUserLocation] = useState(null);

  useEffect(() => {
    setIsOnDuty(Boolean(userInfo?.rescuer_profile?.is_on_duty ?? userInfo?.profile?.is_on_duty));
  }, [userInfo?.rescuer_profile?.is_on_duty, userInfo?.profile?.is_on_duty]);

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
      const [zoneData, sosData, missionData, profileData, myMissionsData] = await Promise.all([
        API.zones.getDetails(zoneId),
        API.sos.getAll({ zone: zoneId }),
        API.missions.getAll({ zone_id: zoneId }),
        userInfo?.id ? API.rescuers.getProfile(userInfo.id).catch(() => null) : Promise.resolve(null),
        userInfo?.id ? API.missions.getAll({ rescuer_id: userInfo.id }).catch(() => ({ results: [] })) : Promise.resolve({ results: [] }),
      ]);
      setZone(zoneData);
      setSosSignals((sosData.results || []).filter(s => !['CANCELLED', 'RESOLVED'].includes(s.status)));
      const allMissions = missionData.results || [];
      const activeMissions = allMissions.filter(m =>
        ['ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'].includes(m.status)
      );
      setMissions(allMissions);
      setMissionsCount(activeMissions.length);
      if (profileData && typeof profileData.is_on_duty === 'boolean') {
        setIsOnDuty(profileData.is_on_duty);
      }
      const otherInvite = (myMissionsData.results || []).find(
        m => m.status === 'PENDING_ACCEPTANCE' && String(m.zone) !== String(zoneId)
      ) || null;
      setPendingOtherInvite(otherInvite);
    } catch (err) {
      console.error('Fetch detail error:', err);
      setError('Không thể tải thông tin vùng cứu hộ.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [zoneId, userInfo?.id]);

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
        <RescuerHeader showBack onBack={() => navigation.goBack()} title="Chi tiết khu vực" />
        <View style={styles.center}>
          <ActivityIndicator size="large" color={RCOLORS.action} />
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
      <RescuerHeader showBack onBack={() => navigation.goBack()} title="Chi tiết khu vực" showAvatar={false} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => fetchData(true)} colors={[RCOLORS.action]} />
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
                  <MaterialCommunityIcons name="map-marker-alert" size={18} color={P.white} />
                </View>
              </Marker>
              {sosSignals
                .filter(s => Number(s.location_lat) && Number(s.location_lng))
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
            <MaterialCommunityIcons name={sevMeta.icon} size={14} color={P.white} />
            <Text style={styles.levelBadgeText}>{sevMeta.shortLabel}</Text>
          </View>

          {distanceText && (
            <View style={styles.distanceBadge}>
              <MaterialCommunityIcons name="map-marker-distance" size={14} color={P.white} />
              <Text style={styles.distanceBadgeText}>Cách {distanceText}</Text>
            </View>
          )}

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
            <View style={{ flex: 1 }}>
              <Text style={styles.demandLabel}>Số người cần cứu trong vùng</Text>
              <Text style={styles.demandNumber}>
                {displayZone.people_affected || sosSignals.reduce((sum, s) => sum + (s.people_count || 1), 0)} Người
              </Text>
            </View>

            <TouchableOpacity
              style={styles.sosMini}
              activeOpacity={0.85}
              onPress={() => setShowSosList(true)}
            >
              <Text style={styles.sosMiniText}>Xem {sosSignals.length} SOS</Text>
              <MaterialCommunityIcons name="chevron-right" size={16} color={RCOLORS.action} />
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
              <Text style={styles.personnelHeaderTitle}>Đội ngũ & điều phối lực lượng</Text>
              <Text style={styles.personnelSubTitle}>
                {remainingTeams > 0
                  ? `Cần điều động thêm ${remainingTeams} đội cứu hộ`
                  : 'Đã đủ quân số theo yêu cầu'}
              </Text>
            </View>
            <View
              style={[
                styles.personnelStatus,
                { backgroundColor: missionsCount >= teamsNeeded && teamsNeeded > 0 ? P.green100 : P.red50 },
              ]}
            >

              <Text
                style={[
                  styles.personnelStatusText,
                  { color: missionsCount >= teamsNeeded && teamsNeeded > 0 ? P.green700 : RCOLORS.primary },
                ]}
              >
                {teamsNeeded > 0 ? `${missionsCount}/${teamsNeeded} đội` : `${missionsCount} đội`}
              </Text>
            </View>
          </View>

          <View style={styles.progressBarBg}>
            <View
              style={[
                styles.progressBarFill,
                {
                  width: `${teamProgressPct}%`,
                  backgroundColor: missionsCount >= teamsNeeded && teamsNeeded > 0 ? P.green600 : RCOLORS.primary,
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
                  ['ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'].includes(m.status)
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
            <MaterialCommunityIcons name="navigation-variant" size={20} color={P.slate900} />
            <Text style={styles.navFooterText}>Dẫn đường</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.joinButton}
          onPress={() => {
            if (!isOnDuty) {
              setShowDutyModal(true);
              return;
            }
            if (pendingOtherInvite) {
              setShowPendingInviteModal(true);
              return;
            }
            navigation.navigate('JoinConfirmScreen', {
              zoneId: displayZone.id,
              zoneName: cleanZoneName,
              missionsCount,
              rescuersNeeded: displayZone.rescuers_needed,
            });
          }}
        >
          <MaterialCommunityIcons name="lightning-bolt" size={20} color={P.amber200} />
          <Text style={styles.joinText}>Tham gia vùng cứu hộ</Text>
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
                <MaterialCommunityIcons name="close" size={22} color={P.slate600} />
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
                  const sMeta = SOS_STATUS[sos.status] || { label: sos.status || 'Chờ xử lý' };
                  const vMeta = getSosVerification(sos.verification_status);
                  const tMeta = sos.trust_tier ? TRUST_TIER_META[sos.trust_tier] : null;
                  const supplyItems = getSosSupplyNeeds(sos).map(([item, qty]) => {
                    const label = SUPPLY_LABELS[item] || item;
                    return qty ? `${label} (${qty})` : label;
                  });
                  const senderName = sos.contact_name || sos.citizen_name || 'Người dân cần cứu trợ';
                  const sosDistance =
                    userLocation && Number(sos.location_lat) && Number(sos.location_lng)
                      ? formatDistanceLabel(
                        haversineKm(userLocation.latitude, userLocation.longitude, Number(sos.location_lat), Number(sos.location_lng))
                      )
                      : null;

                  return (
                    <View key={sos.id || index} style={styles.sosItemCard}>
                      <SosInfo
                        title={`${index + 1}. ${getEmergencyTypeLabel(sos.emergency_type)}`}
                        people={sos.people_count}
                        meta={[
                          sMeta.label,
                          vMeta.label,
                          tMeta?.label,
                          sos.sent_at && new Date(sos.sent_at).toLocaleString('vi-VN'),
                        ]}
                        address={address
                          ? `${address}${sosDistance ? ` (cách ${sosDistance})` : ''}`
                          : (sosDistance && `Cách bạn ${sosDistance}`)}
                        note={`${senderName}: ${cleanNote || 'chưa có mô tả chi tiết.'}`}
                        supplies={supplyItems.join(', ')}
                        warning={sos.fake_sos_warning}
                      />
                    </View>
                  );
                })
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      <CustomModal
        visible={showDutyModal}
        type="warning"
        title="Cần đổi trạng thái đội để tham gia"
        message="Đội cứu hộ hiện đang tạm ngừng hỗ trợ (OFF). Vui lòng đổi trạng thái đội sang Sẵn sàng hỗ trợ (ON) trong hồ sơ để tham gia vùng cứu hộ."
        confirmText="Mở hồ sơ"
        cancelText="Đóng"
        onConfirm={() => {
          setShowDutyModal(false);
          navigation.navigate('RescuerProfileScreen');
        }}
        onCancel={() => setShowDutyModal(false)}
      />

      <CustomModal
        visible={showPendingInviteModal}
        type="warning"
        title="Đang có lời mời tham gia khu vực khác"
        message={`Bạn đang được gửi lời mời tham gia khu vực khác${pendingOtherInvite?.zone_name ? ` (${pendingOtherInvite.zone_name})` : ''} nên bạn cần hủy lời mời đó thì mới tham gia được zone này.`}
        confirmText="Xem lời mời"
        cancelText="Đóng"
        onConfirm={async () => {
          const invite = pendingOtherInvite;
          setShowPendingInviteModal(false);
          try {
            const alertsRes = await API.alerts.getAll({ is_active: 'true' });
            const alerts = alertsRes?.results || [];
            const matchedAlert = alerts
              .filter(a => a.category === 'team_assigned')
              .sort((a, b) => new Date(b.published_at || b.created_at || 0) - new Date(a.published_at || a.created_at || 0))
              .find(a => !invite?.zone || String(a.zone) === String(invite.zone));
            if (matchedAlert?.id) {
              navigation.navigate('AlertDetail', { alertId: matchedAlert.id });
              return;
            }
          } catch {
            // Fallback below if alerts lookup fails.
          }
          navigation.navigate('AlertsTab');
        }}
        onCancel={() => setShowPendingInviteModal(false)}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary },
  content: { paddingBottom: 100, gap: RSPACING.md },

  mapHeader: { height: 220, position: 'relative', overflow: 'hidden', backgroundColor: P.slate800 },
  zoneVisual: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', paddingBottom: 40 },
  zoneCenterPin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniSosDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: P.red600,
    borderWidth: 2,
    borderColor: P.white,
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
  levelBadgeText: { color: P.white, fontSize: 12, fontWeight: '800' },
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
  distanceBadgeText: { color: P.white, fontSize: 12, fontWeight: '700' },
  zoneNameOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: 'rgba(15, 23, 42, 0.84)',
  },
  zoneNameText: { color: P.white, fontSize: 19, fontWeight: '800', lineHeight: 24 },
  coordSub: { color: P.slate300, fontSize: 12, marginTop: 3, fontWeight: '500' },

  errorBanner: { marginHorizontal: 16, padding: 12, borderRadius: 10, backgroundColor: P.red50, borderWidth: 1, borderColor: P.red300 },
  errorBannerText: { color: RCOLORS.primary, fontSize: 13, fontWeight: '600' },

  demandCard: {
    marginHorizontal: RLAYOUT.screenPadding,
    backgroundColor: RCOLORS.bgWhite,
    borderRadius: 16,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: P.slate200,
    ...RSHADOWS.card,
  },
  demandTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  demandLabel: { fontSize: 12, fontWeight: '700', color: RCOLORS.textSecondary },
  demandNumber: { fontSize: 24, fontWeight: '900', color: RCOLORS.textPrimary, marginTop: 2 },
  sosMini: {
    borderWidth: 1,
    borderColor: P.slate300,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sosMiniText: { color: RCOLORS.action, fontSize: 13, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.55)', justifyContent: 'flex-end' },
  sosModalSheet: {
    maxHeight: '84%',
    backgroundColor: P.slate50,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: 'hidden',
    paddingTop: 8,
  },
  sosModalHandle: { width: 42, height: 4, borderRadius: 2, backgroundColor: P.slate300, alignSelf: 'center', marginBottom: 6 },
  sosModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: P.white,
    borderBottomWidth: 1,
    borderBottomColor: P.slate200,
  },
  sosModalTitle: { fontSize: 16, fontWeight: '800', color: RCOLORS.textPrimary },
  sosModalSub: { fontSize: 12, color: RCOLORS.textSecondary, marginTop: 2 },
  sosModalCloseBtn: { padding: 6, borderRadius: 999, backgroundColor: P.slate100 },
  sosList: { width: '100%', flexGrow: 0, flexShrink: 1 },
  sosListContent: { padding: 14, gap: 12, paddingBottom: 28 },
  sosEmptyBox: { padding: 32, alignItems: 'center', gap: 8 },
  sosEmptyText: { fontSize: 13, color: RCOLORS.textSecondary },
  sosItemCard: {
    backgroundColor: P.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: P.slate200,
  },

  typeChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  typeChip: { backgroundColor: P.slate100, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  typeChipText: { fontSize: 12, fontWeight: '600', color: P.slate700 },

  noteBox: { backgroundColor: P.slate50, padding: 12, borderRadius: 10, gap: 4, borderWidth: 1, borderColor: P.slate200 },
  demandUrgent: { fontSize: 12, fontWeight: '800', color: RCOLORS.primary },
  demandDesc: { fontSize: 13, color: P.slate700, lineHeight: 19 },

  personnelCard: {
    marginHorizontal: RLAYOUT.screenPadding,
    backgroundColor: RCOLORS.bgWhite,
    borderRadius: 16,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: P.slate200,
    ...RSHADOWS.card,
  },
  personnelTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  personnelHeaderTitle: { fontSize: 12, fontWeight: '800', color: RCOLORS.textSecondary },
  personnelSubTitle: { fontSize: 14, fontWeight: '700', color: RCOLORS.textPrimary, marginTop: 2 },
  personnelStatus: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center' },
  personnelStatusText: { fontSize: 12, fontWeight: '900' },

  progressBarBg: { height: 8, backgroundColor: P.slate100, borderRadius: 999, overflow: 'hidden' },
  progressBarFill: { height: '100%', borderRadius: 999 },

  needBreakdown: { gap: 8, marginTop: 2 },
  needRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: P.slate100 },
  needRoleName: { fontSize: 13, fontWeight: '600', color: P.slate700 },
  needStatusText: { fontSize: 12, color: P.slate500, fontWeight: '600' },

  stickyFooter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: P.white,
    borderTopWidth: 1,
    borderTopColor: P.slate200,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    gap: 10,
  },
  navFooterBtn: {
    height: 48,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: P.slate100,
    borderWidth: 1,
    borderColor: P.slate300,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  navFooterText: { fontSize: 14, fontWeight: '700', color: P.slate900 },
  joinButton: {
    flex: 1,
    height: 48,
    backgroundColor: RCOLORS.action,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...RSHADOWS.card,
  },
  joinText: { color: P.white, fontSize: 14, fontWeight: '800' },
});

export default ZoneDetailScreen;
