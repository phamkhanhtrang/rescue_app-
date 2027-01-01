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
 *  - Ký hiệu vùng, đội cứu hộ, báo cáo: theo bộ chuẩn constants/symbols.js
 *  - Vùng cảnh báo nguy hiểm (Circles) màu sắc trực quan
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  ActivityIndicator, Animated, ScrollView,
  Modal, Linking, Image, useWindowDimensions
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';

import MapView, { Marker, PROVIDER_GOOGLE, Circle, Callout, Polyline } from '../../../components/common/AppMap';
import * as Location from 'expo-location';
import { useAuth } from '../../../context/AuthContext';
import useUserLocation from '../../../hooks/useUserLocation';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import CustomModal from '../../../components/common/CustomModal';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS } from '../../../constants/citizen/theme';
import API from '../../../services/api';
import { layoutPoints, zoomFromRegion } from '../../../utils/mapLayout';
import { getReportRoad, isMapPointValid, reportToPoint, teamToPoint, zoneToPoint } from '../../../utils/mapPoints';
import { ACTIVE_MISSION_STATUSES, getHazardIcon, getSeverity } from '../../../constants/symbols';
import { MapClusters, MapLegendRows, RoundPin, TeamPin, ZoneArea, ZonePin } from '../../../components/common/MapSymbols';
import Ico from '../../../components/common/Ico';
import { TEAM_ICON_NAME, ZONE_ICON_NAME } from '../../../constants/icons';
import { P } from '../../../constants/palette';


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
      <View style={[styles.markerDot, { backgroundColor: color, borderColor: P.white }]} />
    </Animated.View>
  );
};

const INITIAL_DELTA = 0.05;
// Dùng khi chưa biết vị trí người dùng (trung tâm Đà Nẵng, giống các màn hình khác)
const DEFAULT_CENTER = { latitude: 16.0544, longitude: 108.2022 };

const LOCATION_HINT = {
  checking: 'Đang xác định vị trí...',
  searching: 'Đang xác định vị trí...',
  ready: 'Vị trí hiện tại của bạn',
  denied: 'Chưa bật vị trí · Chạm để bật',
  unavailable: 'Không lấy được vị trí · Chạm để thử lại',
};

const OPEN_SOS_STATUSES = ['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'];

/** SOS đang mở của chính người dùng, ưu tiên yêu cầu đã có đội nhận. */
const pickMyRescue = (sosRows, missions) => {
  const open = sosRows.filter(sos =>
    OPEN_SOS_STATUSES.includes(sos.status) && sos.verification_status !== 'INCORRECT');
  const sos = open.find(row => row.assigned_mission) || open[0];
  if (!sos) return null;
  return { sos, mission: missions.find(m => m.id === sos.assigned_mission) || null };
};

/** Câu mô tả theo đúng trạng thái thật của đội, không nói "đang đến" khi đội chưa đi. */
const getMyRescueText = ({ sos, mission }) => {
  if (!sos.assigned_mission) {
    return { title: 'Yêu cầu SOS đang chờ phân đội', desc: 'Chưa có đội nhận. Chạm để theo dõi hoặc bổ sung thông tin.' };
  }
  const team = mission?.rescuer_unit || mission?.rescuer_name || sos.assigned_rescuer_name || 'Đội cứu hộ';
  switch (mission?.status || sos.assigned_mission_status) {
    case 'PENDING_ACCEPTANCE': return { title: `Đang chờ ${team} xác nhận` };
    case 'ON_MY_WAY':          return { title: `${team} đang đến` };
    case 'ACTIVE':             return { title: `${team} đã tới hiện trường` };
    case 'NEEDS_HELP':         return { title: `${team} đang chờ thêm chi viện` };
    default:                   return { title: `${team} đã nhận yêu cầu của bạn` };
  }
};

