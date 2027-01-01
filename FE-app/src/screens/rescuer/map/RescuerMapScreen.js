/**
 * src/screens/rescuer/map/RescuerMapScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Bản đồ Hoạt động cứu hộ & Hiệp đồng Cứu nạn Thực địa (Tab 2: BẢN ĐỒ).
 * Tối ưu hóa:
 *  - Bộ lọc chip hoạt động cứu hộ: Tất cả | 🚨 SOS khẩn cấp | 📍 Vùng sự cố | 🛟 Đồng đội.
 *  - Cụm phím điều khiển nổi (FAB): Định vị GPS, Chuyển bản đồ vệ tinh, Bảng chú giải, Menu danh sách, Làm mới.
 *  - Khi chạm vào Marker SOS: Bảng lệnh chi tiết hỗ trợ Gọi điện ngay cho người dân và Dẫn đường GPS turn-by-turn.
 *  - Khi chạm vào Marker Đồng đội: Gọi điện hiệp đồng hoạt động cứu hộ tức thời.
 *  - Thanh điều hướng đáy (Bottom Command Bar) hiển thị nhiệm vụ hiện tại và nút Dẫn đường.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  ActivityIndicator, ScrollView, Modal, Pressable, Linking, useWindowDimensions
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import MapView, { Marker, PROVIDER_GOOGLE, Polyline } from '../../../components/common/AppMap';
import * as Location from 'expo-location';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';

import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import ActionLoading from '../../../components/common/ActionLoading';
import usePendingAction from '../../../hooks/usePendingAction';
import {
  RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT,
} from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import { layoutPoints, zoomFromRegion } from '../../../utils/mapLayout';
import { getReportRoad, isMapPointValid, reportToPoint, sosToPoint, teamToPoint, zoneToPoint } from '../../../utils/mapPoints';
import {
  ACTIVE_MISSION_STATUSES, getHazardIcon, getSosVerification, SEVERITY, SOS_STATUS,
} from '../../../constants/symbols';
import { MapClusters, MapLegendRows, RoundPin, SosPin, TeamPin, ZoneArea, ZonePin } from '../../../components/common/MapSymbols';
import { useAuth } from '../../../context/AuthContext';
import {
  formatZoneDisplayName,
  parseSosDetails,
  formatTimeAgo,
  calculateDistanceKm,
  formatDistanceKm,
  getEmergencyTypeLabel,
} from '../../../utils/rescuerFormatters';
import Ico from '../../../components/common/Ico';
import { getHazardIconName, TEAM_ICON_NAME, ZONE_ICON_NAME } from '../../../constants/icons';
import { P } from '../../../constants/palette';


const RescuerMapScreen = ({ navigation }) => {
  const { userInfo } = useAuth();
  const [zones, setZones] = useState([]);
  const [sosList, setSosList] = useState([]);
  const [otherRescuers, setOtherRescuers] = useState([]);
  const [fieldReports, setFieldReports] = useState([]);
  const [activeMission, setActiveMission] = useState(null);
  const [currentLocation, setCurrentLocation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showSideMenu, setShowSideMenu] = useState(false);
  const { busy: votingHazard, run: runHazardVote } = usePendingAction();

  // Map view custom options
  const [mapType, setMapType] = useState('standard'); // 'standard' | 'satellite'
  const [showLegend, setShowLegend] = useState(false);
  const [teamZoneIds, setTeamZoneIds] = useState(new Set());
  const [filterMode, setFilterMode] = useState('ALL'); // 'ALL' | 'SOS' | 'ZONES' | 'HAZARDS' | 'RESCUERS'
  const { width: screenWidth } = useWindowDimensions();
  const [mapZoom, setMapZoom] = useState(() => zoomFromRegion(0.05, screenWidth));

  const mapRef = useRef(null);
  const [selectedItem, setSelectedItem] = useState(null);

  const validCoords = (lat, lng) =>
    lat != null && lng != null &&
    String(lat).trim() !== '' && String(lng).trim() !== '' &&
    Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
    Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180;

  const openItem = (type, item) => {
    setShowSideMenu(false);
    setSelectedItem({ type, item });
  };

  const statusLabel = value =>
    SEVERITY[value]?.label || SOS_STATUS[value]?.label || value || 'Chưa cập nhật';

  const flyTo = (lat, lng) => {
    if (mapRef.current && validCoords(lat, lng)) {
      mapRef.current.animateCamera({
        center: { latitude: parseFloat(lat), longitude: parseFloat(lng) },
        zoom: 16,
      }, { duration: 800 });
      setShowSideMenu(false);
    }
  };

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });

  const fetchData = async () => {
    try {
      setRefreshing(true);
      const [zonesRes, missionsRes, sosRes, rescuersRes, fieldReportsRes, activeMissionsRes] = await Promise.all([
        API.zones.getAll(),
        API.missions.getAll({ rescuer_id: userInfo?.id }),
        API.sos.getAll(),
        API.rescuers.getAll(),
        API.fieldReports.getAll({ active_only: 'true' }).catch(() => ({ results: [] })),
        API.missions.getAll({ active: 'true' }).catch(() => null),
      ]);

      const fetchedSos = sosRes.results || sosRes || [];
      const activeSos = fetchedSos.filter(s => ['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(s.status));
      setSosList(activeSos);

      let fetchedRescuers = rescuersRes.results || rescuersRes || [];
      fetchedRescuers = fetchedRescuers.filter(r => r.is_active && r.id !== userInfo?.id && r.rescuer_profile?.current_lat);
      setOtherRescuers(fetchedRescuers);

      let fetchedZones = zonesRes.results || [];
      fetchedZones = fetchedZones.filter(z => z.status !== 'RESOLVED');
      setZones(fetchedZones);

      // Lỗi tải nhiệm vụ của các đội khác thì giữ trạng thái "đã có đội" đang có
      if (activeMissionsRes) {
        const active = (activeMissionsRes.results || activeMissionsRes)
          .filter(m => m.zone && ACTIVE_MISSION_STATUSES.includes(m.status));
        setTeamZoneIds(new Set(active.map(m => m.zone)));
      }

      const rawReports = Array.isArray(fieldReportsRes) ? fieldReportsRes : fieldReportsRes?.results || [];
      setFieldReports(rawReports.filter(r => validCoords(r.location_lat, r.location_lng)));

      if (missionsRes.results) {
        setActiveMission(missionsRes.results.find(m => !['COMPLETED', 'CANCELLED'].includes(m.status)) || null);
      }
    } catch (err) {
      console.error('Fetch map data error:', err);
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  };

  const handleRescuerHazardVote = (reportId, verdict, defaultNote) => runHazardVote(async () => {
    if (verdict !== 'HIDE' && selectedItem?.item?.id === reportId && selectedItem?.item?.my_active_vote === verdict) {
      setModalConfig({
        visible: true,
        type: 'info',
        title: 'Đã chọn trạng thái này',
        message: 'Đội của bạn đã vote trạng thái này rồi. Hãy chọn trạng thái khác nếu tình hình thay đổi.',
      });
      return;
    }
    try {
      if (verdict === 'HIDE') {
        await API.fieldReports.vote(reportId, { verdict: 'HIDE', mark_rejected: true });
        setSelectedItem(null);
        await fetchData();
        setModalConfig({
          visible: true,
          type: 'success',
          title: 'Đã ẩn điểm báo cáo',
          message: 'Điểm ngập/chặn đã được ẩn khỏi bản đồ chung.',
        });
        return;
      }
      const rescuerName = userInfo?.rescuer_profile?.unit_name || userInfo?.full_name || 'Đội Cứu Hộ';
      const updated = await API.fieldReports.vote(reportId, {
        verdict,
        note: defaultNote,
        voter_name: rescuerName,
        voter_role: 'RESCUER',
        voter_id: userInfo?.id ? `rescuer_${userInfo.id}` : `rescuer_${rescuerName}`,
      });
      setSelectedItem({ type: 'hazard', item: updated });
      setFieldReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      await fetchData();
      setModalConfig({
        visible: true,
        type: 'success',
        title: 'Đã cập nhật hiện trường',
        message: `Đã ghi nhận đánh giá của Đội cứu hộ (${updated.status_display || updated.status}).`,
      });
    } catch (err) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi cập nhật',
        message: err?.message || 'Không thể gửi đánh giá hiện trường.',
      });
    }
  });

  useEffect(() => {
    const initMap = async () => {
      try {
        let { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setModalConfig({
            visible: true,
            type: 'warning',
            title: 'Quyền GPS chưa cấp',
            message: 'Ứng dụng cần quyền vị trí để định vị và dẫn đường.',
          });
        } else {
          const lastLoc = await Location.getLastKnownPositionAsync();
          if (lastLoc) setCurrentLocation(lastLoc.coords);
          Location.getCurrentPositionAsync({}).then(loc => {
            if (loc) setCurrentLocation(loc.coords);
          }).catch(() => {});
        }
        fetchData();
      } catch (err) {
        console.error('Init map error:', err);
        setLoading(false);
      }
    };

    initMap();
    const timer = setInterval(fetchData, 25000);
    const unsubscribeFocus = navigation?.addListener?.('focus', () => {
      fetchData();
    });
    return () => {
      clearInterval(timer);
      if (typeof unsubscribeFocus === 'function') unsubscribeFocus();
    };
  }, []);

  const deployedZone = zones.find(z => z.id === activeMission?.zone);

  const filteredSosList = sosList.filter(s => {
    if (filterMode === 'RESCUERS' || filterMode === 'ZONES' || filterMode === 'HAZARDS') return false;
    return true;
  });

  const filteredOtherRescuers = otherRescuers.filter(r => {
    if (filterMode === 'SOS' || filterMode === 'ZONES' || filterMode === 'HAZARDS') return false;
    return true;
  });

  const filteredZones = zones.filter(z => {
    if (filterMode === 'SOS' || filterMode === 'RESCUERS' || filterMode === 'HAZARDS') return false;
    return true;
  });

  const filteredFieldReports = fieldReports.filter(() => {
    if (filterMode === 'SOS' || filterMode === 'RESCUERS' || filterMode === 'ZONES') return false;
    return true;
  });

  const callContact = (phone) => {
    if (!phone) {
      setModalConfig({
        visible: true,
        type: 'info',
        title: 'Chưa có số điện thoại',
        message: 'Mục này không có số điện thoại liên lạc.',
      });
      return;
    }
    Linking.openURL(`tel:${phone}`).catch(() => {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi cuộc gọi',
        message: 'Không thể kích hoạt cuộc gọi trên thiết bị này.',
      });
    });
  };

  const navigateToPoint = (lat, lng, name) => {
    if (!lat || !lng) return;
    setSelectedItem(null);
    navigation.navigate('MissionNavScreen', {
      targetLat: parseFloat(lat),
      targetLng: parseFloat(lng),
      zoneName: name,
    });
  };

  const placed = layoutPoints([
    ...filteredSosList.map(sosToPoint),
    ...filteredZones.map(zoneToPoint),
    ...filteredFieldReports.map(reportToPoint),
    ...filteredOtherRescuers.map(teamToPoint),
  ].filter(isMapPointValid), mapZoom);
  // Vị trí của ký hiệu đứng riêng; ký hiệu đã nằm trong cụm thì không có ở đây
  const pins = new Map(placed.filter(p => p.members.length === 1)
    .map(p => [p.key, { latitude: p.lat, longitude: p.lng }]));

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader />

      {/* ─── 1. BỘ LỌC HOẠT ĐỘNG CỨU HỘ (CHIP TABS) ─────────────────────────── */}
      <View style={styles.filterContainer}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterScroll}>
          <TouchableOpacity
            style={[styles.filterChip, filterMode === 'ALL' && styles.filterChipActiveNavy]}
            onPress={() => setFilterMode('ALL')}
          >
            <MaterialCommunityIcons name="layers-outline" size={16} color={filterMode === 'ALL' ? P.white : RCOLORS.textSecondary} />
            <Text style={[styles.filterChipText, filterMode === 'ALL' && styles.filterChipTextActive]}>
              Tất cả ({sosList.length + zones.length + fieldReports.length + otherRescuers.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterMode === 'SOS' && styles.filterChipActiveRed]}
            onPress={() => setFilterMode('SOS')}
          >
            <MaterialCommunityIcons name="alert-octagon" size={16} color={filterMode === 'SOS' ? P.white : RCOLORS.primary} />
            <Text style={[styles.filterChipText, filterMode === 'SOS' && styles.filterChipTextActive]}>
              Điểm SOS ({sosList.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterMode === 'HAZARDS' && styles.filterChipActiveOrange]}
            onPress={() => setFilterMode('HAZARDS')}
          >
            <MaterialCommunityIcons name="waves" size={16} color={filterMode === 'HAZARDS' ? P.white : P.orange600} />
            <Text style={[styles.filterChipText, filterMode === 'HAZARDS' && styles.filterChipTextActive]}>
              Điểm ngập/Chặn ({fieldReports.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterMode === 'ZONES' && styles.filterChipActiveOrange]}
            onPress={() => setFilterMode('ZONES')}
          >
            <MaterialCommunityIcons name="map-marker-radius" size={16} color={filterMode === 'ZONES' ? P.white : P.orange600} />
            <Text style={[styles.filterChipText, filterMode === 'ZONES' && styles.filterChipTextActive]}>
              Vùng sự cố ({zones.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterMode === 'RESCUERS' && styles.filterChipActiveBlue]}
            onPress={() => setFilterMode('RESCUERS')}
          >
            <MaterialCommunityIcons name="account-group" size={16} color={filterMode === 'RESCUERS' ? P.white : RCOLORS.bgBlue} />
            <Text style={[styles.filterChipText, filterMode === 'RESCUERS' && styles.filterChipTextActive]}>
              Đồng đội ({otherRescuers.length})
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* ─── 2. BẢN ĐỒ HOẠT ĐỘNG CỨU HỘ ────────────────────────────────────── */}
      <View style={styles.mapContainer}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={RCOLORS.action} />
            <Text style={styles.loadingText}>Đang tải bản đồ...</Text>
          </View>
        ) : (
          <>
            <MapView
              ref={mapRef}
              provider={PROVIDER_GOOGLE}
              style={styles.map}
              mapType={mapType}
              initialRegion={{
                latitude: currentLocation?.latitude || 15.9829225,
                longitude: currentLocation?.longitude || 108.2109632,
                latitudeDelta: 0.05,
                longitudeDelta: 0.05,
              }}
              onRegionChangeComplete={(reg) => setMapZoom(zoomFromRegion(reg.longitudeDelta, screenWidth))}
              showsUserLocation={true}
              showsMyLocationButton={false}
            >
              {/* Vị trí bản thân */}
              {currentLocation && (
                <Marker
                  coordinate={{
                    latitude: currentLocation.latitude,
                    longitude: currentLocation.longitude,
                  }}
                  anchor={{ x: 0.5, y: 0.5 }}
                >
                  <View style={styles.myLocationPin} collapsable={false} pointerEvents="none">
                    <MaterialCommunityIcons name="shield-account" size={20} color={P.white} />
                  </View>
                </Marker>
              )}

              {/* Các vùng sự cố (Vòng tròn & Marker) */}
              {filteredZones.map(z => {
                const lat = parseFloat(z.location_lat);
                const lng = parseFloat(z.location_lng);
                if (!validCoords(z.location_lat, z.location_lng)) return null;
                const pin = pins.get(`zone:${z.id}`);

                return (
                  <React.Fragment key={`zone-frag-${z.id}`}>
                    <ZoneArea
                      latitude={lat}
                      longitude={lng}
                      radius={Number(z.radius_meters) || 800}
                      severity={z.severity}
                      hasTeam={teamZoneIds.has(z.id)}
                      strokeWidth={z.id === activeMission?.zone ? 3.5 : 2}
                    />

                    {pin && <Marker
                      coordinate={pin}
                      anchor={{ x: 0.5, y: 0.5 }}
                      zIndex={2}
                      onPress={() => openItem('zone', z)}
                    >
                      <ZonePin severity={z.severity} />
                    </Marker>}
                  </React.Fragment>
                );
              })}

              {/* Điểm SOS của người dân */}
              {filteredSosList.map(s => {
                const pin = pins.get(`sos:${s.id}`);
                return pin ? (
                  <Marker
                    key={`sos-${s.id}-${s.verification_status}`}
                    onPress={() => openItem('sos', s)}
                    coordinate={pin}
                    anchor={{ x: 0.5, y: 0.5 }}
                    zIndex={3}
                  >
                    <SosPin verificationStatus={s.verification_status} />
                  </Marker>
                ) : null;
              })}

              {/* Điểm / Đoạn đường ngập / Chướng ngại vật do người dân báo */}
              {filteredFieldReports.map((rep) => {
                const pin = pins.get(`report:${rep.id}`);
                if (!pin) return null;
                const isReceding = rep.status === 'RECEDING';
                const isVer = rep.status === 'VERIFIED' || rep.is_verified;
                const isCleared = rep.status === 'CLEARED';
                const col = isCleared ? P.green600 : isReceding ? P.amber600 : isVer ? P.red600 : P.orange600;
                const roadCoords = getReportRoad(rep);
                const hasSegment = roadCoords.length >= 2;
                const voteCount = rep.total_votes || rep.report_count || 1;
                return (
                  <React.Fragment key={`hazard-${rep.id}`}>
                    {hasSegment && (
                      <>
                        <Polyline
                          coordinates={roadCoords}
                          strokeColor={P.white}
                          strokeWidth={9}
                          zIndex={2}
                        />
                        <Polyline
                          coordinates={roadCoords}
                          strokeColor={col}
                          strokeWidth={6}
                          lineDashPattern={isReceding ? [8, 6] : isVer || isCleared ? undefined : [6, 6]}
                          tappable
                          onPress={() => openItem('hazard', rep)}
                          zIndex={3}
                        />
                      </>
                    )}
                    <Marker
                      key={`field-rep-marker-${rep.id}-${voteCount}-${rep.status}`}
                      coordinate={pin}
                      anchor={{ x: 0.5, y: 0.5 }}
                      onPress={() => openItem('hazard', rep)}
                      zIndex={4}
                    >
                      <View
                        collapsable={false}
                        pointerEvents="none"
                        style={{
                          flexDirection: 'row',
                          alignItems: 'flex-start',
                          padding: 4,
                        }}
                      >
                        <View collapsable={false} style={{ marginTop: 6 }}>
                          <RoundPin
                            color={col}
                            icon={getHazardIcon(rep.hazard_type)}
                            size={26}
                            borderColor={isReceding ? P.amber200 : P.white}
                          />
                        </View>
                        <View
                          collapsable={false}
                          style={{
                            marginLeft: -9,
                            minWidth: 16,
                            height: 16,
                            borderRadius: 8,
                            backgroundColor: P.slate900,
                            borderWidth: 1.5,
                            borderColor: P.white,
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingHorizontal: 3,
                          }}
                        >
                          <Text style={{ color: P.white, fontSize: 12, fontWeight: '800', includeFontPadding: false }}>{voteCount}</Text>
                        </View>
                      </View>
                    </Marker>
                  </React.Fragment>
                );
              })}

              {/* Đồng đội cứu hộ */}
              {filteredOtherRescuers.filter(r => pins.has(`team:${r.id}`)).map(r => (
                <Marker
                  key={`rescuer-${r.id}`}
                  onPress={() => openItem('rescuer', r)}
                  coordinate={pins.get(`team:${r.id}`)}
                  anchor={{ x: 0.5, y: 0.5 }}
                  zIndex={2}
                >
                  <TeamPin />
                </Marker>
              ))}
              <MapClusters placed={placed} mapRef={mapRef} />
            </MapView>

            {/* Cụm nút nhanh góc trên trái (Danh sách & Chú giải) */}
            <View style={styles.topLeftPills}>
              <TouchableOpacity
                style={[styles.mapPillBtn, showSideMenu && styles.mapPillBtnActive]}
                onPress={() => setShowSideMenu(prev => !prev)}
              >
                <MaterialCommunityIcons
                  name="format-list-bulleted"
                  size={16}
                  color={showSideMenu ? P.white : RCOLORS.bgNavy}
                />
                <Text style={[styles.mapPillText, showSideMenu && { color: P.white }]}>Danh sách</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.mapPillBtn, showLegend && styles.mapPillBtnActive]}
                onPress={() => setShowLegend(prev => !prev)}
              >
                <MaterialCommunityIcons
                  name="information-outline"
                  size={16}
                  color={showLegend ? P.white : RCOLORS.bgNavy}
                />
                <Text style={[styles.mapPillText, showLegend && { color: P.white }]}>Chú giải</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.mapPillBtn, { backgroundColor: P.red50, borderColor: P.red300 }]}
                onPress={() =>
                  navigation.navigate('FieldReportScreen', {
                    initialCoords: currentLocation
                      ? { latitude: currentLocation.latitude, longitude: currentLocation.longitude }
                      : null,
                  })
                }
              >
                <MaterialCommunityIcons name="alert-plus-outline" size={16} color={P.red600} />
                <Text style={[styles.mapPillText, { color: P.red600 }]}>Báo ngập/chặn</Text>
              </TouchableOpacity>
            </View>

            {/* Cụm Nút Điều Khiển Hoạt động cứu hộ Bên Phải (Tinh gọn 3 nút cốt lõi) */}
            <View style={styles.rightControls}>
              <TouchableOpacity
                style={styles.fabBtn}
                onPress={() => {
                  if (currentLocation && mapRef.current) {
                    mapRef.current.animateCamera({
                      center: { latitude: currentLocation.latitude, longitude: currentLocation.longitude },
                      zoom: 16,
                    }, { duration: 800 });
                  }
                }}
              >
                <MaterialCommunityIcons name="crosshairs-gps" size={22} color={P.blue700} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.fabBtn, mapType === 'satellite' && styles.fabBtnActive]}
                onPress={() => setMapType(prev => prev === 'standard' ? 'satellite' : 'standard')}
              >
                <MaterialCommunityIcons
                  name={mapType === 'standard' ? 'satellite-variant' : 'map'}
                  size={22}
                  color={mapType === 'satellite' ? P.white : RCOLORS.bgNavy}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.fabBtn}
                onPress={fetchData}
                disabled={refreshing}
              >
                {refreshing ? (
                  <ActivityIndicator size="small" color={RCOLORS.action} />
                ) : (
                  <MaterialCommunityIcons name="refresh" size={22} color={RCOLORS.bgNavy} />
                )}
              </TouchableOpacity>
            </View>

            {/* Chú giải nổi */}
            {showLegend && (
              <View style={styles.legendPanel}>
                <Text style={styles.legendTitle}>Chú giải bản đồ</Text>
                <MapLegendRows showSos color={P.slate200} />
                <View style={styles.legendRow}>
                  <View style={[styles.legendDot, { backgroundColor: RCOLORS.statusGreen }]} />
                  <Text style={styles.legendLabel}>Vị trí của bạn</Text>
                </View>
              </View>
            )}
          </>
        )}
      </View>

      {/* ─── 3. THANH ĐIỀU HÀNH ĐÁY (COMMAND FOOTER) ─────────────────── */}
      {!loading && (
        <View style={styles.bottomCommandBar}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.commandBarLabel}>Khu vực nhiệm vụ đang thực hiện</Text>
            <Text style={styles.commandBarValue} numberOfLines={1}>
              {deployedZone
                ? `${formatZoneDisplayName(deployedZone.name, deployedZone.description, deployedZone.id)}`
                : (activeMission ? 'Nhiệm vụ trực tiếp' : 'Chưa nhận nhiệm vụ')}
            </Text>
            {deployedZone && currentLocation && validCoords(deployedZone.location_lat, deployedZone.location_lng) ? (
              <Text style={styles.commandBarDistance}>
                Cách đội: {formatDistanceKm(calculateDistanceKm(
                  currentLocation.latitude,
                  currentLocation.longitude,
                  deployedZone.location_lat,
                  deployedZone.location_lng
                ))}
              </Text>
            ) : null}
          </View>
          {deployedZone ? (
            <TouchableOpacity
              style={styles.commandNavBtn}
              onPress={() => navigateToPoint(
                deployedZone.location_lat,
                deployedZone.location_lng,
                formatZoneDisplayName(deployedZone.name, deployedZone.description, deployedZone.id)
              )}
            >
              <MaterialCommunityIcons name="navigation-variant" size={18} color={P.white} />
              <Text style={styles.commandNavBtnText}>Dẫn đường</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.commandSelectBtn}
              onPress={() => navigation.navigate('MissionsTab', { screen: 'ZoneListScreen' })}
            >
              <Text style={styles.commandSelectBtnText}>Chọn vùng</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ─── 4. BOTTOM SHEET CHI TIẾT ĐỐI TƯỢNG ĐÃ CHỌN ──────────────── */}
      <Modal
        visible={showSideMenu || !!selectedItem}
        transparent
        animationType="slide"
        onRequestClose={() => { setShowSideMenu(false); setSelectedItem(null); }}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFillObject} onPress={() => { setShowSideMenu(false); setSelectedItem(null); }} />
          <SafeAreaView edges={['right', 'bottom', 'left']} style={styles.sheetContainer}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {selectedItem ? 'Chi tiết trên bản đồ' : 'Danh sách cứu trợ & đồng đội'}
              </Text>
              <TouchableOpacity
                style={styles.sheetCloseBtn}
                onPress={() => { setShowSideMenu(false); setSelectedItem(null); }}
              >
                <MaterialCommunityIcons name="close" size={24} color={RCOLORS.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.sheetBody}>
              {selectedItem ? (() => {
                const { type, item } = selectedItem;
                const lat = type === 'rescuer' ? item.rescuer_profile?.current_lat : item.location_lat;
                const lng = type === 'rescuer' ? item.rescuer_profile?.current_lng : item.location_lng;
                const parsedSos = type === 'sos' ? parseSosDetails(item) : null;
                const phone = type === 'rescuer'
                  ? item.phone
                  : type === 'sos'
                  ? (parsedSos?.phone || item.contact_phone || item.phone)
                  : null;

                const distKm = currentLocation && validCoords(lat, lng)
                  ? calculateDistanceKm(currentLocation.latitude, currentLocation.longitude, lat, lng)
                  : null;
                const distLabel = formatDistanceKm(distKm);
                const timeAgo = type === 'sos' ? formatTimeAgo(item.created_at) : '';

                const rawContactName = item.contact_name || item.citizen_name || parsedSos?.name || '';
                const cleanSosTitle = rawContactName.trim().length > 1
                  ? rawContactName.trim()
                  : 'Người dân cầu cứu';

                const title =
                  type === 'zone'
                    ? formatZoneDisplayName(item.name, item.description, item.id)
                    : type === 'sos'
                    ? cleanSosTitle
                    : type === 'hazard'
                    ? `${item.hazard_display || 'Điểm cảnh báo'}${item.water_level_cm > 0 ? ` (${item.water_level_cm}cm)` : ''}`
                    : (item.rescuer_profile?.unit_name || item.full_name || 'Đội cứu hộ');

                return (
                  <View style={styles.detailBox}>
                    <View style={styles.detailTitleRow}>
                      <View style={[styles.detailTypeIcon, { backgroundColor: type === 'sos' ? P.red50 : type === 'zone' || type === 'hazard' ? P.amber50 : P.blue50 }]}>
                        <Ico
                          name={type === 'sos' ? 'alarm-light-outline' : type === 'hazard' ? getHazardIconName(item.hazard_type) : type === 'zone' ? ZONE_ICON_NAME : TEAM_ICON_NAME}
                          size={24}
                          color={type === 'sos' ? P.red700 : type === 'zone' || type === 'hazard' ? P.orange600 : P.blue700}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.detailHeaderTitle}>{title}</Text>
                        <Text style={styles.detailHeaderSub}>
                          {type === 'zone'
                            ? `Mức độ: ${statusLabel(item.severity)}${distLabel ? ` · Cách ${distLabel}` : ''}`
                            : type === 'sos'
                            ? `${getEmergencyTypeLabel(item.emergency_type)} · ${statusLabel(item.status)} · ${getSosVerification(item.verification_status).label}${timeAgo ? ` · ${timeAgo}` : ''}`
                            : type === 'hazard'
                            ? `${item.status_display || item.status} (${item.report_count || 1} xác nhận)${distLabel ? ` · Cách ${distLabel}` : ''}`
                            : `Đồng đội cứu hộ${distLabel ? ` · Cách ${distLabel}` : ''}`}
                        </Text>
                      </View>
                      {distLabel ? (
                        <View style={styles.distBadge}>
                          <Text style={styles.distBadgeText}>{distLabel}</Text>
                        </View>
                      ) : null}
                    </View>

                    {/* Chi tiết từng loại đối tượng */}
                    {type === 'sos' && (
                      <View style={styles.detailDataBox}>
                        <Text style={styles.detailItemText}>
                          <Ico name="account-group-outline" /> Số lượng cần cứu: <Text style={{ fontWeight: '700', color: RCOLORS.textPrimary }}>{item.people_count || 1} người</Text>
                        </Text>
                        <Text style={styles.detailItemText}><Ico name="map-marker-outline" /> Địa chỉ: {parsedSos?.address || item.address || 'Đang cập nhật'}</Text>
                        {!!parsedSos?.cleanNote && (
                          <Text style={styles.detailItemText}><Ico name="message-text-outline" /> Tình huống: {parsedSos.cleanNote}</Text>
                        )}
                        {!!item.fake_sos_warning && (
                          <View style={{ marginTop: 6, padding: 8, borderRadius: 8, backgroundColor: P.red50, borderWidth: 1, borderColor: P.red300 }}>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: P.red900 }}>
                              <Ico name="alert-outline" /> {item.fake_sos_warning}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}

                    {type === 'hazard' && (() => {
                      const summary = item.vote_summary || {};
                      const confirmCnt = summary.confirm_count || 0;
                      const recedingCnt = summary.receding_count || 0;
                      const clearedCnt = summary.cleared_count || 0;
                      const falseCnt = summary.false_count || 0;
                      const sumTotal = Math.max(1, confirmCnt + recedingCnt + clearedCnt + falseCnt);
                      const voteCount = item.total_votes || item.report_count || 1;
                      const myVote = item.my_active_vote;

                      return (
                        <View style={styles.detailDataBox}>
                          {votingHazard && <ActionLoading label="Đang gửi đánh giá…" />}
                          <Text style={styles.detailItemText}>
                            <Ico name="map-marker-outline" /> Vị trí: {item.address || `${Number(item.location_lat).toFixed(5)}, ${Number(item.location_lng).toFixed(5)}`}
                          </Text>
                          {!!item.description && (
                            <Text style={styles.detailItemText}><Ico name="text" /> Mô tả: {item.description}</Text>
                          )}

                          {/* Tổng hợp vote cộng đồng & cứu hộ */}
                          <View style={{ backgroundColor: P.slate50, borderRadius: 8, padding: 8, borderWidth: 1, borderColor: P.slate200, gap: 5 }}>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Text style={{ fontSize: 12, fontWeight: '800', color: P.slate900 }}>
                                Tổng hợp xác nhận ({voteCount} lượt)
                              </Text>
                              {!!myVote && (
                                <Text style={{ fontSize: 12, fontWeight: '700', color: P.blue700 }}>
                                  Đội đã chọn: {myVote === 'CONFIRM_DANGER' ? 'Đang ngập' : myVote === 'RECEDING' ? 'Nước rút' : myVote === 'CLEARED' ? 'Đã thông' : myVote}
                                </Text>
                              )}
                            </View>
                            <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: P.slate200 }}>
                              {confirmCnt > 0 && <View style={{ flex: confirmCnt / sumTotal, backgroundColor: P.red600 }} />}
                              {recedingCnt > 0 && <View style={{ flex: recedingCnt / sumTotal, backgroundColor: P.amber600 }} />}
                              {clearedCnt > 0 && <View style={{ flex: clearedCnt / sumTotal, backgroundColor: P.green600 }} />}
                              {falseCnt > 0 && <View style={{ flex: falseCnt / sumTotal, backgroundColor: P.slate500 }} />}
                            </View>
                            <Text style={{ fontSize: 12, color: P.slate600 }}>
                              Ngập/Chặn: {confirmCnt} · Nước rút: {recedingCnt} · Đã thông: {clearedCnt} · Báo sai: {falseCnt}
                            </Text>
                          </View>

                          {item.votes && item.votes.length > 0 && item.votes[0].note ? (
                            <Text style={styles.detailItemText}>
                              <Ico name="message-text-outline" /> Ghi chú mới nhất ({item.votes[0].voter_name}): "{item.votes[0].note}"
                            </Text>
                          ) : null}

                          <View style={{ flexDirection: 'row', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                            <TouchableOpacity
                              disabled={votingHazard}
                              style={{
                                flex: 1,
                                backgroundColor: P.red600,
                                paddingVertical: 10,
                                borderRadius: 8,
                                alignItems: 'center',
                                borderWidth: myVote === 'CONFIRM_DANGER' ? 2 : 0,
                                borderColor: P.slate900,
                              }}
                              onPress={() => handleRescuerHazardVote(item.id, 'CONFIRM_DANGER', 'Đội cứu hộ xác nhận tại hiện trường: Đường đang ngập sâu / không thể đi qua.')}
                            >
                              <Text style={{ color: P.white, fontSize: 12, fontWeight: '800' }}>
                                {myVote === 'CONFIRM_DANGER' && <Ico name="check" />} Đang ngập/Chặn
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              disabled={votingHazard}
                              style={{
                                flex: 1,
                                backgroundColor: P.amber600,
                                paddingVertical: 10,
                                borderRadius: 8,
                                alignItems: 'center',
                                borderWidth: myVote === 'RECEDING' ? 2 : 0,
                                borderColor: P.slate900,
                              }}
                              onPress={() => handleRescuerHazardVote(item.id, 'RECEDING', 'Đội cứu hộ cập nhật: Nước đang rút nhưng mặt đường vẫn còn ngập nhẹ.')}
                            >
                              <Text style={{ color: P.white, fontSize: 12, fontWeight: '800' }}>
                                {myVote === 'RECEDING' && <Ico name="check" />} Nước đang rút
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              disabled={votingHazard}
                              style={{
                                flex: 1,
                                backgroundColor: P.green600,
                                paddingVertical: 10,
                                borderRadius: 8,
                                alignItems: 'center',
                                borderWidth: myVote === 'CLEARED' ? 2 : 0,
                                borderColor: P.slate900,
                              }}
                              onPress={() => handleRescuerHazardVote(item.id, 'CLEARED', 'Đội cứu hộ xác nhận: Đường đã thông hoàn toàn, mở khóa dẫn đường.')}
                            >
                              <Text style={{ color: P.white, fontSize: 12, fontWeight: '800' }}>
                                {myVote === 'CLEARED' && <Ico name="check" />} Đường đã thông
                              </Text>
                            </TouchableOpacity>
                          </View>

                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                            <TouchableOpacity
                              style={{
                                flex: 1,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                                paddingVertical: 9,
                                borderRadius: 8,
                                backgroundColor: P.blue50,
                                borderWidth: 1,
                                borderColor: P.blue200,
                              }}
                              onPress={() => {
                                const reportId = item.id;
                                setSelectedItem(null);
                                navigation.navigate('CommunityVerifyScreen', { reportId });
                              }}
                            >
                              <Ionicons name="images-outline" size={14} color={P.blue700} />
                              <Text style={{ fontSize: 12, fontWeight: '700', color: P.blue700 }}>Chi tiết & Ảnh</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              disabled={votingHazard}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                                paddingHorizontal: 12,
                                paddingVertical: 9,
                                borderRadius: 8,
                                backgroundColor: P.slate100,
                                borderWidth: 1,
                                borderColor: P.slate300,
                              }}
                              onPress={() => handleRescuerHazardVote(item.id, 'HIDE')}
                            >
                              <Ionicons name="eye-off-outline" size={14} color={P.slate600} />
                              <Text style={{ fontSize: 12, fontWeight: '700', color: P.slate600 }}>Ẩn điểm</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })()}

                    {type === 'zone' && (
                      <View style={styles.detailDataBox}>
                        <Text style={styles.detailItemText}>
                          <Ico name="alert-outline" /> Nhu cầu cứu nạn: {item.rescuers_needed || 0} đội · Ảnh hưởng: {item.people_affected || 0} người
                        </Text>
                        <Text style={styles.detailItemText}>{item.description || 'Chưa có thông tin mô tả chi tiết vùng.'}</Text>
                      </View>
                    )}

                    {type === 'rescuer' && (
                      <View style={styles.detailDataBox}>
                        <Text style={styles.detailItemText}><Ico name="account-outline" /> Đội trưởng / Người phụ trách: {item.full_name || item.username}</Text>
                        <Text style={styles.detailItemText}><Ico name="phone" /> Số điện thoại: {item.phone || 'Chưa cập nhật'}</Text>
                        <Text style={styles.detailItemText}>Vị trí được GPS tự động cập nhật từ hiện trường.</Text>
                      </View>
                    )}

                    {/* Cụm nút hành động nhanh cho đối tượng */}
                    <View style={styles.detailActionGrid}>
                      <View style={styles.detailActionRow}>
                        {!!phone && (
                          <TouchableOpacity
                            style={[styles.sheetCallBtn, { flex: 1 }]}
                            onPress={() => callContact(phone)}
                          >
                            <MaterialCommunityIcons name="phone" size={18} color={P.white} />
                            <Text style={styles.sheetCallBtnText}>Gọi điện</Text>
                          </TouchableOpacity>
                        )}

                        {validCoords(lat, lng) && (
                          <TouchableOpacity
                            style={[styles.sheetNavBtn, { flex: 1 }]}
                            onPress={() => navigateToPoint(lat, lng, title)}
                          >
                            <MaterialCommunityIcons name="navigation-variant" size={18} color={P.white} />
                            <Text style={styles.sheetNavBtnText}>Dẫn đường GPS</Text>
                          </TouchableOpacity>
                        )}
                      </View>

                      {type === 'sos' && item.zone && (
                        <TouchableOpacity
                          style={styles.sheetZoneDetailBtn}
                          onPress={() => {
                            const zId = typeof item.zone === 'object' ? item.zone?.id : item.zone;
                            setSelectedItem(null);
                            navigation.navigate('MissionsTab', {
                              screen: 'ZoneDetailScreen',
                              params: { zoneId: zId },
                            });
                          }}
                        >
                          <Text style={styles.sheetZoneDetailBtnText}>Xem vùng cứu hộ của điểm này</Text>
                        </TouchableOpacity>
                      )}

                      {type === 'zone' && (
                        <TouchableOpacity
                          style={styles.sheetZoneDetailBtn}
                          onPress={() => {
                            setSelectedItem(null);
                            navigation.navigate('MissionsTab', {
                              screen: 'ZoneDetailScreen',
                              params: { zoneId: item.id, zoneName: item.name },
                            });
                          }}
                        >
                          <Text style={styles.sheetZoneDetailBtnText}>Xem chi tiết vùng sự cố</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })() : (
                <View style={{ gap: 14 }}>
                  <Text style={styles.sideMenuStat}>
                    Đang hiển thị {zones.length} vùng sự cố · {sosList.length} điểm SOS · {otherRescuers.length} đồng đội
                  </Text>

                  {/* Danh sách các điểm SOS cần hỗ trợ */}
                  <Text style={styles.sideMenuSectionTitle}>Các điểm SOS gần bạn</Text>
                  {sosList.slice(0, 8).map(s => (
                    <TouchableOpacity
                      key={s.id}
                      style={styles.sideMenuRow}
                      onPress={() => openItem('sos', s)}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.sideMenuRowTitle}>
                          <Ico name="lifebuoy" /> {s.contact_name || (s.emergency_type && getEmergencyTypeLabel(s.emergency_type)) || 'SOS khẩn cấp'} · {s.people_count || 1} người
                        </Text>
                        <Text style={styles.sideMenuRowSub} numberOfLines={1}>
                          <Ico name="map-marker-outline" /> {s.address || 'Hiện trường chưa rõ địa chỉ'}
                        </Text>
                      </View>
                      <MaterialCommunityIcons name="chevron-right" size={20} color={RCOLORS.textSecondary} />
                    </TouchableOpacity>
                  ))}

                  {/* Danh sách đồng đội */}
                  <Text style={[styles.sideMenuSectionTitle, { marginTop: 10 }]}>Lực lượng đồng đội</Text>
                  {otherRescuers.map(r => (
                    <TouchableOpacity
                      key={r.id}
                      style={styles.sideMenuRow}
                      onPress={() => openItem('rescuer', r)}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.sideMenuRowTitle}>
                          <Ico name={TEAM_ICON_NAME} /> {r.rescuer_profile?.unit_name || r.full_name || 'Đội cứu hộ'}
                        </Text>
                        <Text style={styles.sideMenuRowSub}>
                          <Ico name="phone" /> {r.phone || 'Chưa cập nhật SĐT'}
                        </Text>
                      </View>
                      <MaterialCommunityIcons name="chevron-right" size={20} color={RCOLORS.textSecondary} />
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={() => setModalConfig(prev => ({ ...prev, visible: false }))}
        onCancel={() => setModalConfig(prev => ({ ...prev, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: P.night },
  filterContainer: { backgroundColor: RCOLORS.bgWhite, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: P.slate200, ...RSHADOWS.card },
  filterScroll: { paddingHorizontal: 12, gap: 8 },
  filterChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: P.slate50, paddingHorizontal: 12, paddingVertical: 8, borderRadius: RRADIUS.full, borderWidth: 1, borderColor: P.slate200 },
  filterChipActiveNavy: { backgroundColor: RCOLORS.bgNavy, borderColor: RCOLORS.bgNavy },
  filterChipActiveRed: { backgroundColor: RCOLORS.primary, borderColor: RCOLORS.primary },
  filterChipActiveOrange: { backgroundColor: P.orange600, borderColor: P.orange600 },
  filterChipActiveBlue: { backgroundColor: RCOLORS.bgBlue, borderColor: RCOLORS.bgBlue },
  filterChipText: { fontSize: 12, fontWeight: '600', color: RCOLORS.textSecondary },
  filterChipTextActive: { color: P.white, fontWeight: '700' },

  mapContainer: { flex: 1, position: 'relative' },
  map: { width: '100%', height: '100%' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { fontSize: RFONTS.sm, color: P.white },

  // Marker Pins
  myLocationPin: { width: 36, height: 36, borderRadius: 18, backgroundColor: RCOLORS.statusGreen, borderWidth: 3, borderColor: P.white, alignItems: 'center', justifyContent: 'center', ...RSHADOWS.elevated },

  // Top-left map pills
  topLeftPills: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8, zIndex: 10 },
  mapPillBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,255,255,0.94)', paddingHorizontal: 11, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: P.slate200, ...RSHADOWS.card },
  mapPillBtnActive: { backgroundColor: RCOLORS.bgNavy, borderColor: RCOLORS.bgNavy },
  mapPillText: { fontSize: 12, fontWeight: '700', color: RCOLORS.bgNavy },

  // Right FAB controls
  rightControls: { position: 'absolute', right: 14, bottom: 20, gap: 10, alignItems: 'center' },
  fabBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: RCOLORS.bgWhite, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: P.slate200, ...RSHADOWS.elevated },
  fabBtnActive: { backgroundColor: RCOLORS.bgNavy, borderColor: RCOLORS.bgNavy },

  // Legend
  legendPanel: { position: 'absolute', top: 54, left: 12, backgroundColor: 'rgba(15,23,42,0.94)', borderRadius: RRADIUS.md, padding: 12, gap: 6, borderWidth: 1, borderColor: P.slate700, zIndex: 12 },
  legendTitle: { fontSize: 12, fontWeight: '800', color: P.slate300 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendLabel: { fontSize: 12, color: P.slate200, fontWeight: '500' },

  // Bottom Command Bar
  bottomCommandBar: { backgroundColor: P.slate900, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: P.slate700 },
  commandBarLabel: { fontSize: 12, fontWeight: '700', color: P.slate400 },
  commandBarValue: { fontSize: RFONTS.sm, fontWeight: '800', color: P.white },
  commandBarDistance: { fontSize: 12, fontWeight: '600', color: P.sky400 },
  commandNavBtn: { height: 42, paddingHorizontal: 16, backgroundColor: RCOLORS.action, borderRadius: RRADIUS.md, flexDirection: 'row', alignItems: 'center', gap: 6 },
  commandNavBtnText: { color: P.white, fontSize: RFONTS.xs, fontWeight: '800' },
  commandSelectBtn: { height: 42, paddingHorizontal: 16, backgroundColor: P.slate700, borderRadius: RRADIUS.md, justifyContent: 'center' },
  commandSelectBtnText: { color: P.white, fontSize: RFONTS.xs, fontWeight: '700' },

  // Sheet
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheetContainer: { maxHeight: '75%', backgroundColor: RCOLORS.bgWhite, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', paddingTop: 8 },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: P.slate300, alignSelf: 'center', marginBottom: 4 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: P.slate200 },
  sheetTitle: { fontSize: RFONTS.md, fontWeight: '800', color: RCOLORS.textPrimary },
  sheetCloseBtn: { padding: 4 },
  sheetBody: { padding: 18, paddingBottom: 32, gap: 14 },

  detailBox: { gap: 14 },
  detailTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailTypeIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  detailHeaderTitle: { fontSize: RFONTS.md, fontWeight: '800', color: RCOLORS.textPrimary },
  detailHeaderSub: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary, marginTop: 2 },
  distBadge: { backgroundColor: P.blue50, borderWidth: 1, borderColor: P.blue200, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  distBadgeText: { fontSize: 12, fontWeight: '800', color: P.blue700 },
  detailDataBox: { backgroundColor: P.slate50, borderRadius: RRADIUS.md, padding: 12, gap: 8, borderWidth: 1, borderColor: P.slate200 },
  detailItemText: { fontSize: RFONTS.sm, color: RCOLORS.textPrimary, lineHeight: 20 },

  detailActionGrid: { gap: 8, marginTop: 4 },
  detailActionRow: { flexDirection: 'row', gap: 10 },
  sheetCallBtn: { height: 44, backgroundColor: RCOLORS.statusGreen, borderRadius: RRADIUS.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  sheetCallBtnText: { color: P.white, fontSize: RFONTS.sm, fontWeight: '700' },
  sheetNavBtn: { height: 44, backgroundColor: RCOLORS.bgNavy, borderRadius: RRADIUS.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  sheetNavBtnText: { color: P.white, fontSize: RFONTS.sm, fontWeight: '700' },
  sheetZoneDetailBtn: { height: 44, borderWidth: 1.5, borderColor: RCOLORS.action, borderRadius: RRADIUS.md, alignItems: 'center', justifyContent: 'center' },
  sheetZoneDetailBtnText: { color: RCOLORS.action, fontSize: RFONTS.sm, fontWeight: '700' },

  sideMenuStat: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary },
  sideMenuSectionTitle: { fontSize: 12, fontWeight: '800', color: RCOLORS.textSecondary },
  sideMenuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: RRADIUS.md, backgroundColor: P.slate50, borderWidth: 1, borderColor: P.slate200 },
  sideMenuRowTitle: { fontSize: RFONTS.sm, fontWeight: '700', color: RCOLORS.textPrimary },
  sideMenuRowSub: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary },
});

export default RescuerMapScreen;
