import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
/**
 * src/screens/citizen/map/MapScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Bản đồ điều phối Trực quan dành cho Người Dân.
 *
 * Chức năng nâng cao:
 *  - Chế độ Bản đồ Sáng / Vệ tinh (Light Mode / Satellite toggle)
 *  - Cụm nút điều khiển điều hướng thông minh (Locate Me 🎯, Đổi kiểu bản đồ 🗺️, Chú giải ℹ️, Refresh 🔄)
 *  - Panel Bảng Chú Giải Màu Sắc (Map Legend Panel)
 *  - Marker Zone (🔴 Cần cứu trợ gấp / 🟡 Đang ứng cứu / 🟢 Đã an toàn) & Rescuer Pin 🚁
 *  - Vùng cảnh báo nguy hiểm (Circles) màu sắc trực quan
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  ActivityIndicator, Animated, ScrollView,
  Modal, Linking, Image
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';

import MapView, { Marker, PROVIDER_GOOGLE, Circle, Callout, Polyline } from '../../../components/common/AppMap';
import * as Location from 'expo-location';
import { useAuth } from '../../../context/AuthContext';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import CustomModal from '../../../components/common/CustomModal';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS } from '../../../constants/citizen/theme';
import API from '../../../services/api';


// ─── Mission statuses tính là "có đội" ───────────────────────────────────────
const formatZoneDisplayName = (name) => {
  if (!name) return 'Khu vực Cứu trợ Trọng điểm';
  let str = String(name);
  str = str.replace(/Zone\s*AI\s*/gi, 'Khu vực ');
  str = str.replace(/\(\d+\s*SOS\)/gi, '').trim();
  return str || 'Khu vực Cứu trợ Trọng điểm';
};

const formatDistanceLabel = (lat1, lng1, lat2, lng2) => {
  if (!lat1 || !lng1 || !lat2 || !lng2) return null;
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const km = R * c;
  if (km < 1) return `Cách ~${Math.round(km * 1000)} m`;
  return `Cách ~${km.toFixed(1).replace('.', ',')} km`;
};

const ACTIVE_MISSION_STATUSES = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'];

/**
 * Tính màu marker cho một zone dựa vào:
 *  - zone.status === 'RESOLVED'      → xanh
 *  - có mission active cho zone đó  → vàng
 *  - không có                        → đỏ (nhấp nháy)
 */
const getZoneMarkerState = (zone, activeMissionZoneIds) => {
  if (zone.status === 'RESOLVED') return 'resolved';  // xanh
  if (activeMissionZoneIds.has(zone.id)) return 'has_team'; // vàng
  return 'no_team'; // đỏ nhấp nháy
};

const ZONE_MARKER_COLOR = {
  no_team:  '#B7131A', // đỏ
  has_team: '#FDD835', // vàng
  resolved: '#43A047', // xanh
};

const ZONE_MARKER_LABEL = {
  no_team:  'Chưa có đội cứu hộ',
  has_team: 'Đội đang trên đường',
  resolved: 'Đã được giải quyết',
};

// ─── Màu vùng cảnh báo theo severity ─────────────────────────────────────────
const getAlertZoneColor = (severity) => {
  switch ((severity || '').toUpperCase()) {
    case 'CRITICAL':
    case 'EMERGENCY':
      return { fill: 'rgba(183,19,26,0.22)', stroke: '#B7131A' };
    case 'WARNING':
    case 'HIGH':
      return { fill: 'rgba(255,179,0,0.22)', stroke: '#FFB300' };
    default:
      return { fill: 'rgba(30,136,229,0.18)', stroke: '#1E88E5' };
  }
};

// ─── Bán kính vùng cảnh báo (m) theo severity ────────────────────────────────
const getAlertRadius = (severity) => {
  switch ((severity || '').toUpperCase()) {
    case 'CRITICAL':
    case 'EMERGENCY': return 800;
    case 'WARNING':
    case 'HIGH':      return 600;
    default:          return 400;
  }
};

// ─── BlinkingMarker (Animated cho SOS PENDING) ───────────────────────────────
const BlinkingDot = ({ color }) => {
  const anim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 0.3, duration: 550, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 1,   duration: 550, useNativeDriver: true }),
      ])
    ).start();
  }, []);

  return (
    <Animated.View style={{ opacity: anim }}>
      <View style={[styles.markerDot, { backgroundColor: color, borderColor: '#FFF' }]} />
    </Animated.View>
  );
};