// ─── Main Component ───────────────────────────────────────────────────────────
const MapScreen = ({ navigation, route }) => {
  const { userInfo, userToken } = useAuth();
  const { location, status: locationStatus, enable: enableLocation } = useUserLocation();
  const [addressName, setAddressName]         = useState('');
  const [zonesList, setZonesList]             = useState([]);
  const [alertsList, setAlertsList]           = useState([]);
  const [fieldReportsList, setFieldReportsList] = useState([]);
  const [activeMissionZoneIds, setActiveMissionZoneIds] = useState(new Set());
  const [activeMissionsList, setActiveMissionsList] = useState([]);
  const [myRescue, setMyRescue]               = useState(null);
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
  const { width: screenWidth }                = useWindowDimensions();
  const [mapZoom, setMapZoom]                 = useState(() => zoomFromRegion(INITIAL_DELTA, screenWidth));
  const [isBottomCollapsed, setIsBottomCollapsed] = useState(false);

  // ─── Có vị trí mới: đưa bản đồ về đó và tra tên địa điểm ─────────────────
  useEffect(() => {
    if (!location) return undefined;
    let cancelled = false;
    mapRef.current?.animateToRegion({
      ...location,
      latitudeDelta: INITIAL_DELTA,
      longitudeDelta: INITIAL_DELTA,
    }, 500);
    Location.reverseGeocodeAsync(location)
      .then((reverse) => {
        const r = reverse?.[0];
        if (!r || cancelled) return;
        const streetPart = [r.streetNumber, r.street || r.subregion].filter(Boolean).join(' ').trim();
        const areaPart = [r.district, r.city].filter(Boolean).join(', ').trim();
        setAddressName([streetPart, areaPart].filter(Boolean).join(', '));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [location]);

  // ─── Fetch Data ─────────────────────────────────────────────────────────────
  const fetchMapData = useCallback(async () => {
    try {
      setLoadingData(true);
      const [zonesRes, missionsRes, alertsRes, rescuersRes, fieldReportsRes, mySosRes] = await Promise.all([
        API.zones.getAll(),
        API.missions.getAll(),
        API.alerts.getAll({ is_active: 'true', tab: 'all' }),
        API.rescuers.getAll(),
        API.fieldReports.getAll({ active_only: 'true' }).catch(() => ({ results: [] })),
        userInfo?.id ? API.sos.getAll({ citizen: userInfo.id }).catch(() => null) : { results: [] },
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

      // Chỉ nói về đội cứu hộ của chính người dùng. Tải lỗi thì giữ nguyên thông tin đang có.
      if (mySosRes) {
        setMyRescue(pickMyRescue(Array.isArray(mySosRes) ? mySosRes : mySosRes.results || [], rawMissions));
      }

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
  }, [userInfo?.id]);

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

  const myMission = myRescue?.mission || null;
  const myRescueText = myRescue ? getMyRescueText(myRescue) : null;

  const [filterType, setFilterType] = useState('ALL'); // 'ALL' | 'NO_TEAM' | 'HAS_TEAM' | 'ALERTS'

  const zoneHasTeam = (zone) => activeMissionZoneIds.has(zone.id);
  const zonesWithTeamCount = zonesList.filter(zoneHasTeam).length;
  const filteredZones = zonesList.filter(zone => {
    if (filterType === 'NO_TEAM') return !zoneHasTeam(zone);
    if (filterType === 'HAS_TEAM') return zoneHasTeam(zone);
    return true;
  });

  const showReports = filterType === 'ALL' || filterType === 'ALERTS';
  const placed = layoutPoints([
    ...(filterType !== 'ALERTS' ? filteredZones.map(zoneToPoint) : []),
    ...(showReports ? fieldReportsList.map(reportToPoint) : []),
    ...rescuersList.map(teamToPoint),
  ].filter(isMapPointValid), mapZoom);
  // Vị trí của ký hiệu đứng riêng; ký hiệu đã nằm trong cụm thì không có ở đây
  const pins = new Map(placed.filter((p) => p.members.length === 1)
    .map((p) => [p.key, { latitude: p.lat, longitude: p.lng }]));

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
            <Text style={[styles.filterText, filterType === 'ALL' && styles.filterTextActive]}><Ico name="earth" /> Tất cả ({zonesList.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterType === 'NO_TEAM' && styles.filterChipActiveRed]}
            onPress={() => setFilterType('NO_TEAM')}
          >
            <Text style={[styles.filterText, filterType === 'NO_TEAM' && styles.filterTextActiveRed]}><Ico name={ZONE_ICON_NAME} /> Chưa có đội ({zonesList.length - zonesWithTeamCount})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterType === 'HAS_TEAM' && styles.filterChipActiveYellow]}
            onPress={() => setFilterType('HAS_TEAM')}
          >
            <Text style={[styles.filterText, filterType === 'HAS_TEAM' && styles.filterTextActiveYellow]}><Ico name={TEAM_ICON_NAME} /> Đã có đội ({zonesWithTeamCount})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, filterType === 'ALERTS' && styles.filterChipActiveBlue]}
            onPress={() => setFilterType('ALERTS')}
          >
            <Text style={[styles.filterText, filterType === 'ALERTS' && styles.filterTextActiveBlue]}><Ico name="alert-outline" /> Vùng nguy hiểm ({alertsList.length + fieldReportsList.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, { backgroundColor: P.orange600, borderColor: P.orange600 }]}
            onPress={() => navigation.navigate('FieldReportScreen')}
          >
            <Text style={[styles.filterText, { color: P.white, fontWeight: '800' }]}>
              <Ico name="bullhorn-outline" /> Báo đường ngập / sự cố
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <View style={styles.mapContainer}>
        {locationStatus !== 'checking' ? (
          <MapView
            ref={mapRef}
            provider={PROVIDER_GOOGLE}
            style={styles.map}
            mapType={mapType}
            initialRegion={{
              ...(location || DEFAULT_CENTER),
              latitudeDelta:  INITIAL_DELTA,
              longitudeDelta: INITIAL_DELTA,
            }}
            onRegionChangeComplete={(reg) => setMapZoom(zoomFromRegion(reg.longitudeDelta, screenWidth))}
            showsUserLocation={Boolean(location)}
            showsMyLocationButton={false}
            zoomEnabled={true}
            scrollEnabled={true}
          >
            {/* ── Vùng cảnh báo từ alerts API ─────────────────────────────── */}
            {(filterType === 'ALL' || filterType === 'ALERTS') && alertsList.map((alert) => {
              const colors = getSeverity(alert.severity === 'EMERGENCY' ? 'CRITICAL' : alert.severity === 'WARNING' ? 'HIGH' : alert.severity);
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
                  strokeColor={colors.color}
                  strokeWidth={2}
                />
              );
            })}

            {/* ── Điểm / Đoạn đường sự cố từ người dân (1 điểm = chỉ icon, đoạn đường = tô màu + icon, kèm số vote) ── */}
            {showReports && fieldReportsList.map((rep) => {
              const rLat = parseFloat(rep.location_lat);
              const rLng = parseFloat(rep.location_lng);
              if (!rLat || !rLng || isNaN(rLat) || isNaN(rLng)) return null;
              const isCleared = rep.status === 'CLEARED';
              const isVer = rep.status === 'VERIFIED' || rep.is_verified;
              const isReceding = rep.status === 'RECEDING';
              const strokeCol = isCleared ? P.green600 : isReceding ? P.amber600 : isVer ? P.red600 : P.orange600;
              const roadCoords = getReportRoad(rep);
              const hasSegment = roadCoords.length >= 2;
              const markerPt = hasSegment
                ? roadCoords[Math.floor(roadCoords.length / 2)]
                : { latitude: rLat, longitude: rLng };
              const voteCount = rep.total_votes || rep.report_count || 1;
              const pin = pins.get(`report:${rep.id}`);
              if (!pin) return null;
              const openQuickSheet = () => focusOnReport(rep, markerPt);

              return (
                <React.Fragment key={`field-rep-${rep.id}`}>
                  {hasSegment && (
                    <>
                      <Polyline
                        coordinates={roadCoords}
                        strokeColor={P.white}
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
                    coordinate={pin}
                    anchor={{ x: 0.5, y: 0.5 }}
                    zIndex={5}
                    onPress={openQuickSheet}
                  >
                    <View collapsable={false} pointerEvents="none" style={styles.reportPinWrap}>
                      <View collapsable={false} style={{ marginTop: 6 }}>
                        <RoundPin
                          color={strokeCol}
                          icon={getHazardIcon(rep.hazard_type)}
                          size={26}
                          borderColor={isReceding ? P.amber200 : P.white}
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
              const hasTeam = zoneHasTeam(zone);
              const severity = getSeverity(zone.severity);
              const lat     = parseFloat(zone.location_lat);
              const lng     = parseFloat(zone.location_lng);
              if (!lat || !lng || isNaN(lat) || isNaN(lng)) return null;
              const pin = pins.get(`zone:${zone.id}`);

              return (
                <React.Fragment key={`zone-frag-${zone.id}`}>
                  <ZoneArea
                    latitude={lat}
                    longitude={lng}
                    radius={Number(zone.radius_meters) || 800}
                    severity={zone.severity}
                    hasTeam={hasTeam}
                  />

                  {pin && <Marker
                    coordinate={pin}
                    anchor={{ x: 0.5, y: 0.5 }}
                    zIndex={2}
                  >
                    <ZonePin severity={zone.severity} />

                    <Callout tooltip>
                      <View style={styles.calloutBox}>
                        <Text style={styles.calloutTitle}>{zone.name}</Text>
                        <Text style={[styles.calloutStatus, { color: severity.color }]}>
                          {severity.label} · {hasTeam ? 'Đã có đội' : 'Chưa có đội'}
                        </Text>
                        {zone.incident_type ? (
                          <Text style={styles.calloutMeta}><Ico name="alert-outline" /> {zone.incident_type}</Text>
                        ) : null}
                        {zone.people_affected > 0 && (
                          <Text style={styles.calloutMeta}><Ico name="account-group-outline" /> {zone.people_affected} người ảnh hưởng</Text>
                        )}
                        {zone.rescuers_needed > 0 && (
                          <Text style={styles.calloutMeta}><Ico name="account-hard-hat" /> Cần {zone.rescuers_needed} lực lượng cứu hộ</Text>
                        )}
                        {zone.description ? (
                          <Text style={styles.calloutNote} numberOfLines={2}>{zone.description}</Text>
                        ) : null}
                      </View>
                    </Callout>
                  </Marker>}
                </React.Fragment>
              );
            })}

            {/* ── Rescuer Markers ───────────────────────────────────────────── */}
            {rescuersList.map((rescuer) => {
              const rp = rescuer.rescuer_profile;
              if (!rp) return null;
              const pin = pins.get(`team:${rescuer.id}`);
              if (!pin) return null;
              const unitName = rp.unit_name || 'Đội Cứu Hộ';
              return (
                <Marker
                  key={`rescuer-${rescuer.id}`}
                  coordinate={pin}
                  anchor={{ x: 0.5, y: 0.5 }}
                  zIndex={999}
                >
                  <TeamPin />

                  <Callout tooltip>
                    <View style={styles.calloutBox}>
                      <Text style={styles.calloutTitle}>Đội cứu hộ đang sẵn sàng</Text>
                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: P.slate900 }}>
                        {unitName}
                      </Text>
                      <Text style={{ fontSize: 12, color: P.slate600, marginTop: 4 }}>
                        Trưởng nhóm: {rescuer.full_name}
                      </Text>
                      <Text style={{ fontSize: 12, color: P.slate600 }}>
                        SĐT: {rescuer.phone}
                      </Text>
                      <Text style={{ fontSize: 12, color: P.green600, marginTop: 4, fontWeight: 'bold' }}>
                        Đang hoạt động
                      </Text>
                    </View>
                  </Callout>
                </Marker>
              );
            })}
            <MapClusters placed={placed} mapRef={mapRef} />
          </MapView>
        ) : (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={COLORS.action} />
            <Text style={styles.loadingText}>Đang tải dữ liệu vị trí bản đồ...</Text>
          </View>
        )}

        {/* ── Area Info Header Overlay ────────────────────────────────────── */}
        <TouchableOpacity
          style={styles.topInfoBar}
          onPress={enableLocation}
          disabled={!['denied', 'unavailable'].includes(locationStatus)}
          activeOpacity={0.8}
        >
          <Ionicons name={location ? 'location' : 'location-outline'} size={16} color={COLORS.action} />
          <Text style={styles.areaNameText} numberOfLines={1}>
            {addressName || LOCATION_HINT[locationStatus]}
          </Text>
          {loadingData && <ActivityIndicator size="small" color={COLORS.action} style={{ marginLeft: 6 }} />}
        </TouchableOpacity>

        {/* ── Cụm Nút Điều Khiển Phải ────────────────────────────────────── */}
        <View style={styles.rightControlGroup}>
          <TouchableOpacity
            style={styles.controlFab}
            onPress={() => {
              if (!location) {
                enableLocation();
              } else if (mapRef.current) {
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
            <Ionicons name="locate" size={19} color={P.slate800} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.controlFab, mapType === 'satellite' && styles.controlFabActive]}
            onPress={() => setMapType(prev => prev === 'standard' ? 'satellite' : 'standard')}
            activeOpacity={0.8}
            accessibilityLabel="Đổi kiểu bản đồ"
          >
            <Ionicons name="layers-outline" size={19} color={mapType === 'satellite' ? P.white : P.slate800} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.controlFab, showLegend && styles.controlFabActive]}
            onPress={() => setShowLegend(prev => !prev)}
            activeOpacity={0.8}
            accessibilityLabel="Bật tắt chú giải bản đồ"
          >
            <Ionicons name="information-circle-outline" size={20} color={showLegend ? P.white : P.slate800} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.controlFab}
            onPress={fetchMapData}
            disabled={loadingData}
            activeOpacity={0.8}
            accessibilityLabel="Làm mới dữ liệu bản đồ"
          >
            <Ionicons name="refresh" size={19} color={P.slate800} />
          </TouchableOpacity>
        </View>

        {/* ── Bảng Chú Giải Ký Hiệu (Mở khi bấm nút i) ───────────────────── */}
        {showLegend && (
          <View style={styles.legendPanel}>
            <View style={styles.legendHeader}>
              <Text style={styles.legendTitle}>Chú giải bản đồ</Text>
              <TouchableOpacity onPress={() => setShowLegend(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={16} color={P.slate500} />
              </TouchableOpacity>
            </View>
            <MapLegendRows showAlerts />
          </View>
        )}

        {/* ── Thẻ đội cứu hộ: chỉ hiện khi người dùng có yêu cầu SOS đang mở ── */}
        {myRescue && (
          <View style={styles.rescueAlertContainer}>
            {isBottomCollapsed ? (
              <TouchableOpacity
                style={styles.collapsedAlertBar}
                onPress={() => setIsBottomCollapsed(false)}
                activeOpacity={0.85}
              >
                <View style={styles.collapsedLeftRow}>
                  <Ico name={myRescue.sos.assigned_mission ? TEAM_ICON_NAME : 'clock-outline'} size={18} color={P.blue700} />
                  <Text style={styles.collapsedAlertText} numberOfLines={1}>{myRescueText.title}</Text>
                </View>
                <Ionicons name="chevron-up" size={18} color={P.slate600} />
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

                <TouchableOpacity
                  style={styles.rescueAlertRow}
                  onPress={() => {
                    if (!myMission) {
                      navigation.navigate('SOSTrackingScreen', { sosId: myRescue.sos.id });
                      return;
                    }
                    const lat = Number(myMission.rescuer_lat || myRescue.sos.location_lat);
                    const lng = Number(myMission.rescuer_lng || myRescue.sos.location_lng);
                    if (lat && lng && mapRef.current) {
                      mapRef.current.animateToRegion({
                        latitude: lat,
                        longitude: lng,
                        latitudeDelta: 0.012,
                        longitudeDelta: 0.012,
                      }, 900);
                    }
                    setSelectedMission(myMission);
                    setShowTeamModal(true);
                  }}
                  activeOpacity={0.85}
                >
                  <View style={[styles.rescueIconBadge, !myRescue.sos.assigned_mission && { backgroundColor: P.slate100 }]}>
                    <Ico name={myRescue.sos.assigned_mission ? TEAM_ICON_NAME : 'clock-outline'} size={24} color={P.blue700} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rescueAlertTitle, !myRescue.sos.assigned_mission && { color: P.slate700 }]}>
                      {myRescueText.title}
                    </Text>
                    <Text style={styles.rescueAlertDesc} numberOfLines={2}>
                      {myRescueText.desc || [
                        myMission?.zone_name && formatZoneDisplayName(myMission.zone_name),
                        formatDistanceLabel(location?.latitude, location?.longitude, myMission?.rescuer_lat, myMission?.rescuer_lng),
                      ].filter(Boolean).join(' · ') || 'Chạm để xem chi tiết'}
                    </Text>
                  </View>
                  <View style={styles.detailPill}>
                    <Text style={styles.detailPillText}>Chi tiết</Text>
                    <Ionicons name="chevron-forward" size={14} color={P.green700} />
                  </View>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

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
                  <Ionicons name="close" size={18} color={P.slate500} />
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
                        { backgroundColor: m.status === 'ACTIVE' ? P.green100 : P.amber100 }]}>
                        <View style={[styles.modalStatusDot,
                          { backgroundColor: m.status === 'ACTIVE' ? P.green600 : P.amber600 }]} />
                        <Text style={[styles.modalStatusText,
                          { color: m.status === 'ACTIVE' ? P.green700 : P.amber700 }]}>
                          {m.status === 'ACTIVE' ? 'Đang hoạt động'
                            : m.status === 'ON_MY_WAY' ? 'Đang trên đường'
                            : m.status === 'NEEDS_HELP' ? 'Cần hỗ trợ'
                            : m.status === 'PENDING_ACCEPTANCE' ? 'Chờ đội xác nhận'
                            : m.status === 'ACCEPTED' ? 'Đã nhận nhiệm vụ'
                            : 'Đang xử lý'}
                        </Text>
                      </View>
                      {m.rescuer_on_duty && (
                        <View style={styles.onDutyBadge}>
                          <Text style={styles.onDutyText}>Sẵn sàng hỗ trợ</Text>
                        </View>
                      )}
                    </View>

                    <View style={styles.modalCard}>
                      <InfoRow icon="office-building-outline" label="Đơn vị / Tổ chức"
                        value={m.rescuer_unit || 'Đội Cứu hộ'} />
                      <InfoRow icon="account-outline" label="Chỉ huy đội"
                        value={leaderLabel} />
                      <InfoRow icon="phone" label="Liên hệ khẩn cấp"
                        value={m.rescuer_phone || 'Chưa có số'}
                        onPress={m.rescuer_phone ? () => Linking.openURL(`tel:${m.rescuer_phone}`) : undefined}
                        actionLabel={m.rescuer_phone ? 'Gọi ngay' : undefined}
                      />
                      <InfoRow icon="medical-bag" label="Chuyên môn"
                        value={m.rescuer_specialty || 'Tìm kiếm & Cứu nạn'} />
                      <InfoRow icon="map-marker-outline" label="Khu vực nhiệm vụ"
                        value={m.zone_name ? formatZoneDisplayName(m.zone_name) : 'Điểm SOS của bạn'} />
                      <InfoRow icon="account-group-outline" label="Lực lượng trong vùng"
                        value={m.zone ? `${zoneMissions.length} nhiệm vụ đang hoạt động` : '1 đội phụ trách'}
                        isLast
                      />
                    </View>

                    {m.rescuer_lat ? (
                      <View style={styles.gpsCard}>
                        <View style={styles.gpsHeaderRow}>
                          <Text style={styles.gpsLabel}>Vị trí đội cứu hộ</Text>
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
                          <Ionicons name="locate" size={16} color={P.white} />
                          <Text style={styles.zoomBtnText}>Xem vị trí trên bản đồ</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={[styles.gpsCard, { borderColor: P.slate200, backgroundColor: P.slate50 }]}>
                        <Text style={[styles.gpsLabel, { color: P.slate500 }]}>Vị trí đội cứu hộ</Text>
                        <Text style={[styles.gpsCoords, { color: P.slate400 }]}>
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
            <SafeAreaView style={{ maxHeight: '78%', backgroundColor: P.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', paddingTop: 8 }}>
              <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: P.slate300, alignSelf: 'center', marginBottom: 4 }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: P.slate200 }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: P.slate900 }}>
                  Chi tiết trên bản đồ
                </Text>
                <TouchableOpacity style={{ padding: 4 }} onPress={() => setSelectedReport(null)}>
                  <MaterialCommunityIcons name="close" size={24} color={P.slate500} />
                </TouchableOpacity>
              </View>
              {selectedReport && (() => {
                const rep = selectedReport;
                const isCleared = rep.status === 'CLEARED';
                const isReceding = rep.status === 'RECEDING';
                const isVer = rep.status === 'VERIFIED' || rep.is_verified;
                const statusColor = isCleared ? P.green600 : isReceding ? P.amber600 : isVer ? P.red600 : P.orange600;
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
                      title: 'Đã cập nhật hiện trường',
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
                      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: P.amber50, alignItems: 'center', justifyContent: 'center' }}>
                        <MaterialCommunityIcons name="waves" size={24} color={P.orange600} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: P.slate900 }}>{reportTitle}</Text>
                        <Text style={{ fontSize: 12, color: P.slate500, marginTop: 2 }}>
                          {rep.status_display || rep.status} ({voteCount} xác nhận){distLabel ? ` · Cách ${distLabel}` : ''}
                        </Text>
                      </View>
                      {distLabel ? (
                        <View style={{ backgroundColor: P.blue50, borderWidth: 1, borderColor: P.blue200, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 }}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: P.blue700 }}>{distLabel}</Text>
                        </View>
                      ) : null}
                    </View>

                    <View style={{ backgroundColor: P.slate50, borderRadius: 12, padding: 12, gap: 8, borderWidth: 1, borderColor: P.slate200 }}>
                      <Text style={{ fontSize: 13, color: P.slate900, lineHeight: 20 }}>
                        <Ico name="map-marker-outline" /> Vị trí: {rep.address || `${Number(rep.location_lat).toFixed(5)}, ${Number(rep.location_lng).toFixed(5)}`}
                      </Text>
                      {!!rep.passability && (
                        <Text style={{ fontSize: 13, color: P.slate900, lineHeight: 20 }}>
                          <Ico name="car" /> Lưu thông: {passMap[rep.passability] || rep.passability}
                        </Text>
                      )}
                      {!!rep.description && (
                        <Text style={{ fontSize: 13, color: P.slate900, lineHeight: 20 }}>
                          <Ico name="text" /> Mô tả: {rep.description}
                        </Text>
                      )}

                      {/* Tổng hợp xác nhận cộng đồng */}
                      <View style={{ backgroundColor: P.slate50, borderRadius: 8, padding: 8, borderWidth: 1, borderColor: P.slate200, gap: 5 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: P.slate900 }}>
                            Tổng hợp xác nhận ({voteCount} lượt)
                          </Text>
                          {!!myVote && (
                            <Text style={{ fontSize: 12, fontWeight: '700', color: P.blue700 }}>
                              Bạn đã chọn: {myVote === 'FALSE_REPORT' ? 'Báo sai' : myVote === 'CLEARED' ? 'Đã thông' : myVote === 'RECEDING' ? 'Nước rút' : 'Đang ngập'}
                            </Text>
                          )}
                        </View>
                        <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: P.slate200 }}>
                          {(summary.confirm_count || 0) > 0 && (
                            <View style={{ flex: summary.confirm_count / sumTotal, backgroundColor: P.red600 }} />
                          )}
                          {(summary.receding_count || 0) > 0 && (
                            <View style={{ flex: summary.receding_count / sumTotal, backgroundColor: P.amber600 }} />
                          )}
                          {(summary.cleared_count || 0) > 0 && (
                            <View style={{ flex: summary.cleared_count / sumTotal, backgroundColor: P.green600 }} />
                          )}
                          {(summary.false_count || 0) > 0 && (
                            <View style={{ flex: summary.false_count / sumTotal, backgroundColor: P.slate500 }} />
                          )}
                        </View>
                        <Text style={{ fontSize: 12, color: P.slate600 }}>
                          Ngập/Chặn: {summary.confirm_count || 0} · Nước rút: {summary.receding_count || 0} · Đã thông: {summary.cleared_count || 0} · Báo sai: {summary.false_count || 0}
                        </Text>
                      </View>

                      {votesList.length > 0 && votesList[0].note ? (
                        <Text style={{ fontSize: 12, color: P.slate700 }}>
                          <Ico name="message-text-outline" /> Ghi chú mới nhất ({votesList[0].voter_name || 'Người dân'}): "{votesList[0].note}"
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
                            backgroundColor: P.red600,
                            paddingVertical: 10,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: myVote === 'CONFIRM_DANGER' ? 2 : 0,
                            borderColor: P.slate900,
                          }}
                          onPress={() => handleMapVote('CONFIRM_DANGER')}
                        >
                          <Text style={{ color: P.white, fontSize: 12, fontWeight: '800' }}>
                            {myVote === 'CONFIRM_DANGER' && <Ico name="check" />} Đang ngập/Chặn
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={quickVoting}
                          style={{
                            flex: 1,
                            backgroundColor: P.amber600,
                            paddingVertical: 10,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: myVote === 'RECEDING' ? 2 : 0,
                            borderColor: P.slate900,
                          }}
                          onPress={() => handleMapVote('RECEDING')}
                        >
                          <Text style={{ color: P.white, fontSize: 12, fontWeight: '800' }}>
                            {myVote === 'RECEDING' && <Ico name="check" />} Nước đang rút
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={quickVoting}
                          style={{
                            flex: 1,
                            backgroundColor: P.green600,
                            paddingVertical: 10,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: myVote === 'CLEARED' ? 2 : 0,
                            borderColor: P.slate900,
                          }}
                          onPress={() => handleMapVote('CLEARED')}
                        >
                          <Text style={{ color: P.white, fontSize: 12, fontWeight: '800' }}>
                            {myVote === 'CLEARED' && <Ico name="check" />} Đường đã thông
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
                            backgroundColor: P.blue50,
                            borderWidth: 1,
                            borderColor: P.blue200,
                          }}
                          onPress={() => {
                            const reportId = rep.id;
                            setSelectedReport(null);
                            navigation.navigate('CommunityVerifyScreen', { reportId });
                          }}
                        >
                          <Ionicons name="images-outline" size={14} color={P.blue700} />
                          <Text style={{ fontSize: 12, fontWeight: '700', color: P.blue700 }}>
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
                            backgroundColor: myVote === 'FALSE_REPORT' ? P.slate200 : P.slate100,
                            borderWidth: myVote === 'FALSE_REPORT' ? 1.5 : 1,
                            borderColor: myVote === 'FALSE_REPORT' ? P.slate900 : P.slate300,
                          }}
                          onPress={() => handleMapVote('FALSE_REPORT')}
                        >
                          <Ionicons name="close-circle-outline" size={14} color={P.slate600} />
                          <Text style={{ fontSize: 12, fontWeight: '700', color: P.slate600 }}>
                            {myVote === 'FALSE_REPORT' && <Ico name="check" />} Báo sai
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
    <Ico name={icon} size={20} color={P.slate500} style={infoRowStyle.icon} />
    <View style={infoRowStyle.body}>
      <Text style={infoRowStyle.label}>{label}</Text>
      <Text style={infoRowStyle.value}>{value}</Text>
    </View>
    {actionLabel ? (
      <View style={infoRowStyle.callBtn}>
        <Ionicons name="call" size={13} color={P.white} />
        <Text style={infoRowStyle.callBtnText}>{actionLabel}</Text>
      </View>
    ) : null}
  </TouchableOpacity>
);
const infoRowStyle = StyleSheet.create({
  row:   { flexDirection: 'row', alignItems: 'center', paddingVertical: 11,
            borderBottomWidth: 1, borderBottomColor: P.slate100, gap: 12 },
  icon:  { fontSize: 19, width: 26, textAlign: 'center' },
  body:  { flex: 1 },
  label: { fontSize: 12, color: P.slate500, marginBottom: 2 },
  value: { fontSize: 14, fontWeight: '600', color: P.slate900 },
  callBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: P.green600,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  callBtnText: {
    color: P.white,
    fontSize: 12,
    fontWeight: '700',
  },
});

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: P.night,
  },
  filterBar: {
    backgroundColor: P.white,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: P.slate200,
    elevation: 2,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  filterScroll: {
    paddingHorizontal: 12,
    gap: 8,
  },
  filterChip: {
    backgroundColor: P.slate100,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  filterChipActive: {
    backgroundColor: P.blue700,
    borderColor: P.blue700,
  },
  filterChipActiveRed: {
    backgroundColor: P.red700,
    borderColor: P.red700,
  },
  filterChipActiveYellow: {
    backgroundColor: P.amber600,
    borderColor: P.amber600,
  },
  filterChipActiveBlue: {
    backgroundColor: P.blue700,
    borderColor: P.blue700,
  },
  filterText: {
    fontSize: 12,
    color: P.slate500,
    fontWeight: '600',
  },
  filterTextActive: {
    color: P.white,
    fontWeight: '700',
  },
  filterTextActiveRed: {
    color: P.white,
    fontWeight: '700',
  },
  filterTextActiveYellow: {
    color: P.white,
    fontWeight: '700',
  },
  filterTextActiveBlue: {
    color: P.white,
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
    backgroundColor: P.slate50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  loadingText: {
    color: P.slate500,
    fontSize: FONTS.sm,
    fontWeight: '600',
  },

  // ── Custom Circular Icon Markers (Tròn Gọn) ───────────────────────
  zoneCirclePin: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2.5,
    borderColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
  },

  zonePinBody: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: P.white,
    elevation: 6,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  zonePinText: {
    color: P.white,
    fontSize: 12,
    fontWeight: '800',
    includeFontPadding: false,
  },

  rescuerPinBody: {
    backgroundColor: P.green700,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: P.white,
    elevation: 6,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  rescuerPinText: {
    color: P.white,
    fontSize: 12,
    fontWeight: '800',
    includeFontPadding: false,
  },

  // ── Callout ───────────────────────────────────────────────────
  calloutBox: {
    backgroundColor: P.white,
    borderRadius: RADIUS.md,
    padding: 12,
    minWidth: 190,
    maxWidth: 250,
    ...SHADOWS.card,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  calloutTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: P.slate900,
    marginBottom: 4,
  },
  calloutStatus: {
    fontSize: 12,
    fontWeight: '600',
    color: P.red700,
    marginBottom: 4,
  },
  calloutMeta: {
    fontSize: 12,
    color: P.slate600,
    marginTop: 2,
  },
  calloutNote: {
    fontSize: 12,
    color: P.slate500,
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
    borderColor: P.slate200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 4,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  areaNameText: {
    flex: 1,
    color: P.slate900,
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
    backgroundColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  controlFabActive: {
    backgroundColor: P.blue700,
    borderColor: P.blue800,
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
    borderColor: P.slate200,
    elevation: 6,
    shadowColor: P.black,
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
    color: P.slate500,
    fontSize: 12,
    fontWeight: '800',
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
    backgroundColor: P.white,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 14,
    elevation: 6,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 5,
    borderWidth: 1,
    borderColor: P.slate200,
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
    color: P.slate900,
    flex: 1,
  },
  bottomSheetCard: {
    backgroundColor: P.white,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 6,
    elevation: 8,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    borderWidth: 1,
    borderColor: P.slate200,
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
    backgroundColor: P.slate300,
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
    backgroundColor: P.green100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rescueAlertTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: P.slate900,
  },
  rescueAlertDesc: {
    fontSize: 12,
    color: P.slate600,
    marginTop: 2,
  },
  detailPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: P.green100,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  detailPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: P.green700,
  },

  // ── Modal bottom sheet ──────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: P.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingBottom: 40,
    maxHeight: '80%',
    elevation: 20,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
  },
  modalHandle: {
    width: 40, height: 4,
    backgroundColor: P.slate300,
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
    borderBottomColor: P.slate200,
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: P.slate900,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: P.slate100,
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
    fontSize: 12,
    fontWeight: '800',
  },
  onDutyBadge: {
    backgroundColor: P.blue50,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  onDutyText: {
    fontSize: 12,
    fontWeight: '700',
    color: P.blue700,
  },
  modalCard: {
    backgroundColor: P.slate50,
    borderRadius: 14,
    paddingHorizontal: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: P.slate200,
  },

  // ── GPS card ──────────────────────────────────────────
  gpsCard: {
    borderWidth: 1,
    borderColor: P.green200,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    gap: 6,
    backgroundColor: P.green50,
  },
  gpsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gpsLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: P.green700,
  },
  gpsDistanceText: {
    fontSize: 12,
    fontWeight: '800',
    color: P.green600,
  },
  gpsCoords: {
    fontSize: 12,
    fontWeight: '500',
    color: P.slate600,
    fontVariant: ['tabular-nums'],
  },
  zoomBtn: {
    marginTop: 8,
    marginBottom: 2,
    backgroundColor: P.green600,
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    elevation: 2,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  zoomBtnText: {
    color: P.white,
    fontSize: 14,
    fontWeight: '700',
  },
  reportPinWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 4,
  },
  voteCountBadge: {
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
  },
  voteCountBadgeText: {
    color: P.white,
    fontSize: 12,
    fontWeight: '800',
    includeFontPadding: false,
  },
  quickSheet: {
    backgroundColor: P.white,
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
  quickStatusText: { fontSize: 12, fontWeight: '800' },
  quickVotePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: P.blue50,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  quickVotePillText: { fontSize: 12, fontWeight: '700', color: P.blue700 },
  quickTitle: { fontSize: 16, fontWeight: '800', color: P.slate900 },
  quickAddr: { fontSize: 12, color: P.slate600, marginTop: 3 },
  quickThumb: { width: 68, height: 68, borderRadius: 10, backgroundColor: P.slate200 },
  quickMyVoteNote: { fontSize: 12, color: P.blue700, fontWeight: '600', marginBottom: 6 },
  quickFeedbackText: { fontSize: 12, color: P.slate900, fontWeight: '600', marginBottom: 8 },
  quickVoteRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  quickVoteBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: P.slate300,
    backgroundColor: P.slate50,
    alignItems: 'center',
  },
  quickVoteBtnActive: {
    borderColor: P.blue700,
    backgroundColor: P.blue50,
  },
  quickVoteBtnText: { fontSize: 12, fontWeight: '700', color: P.slate700, textAlign: 'center' },
  quickDetailBtn: {
    backgroundColor: P.blue700,
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  quickDetailBtnText: { color: P.white, fontSize: 13, fontWeight: '700' },
  quickMetaTime: { marginLeft: 'auto', fontSize: 12, color: P.slate500, fontWeight: '600' },
  quickPassText: { fontSize: 12, color: P.blue700, fontWeight: '600', marginTop: 4 },
  quickReporterText: { fontSize: 12, color: P.slate500, marginTop: 4, marginBottom: 8 },
  quickFullPhoto: { width: '100%', height: 170, borderRadius: 12, marginBottom: 10, backgroundColor: P.slate200 },
  quickDescBox: {
    backgroundColor: P.slate50,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: P.slate200,
    marginBottom: 10,
  },
  quickDescText: { fontSize: 13, color: P.slate700, lineHeight: 18 },
  quickSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    backgroundColor: P.slate100,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 10,
  },
  quickSumItem: { fontSize: 12, fontWeight: '700', color: P.slate700 },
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
  truthBtnReal: { backgroundColor: P.green600 },
  truthBtnFake: { backgroundColor: P.red600 },
  truthBtnText: { color: P.white, fontSize: 13, fontWeight: '800' },
  quickLogBox: {
    marginTop: 6,
    backgroundColor: P.slate50,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: P.slate200,
    gap: 4,
  },
  quickLogTitle: { fontSize: 12, fontWeight: '800', color: P.slate900, marginBottom: 2 },
  quickLogItem: { fontSize: 12, color: P.slate700, lineHeight: 17 },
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
    backgroundColor: P.slate100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTabs: {
    flexDirection: 'row',
    backgroundColor: P.slate100,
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
    backgroundColor: P.white,
    elevation: 1,
  },
  sheetTabText: { fontSize: 12, fontWeight: '700', color: P.slate500 },
  sheetTabTextActive: { color: P.slate900 },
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
    backgroundColor: P.slate50,
    borderWidth: 1,
    borderColor: P.slate200,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  metaChipText: { fontSize: 12, fontWeight: '600', color: P.slate700 },
  ratioWrap: { marginBottom: 10 },
  ratioBar: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: P.slate200,
    marginBottom: 6,
  },
  ratioLegend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  ratioLegendItem: { fontSize: 12, fontWeight: '600', color: P.slate600 },
  myVotePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: P.blue50,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  logTimeline: { gap: 8 },
  emptyLogText: { fontSize: 13, color: P.slate500, textAlign: 'center', paddingVertical: 16 },
  logRow: {
    backgroundColor: P.slate50,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  logRowHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  logRowName: { fontSize: 12, fontWeight: '700', color: P.slate900 },
  logRowVerdict: { fontSize: 12, fontWeight: '700', color: P.blue700 },
  logRowTime: { fontSize: 12, color: P.slate500, marginBottom: 4 },
  logRowNote: { fontSize: 12, color: P.slate700, lineHeight: 17 },
  logRowImg: { width: '100%', height: 120, borderRadius: 8, marginTop: 6 },
});

export default MapScreen;