// ─── Main Component ───────────────────────────────────────────────────────────
const MapScreen = ({ navigation, route }) => {
  const { userInfo, userToken } = useAuth();
  const [location, setLocation]               = useState(null);
  const [addressName, setAddressName]         = useState('Đang xác định vị trí...');
  const [zonesList, setZonesList]             = useState([]);
  const [alertsList, setAlertsList]           = useState([]);
  const [fieldReportsList, setFieldReportsList] = useState([]);
  const [activeMissionZoneIds, setActiveMissionZoneIds] = useState(new Set());
  const [activeMissionsList, setActiveMissionsList] = useState([]);
  const [rescuersList, setRescuersList]       = useState([]);
  const [loadingData, setLoadingData]         = useState(false);
  const [showTeamModal, setShowTeamModal]     = useState(false);
  const [selectedMission, setSelectedMission] = useState(null);
  const [selectedReport, setSelectedReport]   = useState(null);
  const [sheetTab, setSheetTab]               = useState('INFO'); // 'INFO' | 'LOG'
  const [quickVoting, setQuickVoting]         = useState(false);
  const [quickVoteMsg, setQuickVoteMsg]       = useState('');
  const [modalConfig, setModalConfig]         = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });

  const focusOnReport = useCallback((rep, customCoord = null) => {
    if (!rep) return;
    const lat = customCoord?.latitude ?? parseFloat(rep.location_lat);
    const lng = customCoord?.longitude ?? parseFloat(rep.location_lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && mapRef.current) {
      // Dịch tâm xuống nhẹ để icon nằm ở nửa trên màn hình, không bị Bottom Sheet che
      mapRef.current.animateToRegion(
        {
          latitude: lat - 0.0012,
          longitude: lng,
          latitudeDelta: 0.0045,
          longitudeDelta: 0.0045,
        },
        450
      );
    }
    setSheetTab('INFO');
    setQuickVoteMsg('');
    setSelectedReport(rep);
  }, []);

  useEffect(() => {
    const focusId = route?.params?.focusReportId;
    const focusCoords = route?.params?.focusCoords;
    if (!focusId) return;

    if (focusCoords?.latitude && focusCoords?.longitude && mapRef.current) {
      mapRef.current.animateToRegion(
        {
          latitude: focusCoords.latitude - 0.0012,
          longitude: focusCoords.longitude,
          latitudeDelta: 0.0045,
          longitudeDelta: 0.0045,
        },
        450
      );
    }

    const found = fieldReportsList.find((r) => String(r.id) === String(focusId));
    if (found) {
      focusOnReport(found, focusCoords);
      navigation.setParams({ focusReportId: undefined, focusCoords: undefined });
    } else {
      API.fieldReports.getDetails(focusId)
        .then((detail) => {
          if (detail) {
            setFieldReportsList((prev) =>
              prev.some((r) => r.id === detail.id) ? prev : [detail, ...prev]
            );
            focusOnReport(detail, focusCoords);
          }
        })
        .catch(() => {})
        .finally(() => {
          navigation.setParams({ focusReportId: undefined, focusCoords: undefined });
        });
    }
  }, [route?.params?.focusReportId, fieldReportsList, focusOnReport, navigation]);

  // Map view custom options
  const [mapType, setMapType]                 = useState('standard'); // 'standard' | 'satellite'
  const [showLegend, setShowLegend]           = useState(false);
  const [isBottomCollapsed, setIsBottomCollapsed] = useState(false);

  // ─── Lấy GPS (Tức thì qua cache + cập nhật ngầm độ chính xác cao) ────────
  useEffect(() => {
    (async () => {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;

      // 1. Tức thì: Lấy ngay tọa độ lưu gần nhất từ cache máy (0.05s) để hiện map lập tức
      const lastLoc = await Location.getLastKnownPositionAsync();
      if (lastLoc) {
        setLocation(lastLoc.coords);
      }

      // 2. Chạy ngầm: Lấy tọa độ GPS tươi mới và Geocode không làm treo giao diện
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .then(async (loc) => {
          if (loc) {
            setLocation(loc.coords);
            try {
              let reverse = await Location.reverseGeocodeAsync({
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
              });
              if (reverse && reverse.length > 0) {
                const r = reverse[0];
                const streetPart = [r.streetNumber, r.street || r.subregion].filter(Boolean).join(' ').trim();
                const areaPart = [r.district, r.city].filter(Boolean).join(', ').trim();
                const formatted = [streetPart, areaPart].filter(Boolean).join(', ');
                if (formatted) setAddressName(formatted);
              }
            } catch (err) {}
          }
        })
        .catch(() => {});
    })();
  }, []);

  // ─── Fetch Data ─────────────────────────────────────────────────────────────
  const fetchMapData = useCallback(async () => {
    try {
      setLoadingData(true);
      const [zonesRes, missionsRes, alertsRes, rescuersRes, fieldReportsRes] = await Promise.all([
        API.zones.getAll(),
        API.missions.getAll(),
        API.alerts.getAll({ is_active: 'true', tab: 'all' }),
        API.rescuers.getAll(),
        API.fieldReports.getAll({ active_only: 'true' }).catch(() => ({ results: [] })),
      ]);

      // Zones list
      const rawZones = Array.isArray(zonesRes)
        ? zonesRes
        : zonesRes?.results || [];
      setZonesList(
        rawZones.filter(
          z =>
            z.location_lat &&
            z.location_lng &&
            !['RESOLVED', 'CANCELLED'].includes((z.status || '').toUpperCase())
        )
      );

      // Tập hợp zone_id có mission đang active
      const rawMissions = Array.isArray(missionsRes)
        ? missionsRes
        : missionsRes?.results || [];
      
      const activeMissions = rawMissions.filter(m => ACTIVE_MISSION_STATUSES.includes(m.status) && m.zone);
      setActiveMissionsList(activeMissions);
      setActiveMissionZoneIds(new Set(activeMissions.map(m => m.zone)));

      // Alerts list
      const rawAlerts = Array.isArray(alertsRes)
        ? alertsRes
        : alertsRes?.results || [];
      
      const allowedSeverities = ['WARNING', 'EMERGENCY', 'CRITICAL', 'HIGH'];
      setAlertsList(rawAlerts.filter(a => 
        a.location_lat && 
        a.location_lng &&
        allowedSeverities.includes((a.severity || '').toUpperCase())
      ));

      // Rescuers list
      const rawRescuers = Array.isArray(rescuersRes)
        ? rescuersRes
        : rescuersRes?.results || [];
      setRescuersList(rawRescuers.filter(r => 
        r.rescuer_profile?.is_on_duty && 
        r.rescuer_profile?.current_lat && 
        r.rescuer_profile?.current_lng
      ));

      // Field Reports list (Báo cáo hiện trường của người dân)
      const rawFieldReports = Array.isArray(fieldReportsRes)
        ? fieldReportsRes
        : fieldReportsRes?.results || [];
      setFieldReportsList(rawFieldReports.filter(fr => fr.location_lat && fr.location_lng));
    } catch (e) {
      console.log('MapScreen fetch error:', e);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    fetchMapData();
    const interval = setInterval(fetchMapData, 30000);
    const unsubscribeFocus = navigation?.addListener?.('focus', fetchMapData);
    return () => {
      clearInterval(interval);
      if (typeof unsubscribeFocus === 'function') unsubscribeFocus();
    };
  }, [fetchMapData, navigation]);

  const mapRef = useRef(null);

  const activeRescueMission = activeMissionsList[0] || null;

  const [filterType, setFilterType] = useState('ALL'); // 'ALL' | 'NO_TEAM' | 'HAS_TEAM' | 'ALERTS'

  const filteredZones = zonesList.filter(zone => {
    const state = getZoneMarkerState(zone, activeMissionZoneIds);
    if (filterType === 'NO_TEAM') return state === 'no_team';
    if (filterType === 'HAS_TEAM') return state === 'has_team' || state === 'resolved';
    return true;
  });

  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader showBack={false} />

      {/* Layer Filter Pills */}
      <View style={styles.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterScroll}>
          <TouchableOpacity
            style={[styles.filterChip, filterType === 'ALL' && styles.filterChipActive]}
            onPress={() => setFilterType('ALL')}
          >
            <Text style={[styles.filterText, filterType === 'ALL' && styles.filterTextActive]}>🌐 Tất cả ({zonesList.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterType === 'NO_TEAM' && styles.filterChipActiveRed]}
            onPress={() => setFilterType('NO_TEAM')}
          >
            <Text style={[styles.filterText, filterType === 'NO_TEAM' && styles.filterTextActiveRed]}>🔴 Cần cứu trợ ({zonesList.filter(z => getZoneMarkerState(z, activeMissionZoneIds) === 'no_team').length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterType === 'HAS_TEAM' && styles.filterChipActiveYellow]}
            onPress={() => setFilterType('HAS_TEAM')}
          >
            <Text style={[styles.filterText, filterType === 'HAS_TEAM' && styles.filterTextActiveYellow]}>🟡 Đang ứng cứu ({zonesList.filter(z => getZoneMarkerState(z, activeMissionZoneIds) !== 'no_team').length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterType === 'ALERTS' && styles.filterChipActiveBlue]}
            onPress={() => setFilterType('ALERTS')}
          >
            <Text style={[styles.filterText, filterType === 'ALERTS' && styles.filterTextActiveBlue]}>⚠️ Vùng nguy hiểm ({alertsList.length + fieldReportsList.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, { backgroundColor: '#EA580C', borderColor: '#EA580C' }]}
            onPress={() => navigation.navigate('FieldReportScreen')}
          >
            <Text style={[styles.filterText, { color: '#FFF', fontWeight: '800' }]}>
              📢 Báo đường ngập / sự cố
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <View style={styles.mapContainer}>
        {location ? (
          <MapView
            ref={mapRef}
            provider={PROVIDER_GOOGLE}
            style={styles.map}
            mapType={mapType}
            region={{
              latitude:      location.latitude,
              longitude:     location.longitude,
              latitudeDelta:  0.05,
              longitudeDelta: 0.05,
            }}
            showsUserLocation={true}
            showsMyLocationButton={false}
            zoomEnabled={true}
            scrollEnabled={true}
          >
            {/* ── Vùng cảnh báo từ alerts API ─────────────────────────────── */}
            {(filterType === 'ALL' || filterType === 'ALERTS') && alertsList.map((alert) => {
              const colors = getAlertZoneColor(alert.severity);
              const radius = getAlertRadius(alert.severity);
              return (
                <Circle
                  key={`alert-zone-${alert.id}`}
                  center={{
                    latitude:  parseFloat(alert.location_lat),
                    longitude: parseFloat(alert.location_lng),
                  }}
                  radius={radius}
                  fillColor={colors.fill}
                  strokeColor={colors.stroke}
                  strokeWidth={2}
                />
              );
            })}

            {/* ── Điểm / Đoạn đường sự cố từ người dân (1 điểm = chỉ icon, đoạn đường = tô màu + icon, kèm số vote) ── */}
            {(filterType === 'ALL' || filterType === 'ALERTS') && fieldReportsList.map((rep) => {
              const rLat = parseFloat(rep.location_lat);
              const rLng = parseFloat(rep.location_lng);
              if (!rLat || !rLng || isNaN(rLat) || isNaN(rLng)) return null;
              const isCleared = rep.status === 'CLEARED';
              const isVer = rep.status === 'VERIFIED' || rep.is_verified;
              const isReceding = rep.status === 'RECEDING';
              const strokeCol = isCleared ? '#16A34A' : isReceding ? '#D97706' : isVer ? '#DC2626' : '#EA580C';
              const roadCoords =
                Array.isArray(rep.road_geometry) && rep.road_geometry.length >= 2
                  ? rep.road_geometry
                      .map((pt) => ({
                        latitude: parseFloat(Array.isArray(pt) ? pt[0] : pt.lat),
                        longitude: parseFloat(Array.isArray(pt) ? pt[1] : pt.lng),
                      }))
                      .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
                  : [];
              const hasSegment = roadCoords.length >= 2;
              const markerPt = hasSegment
                ? roadCoords[Math.floor(roadCoords.length / 2)]
                : { latitude: rLat, longitude: rLng };
              const voteCount = rep.total_votes || rep.report_count || 1;
              const openQuickSheet = () => focusOnReport(rep, markerPt);

              return (
                <React.Fragment key={`field-rep-${rep.id}`}>
                  {hasSegment && (
                    <>
                      <Polyline
                        coordinates={roadCoords}
                        strokeColor="#FFFFFF"
                        strokeWidth={9}
                      />
                      <Polyline
                        coordinates={roadCoords}
                        strokeColor={strokeCol}
                        strokeWidth={6}
                        lineDashPattern={isReceding ? [8, 6] : isVer || isCleared ? undefined : [6, 6]}
                        tappable
                        onPress={openQuickSheet}
                      />
                    </>
                  )}
                  <Marker
                    key={`field-rep-marker-${rep.id}-${voteCount}-${rep.status}`}
                    coordinate={markerPt}
                    anchor={{ x: 0.5, y: 0.5 }}
                    zIndex={5}
                    onPress={openQuickSheet}
                  >
                    <View collapsable={false} pointerEvents="none" style={styles.reportPinWrap}>
                      <View
                        collapsable={false}
                        style={[
                          styles.reportPinCircle,
                          {
                            backgroundColor: strokeCol,
                            borderColor: isReceding ? '#FEF08A' : '#FFFFFF',
                          },
                        ]}
                      >
                        <Ionicons
                          name={isCleared ? 'checkmark' : 'warning'}
                          size={13}
                          color="#FFFFFF"
                        />
                      </View>
                      <View collapsable={false} style={styles.voteCountBadge}>
                        <Text style={styles.voteCountBadgeText}>{voteCount}</Text>
                      </View>
                    </View>
                  </Marker>
                </React.Fragment>
              );
            })}

            {/* ── Zone Markers & Boundaries (Pin tròn gọn 28px, nền mờ 0.12 rõ tên đường) ── */}
            {(filterType !== 'ALERTS') && filteredZones.map((zone) => {
              const state   = getZoneMarkerState(zone, activeMissionZoneIds);
              const color   = ZONE_MARKER_COLOR[state];
              const label   = ZONE_MARKER_LABEL[state];
              const lat     = parseFloat(zone.location_lat);
              const lng     = parseFloat(zone.location_lng);
              if (!lat || !lng || isNaN(lat) || isNaN(lng)) return null;
              const zoneIcon = state === 'resolved' ? '✓' : state === 'has_team' ? '🚑' : '🎯';

              return (
                <React.Fragment key={`zone-frag-${zone.id}`}>
                  <Circle
                    center={{ latitude: lat, longitude: lng }}
                    radius={Number(zone.radius_meters) || 800}
                    fillColor={state === 'no_team' ? 'rgba(220, 38, 38, 0.12)' : 'rgba(245, 158, 11, 0.12)'}
                    strokeColor={color}
                    strokeWidth={2}
                    zIndex={1}
                  />

                  <Marker
                    coordinate={{ latitude: lat, longitude: lng }}
                    anchor={{ x: 0.5, y: 0.5 }}
                    zIndex={2}
                  >
                    <View
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        backgroundColor: color,
                        borderWidth: 2,
                        borderColor: '#FFF',
                        alignItems: 'center',
                        justifyContent: 'center',
                        elevation: 3,
                      }}
                      collapsable={false}
                      pointerEvents="none"
                    >
                      <Text style={{ fontSize: 12, color: '#FFF', fontWeight: '900' }}>{zoneIcon}</Text>
                    </View>

                    <Callout tooltip>
                      <View style={styles.calloutBox}>
                        <Text style={styles.calloutTitle}>📍 {zone.name}</Text>
                        <Text style={[styles.calloutStatus, { color }]}>{label}</Text>
                        {zone.incident_type ? (
                          <Text style={styles.calloutMeta}>⚠️ {zone.incident_type}</Text>
                        ) : null}
                        {zone.people_affected > 0 && (
                          <Text style={styles.calloutMeta}>👥 {zone.people_affected} người ảnh hưởng</Text>
                        )}
                        {zone.rescuers_needed > 0 && (
                          <Text style={styles.calloutMeta}>🦺 Cần {zone.rescuers_needed} lực lượng cứu hộ</Text>
                        )}
                        {zone.description ? (
                          <Text style={styles.calloutNote} numberOfLines={2}>{zone.description}</Text>
                        ) : null}
                      </View>
                    </Callout>
                  </Marker>
                </React.Fragment>
              );
            })}

            {/* ── Rescuer Markers ───────────────────────────────────────────── */}
            {rescuersList.map((rescuer) => {
              const rp = rescuer.rescuer_profile;
              if (!rp) return null;
              const unitName = rp.unit_name || 'Đội Cứu Hộ';
              return (
                <Marker
                  key={`rescuer-${rescuer.id}`}
                  coordinate={{
                    latitude:  parseFloat(rp.current_lat),
                    longitude: parseFloat(rp.current_lng),
                  }}
                  anchor={{ x: 0.5, y: 0.5 }}
                  zIndex={999}
                >
                  <View style={styles.rescuerCirclePin} collapsable={false} pointerEvents="none">
                    <Text style={styles.circlePinText}>🛟</Text>
                  </View>

                  <Callout tooltip>
                    <View style={styles.calloutBox}>
                      <Text style={styles.calloutTitle}>ĐỘI CỨU HỘ ĐANG SẴN SÀNG</Text>
                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#111' }}>
                        {unitName}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#444', marginTop: 4 }}>
                        Trưởng nhóm: {rescuer.full_name}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#444' }}>
                        SĐT: {rescuer.phone}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#43A047', marginTop: 4, fontWeight: 'bold' }}>
                        ● ĐANG HOẠT ĐỘNG
                      </Text>
                    </View>
                  </Callout>
                </Marker>
              );
            })}
          </MapView>
        ) : (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={COLORS.primary} />
            <Text style={styles.loadingText}>Đang tải dữ liệu vị trí bản đồ...</Text>
          </View>
        )}

        {/* ── Area Info Header Overlay ────────────────────────────────────── */}
        <View style={styles.topInfoBar}>
          <Ionicons name="location" size={16} color={COLORS.primary} />
          <Text style={styles.areaNameText} numberOfLines={1}>
            {addressName}
          </Text>
          {loadingData && <ActivityIndicator size="small" color={COLORS.primary} style={{ marginLeft: 6 }} />}
        </View>

        {/* ── Cụm Nút Điều Khiển Phải ────────────────────────────────────── */}
        <View style={styles.rightControlGroup}>
          <TouchableOpacity
            style={styles.controlFab}
            onPress={() => {
              if (location && mapRef.current) {
                mapRef.current.animateToRegion({
                  latitude: location.latitude,
                  longitude: location.longitude,
                  latitudeDelta: 0.03,
                  longitudeDelta: 0.03,
                }, 800);
              }
            }}
            activeOpacity={0.8}
            accessibilityLabel="Định vị vị trí của tôi"
          >
            <Ionicons name="locate" size={19} color="#1E293B" />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.controlFab, mapType === 'satellite' && styles.controlFabActive]}
            onPress={() => setMapType(prev => prev === 'standard' ? 'satellite' : 'standard')}
            activeOpacity={0.8}
            accessibilityLabel="Đổi kiểu bản đồ"
          >
            <Ionicons name="layers-outline" size={19} color={mapType === 'satellite' ? '#FFF' : '#1E293B'} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.controlFab, showLegend && styles.controlFabActive]}
            onPress={() => setShowLegend(prev => !prev)}
            activeOpacity={0.8}
            accessibilityLabel="Bật tắt chú giải bản đồ"
          >
            <Ionicons name="information-circle-outline" size={20} color={showLegend ? '#FFF' : '#1E293B'} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.controlFab}
            onPress={fetchMapData}
            disabled={loadingData}
            activeOpacity={0.8}
            accessibilityLabel="Làm mới dữ liệu bản đồ"
          >
            <Ionicons name="refresh" size={19} color="#1E293B" />
          </TouchableOpacity>
        </View>

        {/* ── Bảng Chú Giải Ký Hiệu (Mở khi bấm nút i) ───────────────────── */}
        {showLegend && (
          <View style={styles.legendPanel}>
            <View style={styles.legendHeader}>
              <Text style={styles.legendTitle}>CHÚ GIẢI BẢN ĐỒ</Text>
              <TouchableOpacity onPress={() => setShowLegend(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={16} color="#64748B" />
              </TouchableOpacity>
            </View>
            <View style={styles.legendRow}>
              <View style={[styles.legendMiniPin, { backgroundColor: '#B7131A' }]}>
                <Text style={{ fontSize: 10 }}>🎯</Text>
              </View>
              <Text style={styles.legendLabel}>Vùng cần cứu hộ (chưa có đội)</Text>
            </View>
            <View style={styles.legendRow}>
              <View style={[styles.legendMiniPin, { backgroundColor: '#F59E0B' }]}>
                <Text style={{ fontSize: 10 }}>🚑</Text>
              </View>
              <Text style={styles.legendLabel}>Đội cứu hộ đang tiếp cận</Text>
            </View>
            <View style={styles.legendRow}>
              <View style={styles.legendMiniPin}>
                <Ionicons name="warning" size={11} color="#FFFFFF" />
              </View>
              <Text style={styles.legendLabel}>Báo cáo tình hình (kèm số vote)</Text>
            </View>
            <View style={styles.legendRow}>
              <View style={[styles.legendMiniPin, { backgroundColor: '#16A34A' }]}>
                <Ionicons name="checkmark" size={11} color="#FFFFFF" />
              </View>
              <Text style={styles.legendLabel}>Đường đã thông</Text>
            </View>
            <View style={styles.legendRow}>
              <Text style={styles.legendEmojiIcon}>🛟</Text>
              <Text style={styles.legendLabel}>Vị trí đội cứu hộ trực chiến</Text>
            </View>
          </View>
        )}

        {/* ── Thẻ Trạng Thái Cứu Hộ Phía Dưới ────────────────────────────── */}
        <View style={styles.rescueAlertContainer}>
          {isBottomCollapsed ? (
            <TouchableOpacity
              style={styles.collapsedAlertBar}
              onPress={() => setIsBottomCollapsed(false)}
              activeOpacity={0.85}
            >
              <View style={styles.collapsedLeftRow}>
                <Text style={{ fontSize: 16 }}>{activeRescueMission ? '🚑' : '⏳'}</Text>
                <Text style={styles.collapsedAlertText} numberOfLines={1}>
                  {activeRescueMission
                    ? `${activeRescueMission.rescuer_unit || activeRescueMission.rescuer_name || 'Đội cứu hộ'} đang đến`
                    : 'Đang điều phối đội cứu hộ gần nhất'}
                </Text>
              </View>
              <Ionicons name="chevron-up" size={18} color="#475569" />
            </TouchableOpacity>
          ) : (
            <View style={styles.bottomSheetCard}>
              <TouchableOpacity
                style={styles.grabberTouch}
                onPress={() => setIsBottomCollapsed(true)}
                activeOpacity={0.7}
                accessibilityLabel="Thu gọn thẻ thông tin"
              >
                <View style={styles.grabberBar} />
              </TouchableOpacity>

              {activeRescueMission ? (() => {
                const distLabel = formatDistanceLabel(
                  location?.latitude,
                  location?.longitude,
                  activeRescueMission.rescuer_lat,
                  activeRescueMission.rescuer_lng
                );
                const zoneLabel = formatZoneDisplayName(activeRescueMission.zone_name);
                return (
                  <TouchableOpacity
                    style={styles.rescueAlertRow}
                    onPress={() => {
                      const zone = zonesList.find(z => z.id === activeRescueMission.zone);
                      const lat = activeRescueMission.rescuer_lat || (zone ? parseFloat(zone.location_lat) : null);
                      const lng = activeRescueMission.rescuer_lng || (zone ? parseFloat(zone.location_lng) : null);
                      if (lat && lng && mapRef.current) {
                        mapRef.current.animateToRegion({
                          latitude: lat,
                          longitude: lng,
                          latitudeDelta: 0.012,
                          longitudeDelta: 0.012,
                        }, 900);
                      }
                      setSelectedMission(activeRescueMission);
                      setShowTeamModal(true);
                    }}
                    activeOpacity={0.85}
                  >
                    <View style={styles.rescueIconBadge}>
                      <Text style={{ fontSize: 22 }}>🚑</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rescueAlertTitle}>
                        {activeRescueMission.rescuer_unit || activeRescueMission.rescuer_name || 'Đội cứu hộ'} đang đến
                      </Text>
                      <Text style={styles.rescueAlertDesc} numberOfLines={1}>
                        {[zoneLabel, distLabel].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <View style={styles.detailPill}>
                      <Text style={styles.detailPillText}>Chi tiết</Text>
                      <Ionicons name="chevron-forward" size={14} color="#15803D" />
                    </View>
                  </TouchableOpacity>
                );
              })() : (
                <View style={styles.rescueAlertRow}>
                  <View style={[styles.rescueIconBadge, { backgroundColor: '#F1F5F9' }]}>
                    <Text style={{ fontSize: 20 }}>⏳</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rescueAlertTitle, { color: '#334155' }]}>Đang tìm đội cứu hộ phù hợp</Text>
                    <Text style={styles.rescueAlertDesc} numberOfLines={1}>
                      Hệ thống đang điều phối lực lượng gần khu vực của bạn.
                    </Text>
                  </View>
                </View>
              )}
            </View>
          )}
        </View>

        {/* ── Modal chi tiết Đội cứu hộ ────────────────────────────────────── */}
        <Modal
          visible={showTeamModal}
          transparent
          animationType="slide"
          onRequestClose={() => setShowTeamModal(false)}
        >
          <TouchableOpacity
            style={styles.modalOverlay}
            activeOpacity={1}
            onPress={() => setShowTeamModal(false)}
          >
            <View
              style={styles.modalSheet}
              onStartShouldSetResponder={() => true}
            >
              <View style={styles.modalHandle} />
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Thông tin Đội cứu hộ</Text>
                <TouchableOpacity
                  onPress={() => setShowTeamModal(false)}
                  style={styles.modalCloseBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={18} color="#64748B" />
                </TouchableOpacity>
              </View>

              {selectedMission && (() => {
                const m = selectedMission;
                const zoneMissions = activeMissionsList.filter(x => x.zone === m.zone);
                const leaderLabel = [m.rescuer_name || 'Chưa cập nhật', m.rescuer_rank].filter(Boolean).join(' · ');
                const distLabel = formatDistanceLabel(
                  location?.latitude,
                  location?.longitude,
                  m.rescuer_lat,
                  m.rescuer_lng
                );
                return (
                  <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
                    <View style={styles.modalStatusRow}>
                      <View style={[styles.modalStatusBadge,
                        { backgroundColor: m.status === 'ACTIVE' ? '#DCFCE7' : '#FEF3C7' }]}>
                        <View style={[styles.modalStatusDot,
                          { backgroundColor: m.status === 'ACTIVE' ? '#16A34A' : '#D97706' }]} />
                        <Text style={[styles.modalStatusText,
                          { color: m.status === 'ACTIVE' ? '#15803D' : '#B45309' }]}>
                          {m.status === 'ACTIVE' ? 'Đang hoạt động'
                            : m.status === 'ON_MY_WAY' ? 'Đang trên đường'
                            : m.status === 'NEEDS_HELP' ? 'Cần hỗ trợ'
                            : m.status}
                        </Text>
                      </View>
                      {m.rescuer_on_duty && (
                        <View style={styles.onDutyBadge}>
                          <Text style={styles.onDutyText}>● Trực chiến</Text>
                        </View>
                      )}
                    </View>

                    <View style={styles.modalCard}>
                      <InfoRow icon="🏢" label="Đơn vị / Tổ chức"
                        value={m.rescuer_unit || 'Đội Cứu hộ'} />
                      <InfoRow icon="👤" label="Chỉ huy đội"
                        value={leaderLabel} />
                      <InfoRow icon="📞" label="Liên hệ khẩn cấp"
                        value={m.rescuer_phone || 'Chưa có số'}
                        onPress={m.rescuer_phone ? () => Linking.openURL(`tel:${m.rescuer_phone}`) : undefined}
                        actionLabel={m.rescuer_phone ? 'Gọi ngay' : undefined}
                      />
                      <InfoRow icon="⚕️" label="Chuyên môn"
                        value={m.rescuer_specialty || 'Tìm kiếm & Cứu nạn'} />
                      <InfoRow icon="📍" label="Khu vực nhiệm vụ"
                        value={formatZoneDisplayName(m.zone_name)} />
                      <InfoRow icon="👥" label="Lực lượng trong vùng"
                        value={`${zoneMissions.length} nhiệm vụ đang hoạt động`}
                        isLast
                      />
                    </View>

                    {m.rescuer_lat ? (
                      <View style={styles.gpsCard}>
                        <View style={styles.gpsHeaderRow}>
                          <Text style={styles.gpsLabel}>VỊ TRÍ ĐỘI CỨU HỘ</Text>
                          {distLabel ? (
                            <Text style={styles.gpsDistanceText}>{distLabel}</Text>
                          ) : null}
                        </View>
                        <Text style={styles.gpsCoords}>
                          Tọa độ: {m.rescuer_lat.toFixed(4)}° N, {m.rescuer_lng.toFixed(4)}° E
                        </Text>
                        <TouchableOpacity
                          style={styles.zoomBtn}
                          onPress={() => {
                            if (mapRef.current) {
                              mapRef.current.animateToRegion({
                                latitude: m.rescuer_lat,
                                longitude: m.rescuer_lng,
                                latitudeDelta: 0.006,
                                longitudeDelta: 0.006,
                              }, 800);
                            }
                            setShowTeamModal(false);
                          }}
                          activeOpacity={0.85}
                        >
                          <Ionicons name="locate" size={16} color="#FFF" />
                          <Text style={styles.zoomBtnText}>Xem vị trí trên bản đồ</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={[styles.gpsCard, { borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }]}>
                        <Text style={[styles.gpsLabel, { color: '#64748B' }]}>VỊ TRÍ ĐỘI CỨU HỘ</Text>
                        <Text style={[styles.gpsCoords, { color: '#94A3B8' }]}>
                          Đội chưa bật chia sẻ vị trí thời gian thực.
                        </Text>
                      </View>
                    )}
                  </ScrollView>
                );
              })()}
            </View>
          </TouchableOpacity>
        </Modal>

        {/* ── Bottom Sheet Chi tiết Điểm ngập/Chặn (đồng bộ giao diện đội cứu hộ) ── */}
        <Modal
          visible={!!selectedReport}
          transparent
          animationType="slide"
          onRequestClose={() => setSelectedReport(null)}
        >
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
            <TouchableOpacity
              style={StyleSheet.absoluteFillObject}
              activeOpacity={1}
              onPress={() => setSelectedReport(null)}
            />
            <SafeAreaView style={{ maxHeight: '78%', backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', paddingTop: 8 }}>
              <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', alignSelf: 'center', marginBottom: 4 }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
                  Chi tiết trên bản đồ
                </Text>
                <TouchableOpacity style={{ padding: 4 }} onPress={() => setSelectedReport(null)}>
                  <MaterialCommunityIcons name="close" size={24} color="#64748B" />
                </TouchableOpacity>
              </View>
              {selectedReport && (() => {
                const rep = selectedReport;
                const isCleared = rep.status === 'CLEARED';
                const isReceding = rep.status === 'RECEDING';
                const isVer = rep.status === 'VERIFIED' || rep.is_verified;
                const statusColor = isCleared ? '#16A34A' : isReceding ? '#D97706' : isVer ? '#DC2626' : '#EA580C';
                const voteCount = rep.total_votes || rep.report_count || 1;
                const myVote = rep.my_active_vote;
                const passMap = {
                  MOTORBIKE_OK: 'Xe máy qua được',
                  HIGH_CLEARANCE_ONLY: 'Chỉ ô tô gầm cao',
                  IMPASSABLE: 'Không thể đi qua',
                };
                const summary = rep.vote_summary || {};
                const sumTotal = Math.max(
                  1,
                  (summary.confirm_count || 0) +
                    (summary.receding_count || 0) +
                    (summary.cleared_count || 0) +
                    (summary.false_count || 0)
                );
                const votesList = Array.isArray(rep.votes) ? rep.votes : [];

                const handleMapVote = async (verdict) => {
                  if (!userToken && !userInfo) {
                    setModalConfig({
                      visible: true,
                      type: 'warning',
                      title: 'Cần đăng nhập',
                      message: 'Vui lòng đăng nhập tài khoản để vote xác nhận.',
                    });
                    return;
                  }
                  if (myVote === verdict) {
                    setModalConfig({
                      visible: true,
                      type: 'info',
                      title: 'Đã chọn trạng thái này',
                      message: 'Bạn đã vote trạng thái này rồi. Hãy chọn trạng thái khác nếu tình hình thay đổi.',
                    });
                    return;
                  }
                  try {
                    setQuickVoting(true);
                    setQuickVoteMsg('');
                    const updated = await API.fieldReports.vote(rep.id, { verdict });
                    setSelectedReport(updated);
                    setFieldReportsList((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
                    const labelMap = {
                      CONFIRM_DANGER: 'Đang ngập/Chặn',
                      FALSE_REPORT: 'Báo sai',
                      RECEDING: 'Nước đang rút',
                      CLEARED: 'Đường đã thông',
                    };
                    setModalConfig({
                      visible: true,
                      type: 'success',
                      title: '✓ Đã cập nhật hiện trường',
                      message: updated.updated_vote
                        ? `Đã cập nhật phiếu sang "${labelMap[verdict] || verdict}".`
                        : `Đã ghi nhận "${labelMap[verdict] || verdict}" (${updated.status_display || updated.status}).`,
                    });
                  } catch (e) {
                    setModalConfig({
                      visible: true,
                      type: 'error',
                      title: 'Lỗi cập nhật',
                      message: e?.message || 'Không thể gửi vote.',
                    });
                  } finally {
                    setQuickVoting(false);
                  }
                };

                const distLabel = formatDistanceLabel(
                  location?.latitude,
                  location?.longitude,
                  rep.location_lat,
                  rep.location_lng
                );
                const reportTitle = `${rep.hazard_display || 'Điểm cảnh báo'}${rep.water_level_cm > 0 ? ` (${rep.water_level_cm}cm)` : ''}`;

                return (
                  <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 18, paddingBottom: 30, gap: 14 }}>
                    {/* Header đối tượng giống đội cứu hộ */}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFF7ED', alignItems: 'center', justifyContent: 'center' }}>
                        <MaterialCommunityIcons name="waves" size={24} color="#EA580C" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>{reportTitle}</Text>
                        <Text style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                          {rep.status_display || rep.status} ({voteCount} xác nhận){distLabel ? ` · Cách ${distLabel}` : ''}
                        </Text>
                      </View>
                      {distLabel ? (
                        <View style={{ backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 }}>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: '#1D4ED8' }}>{distLabel}</Text>
                        </View>
                      ) : null}
                    </View>

                    <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, gap: 8, borderWidth: 1, borderColor: '#E2E8F0' }}>
                      <Text style={{ fontSize: 13, color: '#0F172A', lineHeight: 20 }}>
                        📍 Vị trí: {rep.address || `${Number(rep.location_lat).toFixed(5)}, ${Number(rep.location_lng).toFixed(5)}`}
                      </Text>
                      {!!rep.passability && (
                        <Text style={{ fontSize: 13, color: '#0F172A', lineHeight: 20 }}>
                          🚗 Lưu thông: {passMap[rep.passability] || rep.passability}
                        </Text>
                      )}
                      {!!rep.description && (
                        <Text style={{ fontSize: 13, color: '#0F172A', lineHeight: 20 }}>
                          📝 Mô tả: {rep.description}
                        </Text>
                      )}

                      {/* Tổng hợp xác nhận cộng đồng */}
                      <View style={{ backgroundColor: '#F8FAFC', borderRadius: 8, padding: 8, borderWidth: 1, borderColor: '#E2E8F0', gap: 5 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: '#0F172A' }}>
                            Tổng hợp xác nhận ({voteCount} lượt)
                          </Text>
                          {!!myVote && (
                            <Text style={{ fontSize: 10, fontWeight: '700', color: '#0369A1' }}>
                              Bạn đã chọn: {myVote === 'FALSE_REPORT' ? 'Báo sai' : myVote === 'CLEARED' ? 'Đã thông' : myVote === 'RECEDING' ? 'Nước rút' : 'Đang ngập'}
                            </Text>
                          )}
                        </View>
                        <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#E2E8F0' }}>
                          {(summary.confirm_count || 0) > 0 && (
                            <View style={{ flex: summary.confirm_count / sumTotal, backgroundColor: '#DC2626' }} />
                          )}
                          {(summary.receding_count || 0) > 0 && (
                            <View style={{ flex: summary.receding_count / sumTotal, backgroundColor: '#D97706' }} />
                          )}
                          {(summary.cleared_count || 0) > 0 && (
                            <View style={{ flex: summary.cleared_count / sumTotal, backgroundColor: '#16A34A' }} />
                          )}
                          {(summary.false_count || 0) > 0 && (
                            <View style={{ flex: summary.false_count / sumTotal, backgroundColor: '#64748B' }} />
                          )}
                        </View>
                        <Text style={{ fontSize: 11, color: '#475569' }}>
                          Ngập/Chặn: {summary.confirm_count || 0} · Nước rút: {summary.receding_count || 0} · Đã thông: {summary.cleared_count || 0} · Báo sai: {summary.false_count || 0}
                        </Text>
                      </View>

                      {votesList.length > 0 && votesList[0].note ? (
                        <Text style={{ fontSize: 12, color: '#334155' }}>
                          💬 Ghi chú mới nhất ({votesList[0].voter_name || 'Người dân'}): "{votesList[0].note}"
                        </Text>
                      ) : null}

                      {quickVoteMsg ? (
                        <Text style={styles.quickFeedbackText}>{quickVoteMsg}</Text>
                      ) : null}

                      {/* 3 nút vote nhanh cùng 1 hàng */}
                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 2 }}>
                        <TouchableOpacity
                          disabled={quickVoting}
                          style={{
                            flex: 1,
                            backgroundColor: '#DC2626',
                            paddingVertical: 10,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: myVote === 'CONFIRM_DANGER' ? 2 : 0,
                            borderColor: '#0F172A',
                          }}
                          onPress={() => handleMapVote('CONFIRM_DANGER')}
                        >
                          <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>
                            {myVote === 'CONFIRM_DANGER' ? '✓ ' : ''}🔴 Đang ngập/Chặn
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={quickVoting}
                          style={{
                            flex: 1,
                            backgroundColor: '#D97706',
                            paddingVertical: 10,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: myVote === 'RECEDING' ? 2 : 0,
                            borderColor: '#0F172A',
                          }}
                          onPress={() => handleMapVote('RECEDING')}
                        >
                          <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>
                            {myVote === 'RECEDING' ? '✓ ' : ''}🟡 Nước đang rút
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={quickVoting}
                          style={{
                            flex: 1,
                            backgroundColor: '#16A34A',
                            paddingVertical: 10,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: myVote === 'CLEARED' ? 2 : 0,
                            borderColor: '#0F172A',
                          }}
                          onPress={() => handleMapVote('CLEARED')}
                        >
                          <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>
                            {myVote === 'CLEARED' ? '✓ ' : ''}🟢 Đường đã thông
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {/* Hàng phụ: Chi tiết & Ảnh + Báo sai */}
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                        <TouchableOpacity
                          style={{
                            flex: 1,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            paddingVertical: 9,
                            borderRadius: 8,
                            backgroundColor: '#EFF6FF',
                            borderWidth: 1,
                            borderColor: '#BFDBFE',
                          }}
                          onPress={() => {
                            const reportId = rep.id;
                            setSelectedReport(null);
                            navigation.navigate('CommunityVerifyScreen', { reportId });
                          }}
                        >
                          <Ionicons name="images-outline" size={14} color="#1D4ED8" />
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>
                            Chi tiết & Ảnh ({votesList.length})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          disabled={quickVoting}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                            paddingHorizontal: 12,
                            paddingVertical: 9,
                            borderRadius: 8,
                            backgroundColor: myVote === 'FALSE_REPORT' ? '#E2E8F0' : '#F1F5F9',
                            borderWidth: myVote === 'FALSE_REPORT' ? 1.5 : 1,
                            borderColor: myVote === 'FALSE_REPORT' ? '#0F172A' : '#CBD5E1',
                          }}
                          onPress={() => handleMapVote('FALSE_REPORT')}
                        >
                          <Ionicons name="close-circle-outline" size={14} color="#475569" />
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569' }}>
                            {myVote === 'FALSE_REPORT' ? '✓ Báo sai' : 'Báo sai'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </ScrollView>
                );
              })()}
            </SafeAreaView>
          </View>
        </Modal>

        <CustomModal
          visible={modalConfig.visible}
          type={modalConfig.type}
          title={modalConfig.title}
          message={modalConfig.message}
          onConfirm={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
          onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
        />
      </View>
    </ScreenSafeArea>
  );
};

// ─── InfoRow helper ──────────────────────────────────────────────────────
const InfoRow = ({ icon, label, value, actionLabel, isLast, onPress }) => (
  <TouchableOpacity
    style={[infoRowStyle.row, isLast && { borderBottomWidth: 0 }]}
    onPress={onPress}
    activeOpacity={onPress ? 0.65 : 1}
    disabled={!onPress}
  >
    <Text style={infoRowStyle.icon}>{icon}</Text>
    <View style={infoRowStyle.body}>
      <Text style={infoRowStyle.label}>{label}</Text>
      <Text style={infoRowStyle.value}>{value}</Text>
    </View>
    {actionLabel ? (
      <View style={infoRowStyle.callBtn}>
        <Ionicons name="call" size={13} color="#FFF" />
        <Text style={infoRowStyle.callBtnText}>{actionLabel}</Text>
      </View>
    ) : null}
  </TouchableOpacity>
);
const infoRowStyle = StyleSheet.create({
  row:   { flexDirection: 'row', alignItems: 'center', paddingVertical: 11,
            borderBottomWidth: 1, borderBottomColor: '#F1F5F9', gap: 12 },
  icon:  { fontSize: 19, width: 26, textAlign: 'center' },
  body:  { flex: 1 },
  label: { fontSize: 11, color: '#64748B', marginBottom: 2 },
  value: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  callBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#16A34A',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  callBtnText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
});

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#0D1421',
  },
  filterBar: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  filterScroll: {
    paddingHorizontal: 12,
    gap: 8,
  },
  filterChip: {
    backgroundColor: '#F5F5F5',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  filterChipActive: {
    backgroundColor: '#1565C0',
    borderColor: '#1565C0',
  },
  filterChipActiveRed: {
    backgroundColor: '#B7131A',
    borderColor: '#B7131A',
  },
  filterChipActiveYellow: {
    backgroundColor: '#F57F17',
    borderColor: '#F57F17',
  },
  filterChipActiveBlue: {
    backgroundColor: '#0288D1',
    borderColor: '#0288D1',
  },
  filterText: {
    fontSize: 12,
    color: '#616161',
    fontWeight: '600',
  },
  filterTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  filterTextActiveRed: {
    color: '#FFF',
    fontWeight: '700',
  },
  filterTextActiveYellow: {
    color: '#FFF',
    fontWeight: '700',
  },
  filterTextActiveBlue: {
    color: '#FFF',
    fontWeight: '700',
  },
  mapContainer: {
    flex: 1,
    position: 'relative',
  },
  map: {
    ...StyleSheet.absoluteFillObject,
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  loadingText: {
    color: '#64748B',
    fontSize: FONTS.sm,
    fontWeight: '600',
  },

  // ── Custom Circular Icon Markers (Tròn Gọn) ───────────────────────
  circlePinText: {
    fontSize: 16,
    textAlign: 'center',
    includeFontPadding: false,
  },
  zoneCirclePin: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
  },
  rescuerCirclePin: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#43A047',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
  },

  zonePinBody: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#FFF',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  zonePinText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '800',
    includeFontPadding: false,
  },

  rescuerPinBody: {
    backgroundColor: '#2E7D32',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#FFF',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  rescuerPinText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '800',
    includeFontPadding: false,
  },

  // ── Callout ───────────────────────────────────────────────────
  calloutBox: {
    backgroundColor: '#FFF',
    borderRadius: RADIUS.md,
    padding: 12,
    minWidth: 190,
    maxWidth: 250,
    ...SHADOWS.card,
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  calloutTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#111',
    marginBottom: 4,
  },
  calloutStatus: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B7131A',
    marginBottom: 4,
  },
  calloutMeta: {
    fontSize: 11,
    color: '#555',
    marginTop: 2,
  },
  calloutNote: {
    fontSize: 11,
    color: '#777',
    marginTop: 4,
    fontStyle: 'italic',
  },

  // ── Area Info Header Overlay ──────────────────────────────────
  topInfoBar: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  areaNameText: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },

  // ── Cụm Nút Điều Khiển Phải ──────────────────────────────────
  rightControlGroup: {
    position: 'absolute',
    top: 62,
    right: 12,
    gap: 8,
    zIndex: 900,
    elevation: 6,
  },
  controlFab: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  controlFabActive: {
    backgroundColor: '#1D4ED8',
    borderColor: '#1E40AF',
  },

  // ── Panel Bảng Chú Giải ──────────────────────────────────────
  legendPanel: {
    position: 'absolute',
    top: 62,
    left: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 6,
    gap: 7,
    maxWidth: 230,
    zIndex: 850,
  },
  legendHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 2,
  },
  legendTitle: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#FFF',
  },
  legendEmojiIcon: {
    fontSize: 13,
    width: 14,
    textAlign: 'center',
  },
  legendMiniPin: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  legendLabel: {
    color: '#1E293B',
    fontSize: 11.5,
    fontWeight: '600',
  },

  // ── Alert Đội cứu hộ Phía Dưới ────────────────────────────────
  rescueAlertContainer: {
    position: 'absolute',
    bottom: 14,
    left: 12,
    right: 12,
  },
  collapsedAlertBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 14,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 5,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  collapsedLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    marginRight: 8,
  },
  collapsedAlertText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
  },
  bottomSheetCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 6,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  grabberTouch: {
    alignItems: 'center',
    paddingVertical: 6,
    marginBottom: 4,
  },
  grabberBar: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
  },
  rescueAlertRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rescueIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rescueAlertTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  rescueAlertDesc: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  detailPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  detailPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },

  // ── Modal bottom sheet ──────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingBottom: 40,
    maxHeight: '80%',
    elevation: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
  },
  modalHandle: {
    width: 40, height: 4,
    backgroundColor: '#DDD',
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 12, marginBottom: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#EEE',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  modalStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  modalStatusDot: {
    width: 8, height: 8,
    borderRadius: 4,
  },
  modalStatusText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  onDutyBadge: {
    backgroundColor: '#E3F2FD',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  onDutyText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1565C0',
    letterSpacing: 0.3,
  },
  modalCard: {
    backgroundColor: '#FAFAFA',
    borderRadius: 14,
    paddingHorizontal: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#EEE',
  },

  // ── GPS card ──────────────────────────────────────────
  gpsCard: {
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    gap: 6,
    backgroundColor: '#F0FDF4',
  },
  gpsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gpsLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#15803D',
    letterSpacing: 0.5,
  },
  gpsDistanceText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#16A34A',
  },
  gpsCoords: {
    fontSize: 12,
    fontWeight: '500',
    color: '#475569',
    fontVariant: ['tabular-nums'],
  },
  zoomBtn: {
    marginTop: 8,
    marginBottom: 2,
    backgroundColor: '#16A34A',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    elevation: 2,
    shadowColor: '#16A34A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  zoomBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  reportPinWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 4,
  },
  reportPinCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    marginTop: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voteCountBadge: {
    marginLeft: -9,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#0F172A',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  voteCountBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    includeFontPadding: false,
  },
  quickSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 24,
  },
  quickHeader: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 8,
    marginBottom: 12,
  },
  quickBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  quickStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  quickStatusText: { fontSize: 11, fontWeight: '800' },
  quickVotePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  quickVotePillText: { fontSize: 11, fontWeight: '700', color: '#0369A1' },
  quickTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  quickAddr: { fontSize: 12, color: '#475569', marginTop: 3 },
  quickThumb: { width: 68, height: 68, borderRadius: 10, backgroundColor: '#E2E8F0' },
  quickMyVoteNote: { fontSize: 11, color: '#0369A1', fontWeight: '600', marginBottom: 6 },
  quickFeedbackText: { fontSize: 12, color: '#0F172A', fontWeight: '600', marginBottom: 8 },
  quickVoteRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  quickVoteBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
  },
  quickVoteBtnActive: {
    borderColor: '#0284C7',
    backgroundColor: '#EFF6FF',
  },
  quickVoteBtnText: { fontSize: 11, fontWeight: '700', color: '#334155', textAlign: 'center' },
  quickDetailBtn: {
    backgroundColor: '#0284C7',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  quickDetailBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  quickMetaTime: { marginLeft: 'auto', fontSize: 11, color: '#64748B', fontWeight: '600' },
  quickPassText: { fontSize: 12, color: '#0369A1', fontWeight: '600', marginTop: 4 },
  quickReporterText: { fontSize: 11, color: '#64748B', marginTop: 4, marginBottom: 8 },
  quickFullPhoto: { width: '100%', height: 170, borderRadius: 12, marginBottom: 10, backgroundColor: '#E2E8F0' },
  quickDescBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  quickDescText: { fontSize: 13, color: '#334155', lineHeight: 18 },
  quickSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 10,
  },
  quickSumItem: { fontSize: 11, fontWeight: '700', color: '#334155' },
  truthVoteRow: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  truthBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
  },
  truthBtnReal: { backgroundColor: '#16A34A' },
  truthBtnFake: { backgroundColor: '#DC2626' },
  truthBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  quickLogBox: {
    marginTop: 6,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 4,
  },
  quickLogTitle: { fontSize: 12, fontWeight: '800', color: '#0F172A', marginBottom: 2 },
  quickLogItem: { fontSize: 12, color: '#334155', lineHeight: 17 },
  sheetTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 6,
  },
  sheetCloseBtn: {
    position: 'absolute',
    right: 0,
    top: -2,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTabs: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 3,
    gap: 4,
    marginTop: 10,
    marginBottom: 12,
  },
  sheetTabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  sheetTabBtnActive: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  sheetTabText: { fontSize: 12, fontWeight: '700', color: '#64748B' },
  sheetTabTextActive: { color: '#0F172A' },
  metaChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  metaChipText: { fontSize: 11, fontWeight: '600', color: '#334155' },
  ratioWrap: { marginBottom: 10 },
  ratioBar: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    marginBottom: 6,
  },
  ratioLegend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  ratioLegendItem: { fontSize: 11, fontWeight: '600', color: '#475569' },
  myVotePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0F9FF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  logTimeline: { gap: 8 },
  emptyLogText: { fontSize: 13, color: '#64748B', textAlign: 'center', paddingVertical: 16 },
  logRow: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  logRowHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  logRowName: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  logRowVerdict: { fontSize: 11, fontWeight: '700', color: '#0369A1' },
  logRowTime: { fontSize: 11, color: '#64748B', marginBottom: 4 },
  logRowNote: { fontSize: 12, color: '#334155', lineHeight: 17 },
  logRowImg: { width: '100%', height: 120, borderRadius: 8, marginTop: 6 },
});

export default MapScreen;
