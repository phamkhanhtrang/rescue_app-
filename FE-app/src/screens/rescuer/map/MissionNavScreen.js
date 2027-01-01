/**
 * src/screens/rescuer/map/MissionNavScreen.js
 * Dẫn đường tới điểm cứu nạn: thẻ chỉ dẫn rẽ ở trên, bản đồ toàn màn hình, bảng thông số ở dưới.
 * Điểm ngập hoặc bị chặn chỉ vẽ một ghim nhỏ cho mỗi chỗ để không che bản đồ.
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  Linking, ActivityIndicator, Modal, ScrollView, StatusBar,
} from 'react-native';
import ScreenSafeArea, { useScreenTopInset } from '../../../components/common/ScreenSafeArea';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import * as Location from 'expo-location';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import CustomModal from '../../../components/common/CustomModal';
import { RCOLORS, RSHADOWS } from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import {
  formatZoneDisplayName,
  formatDistanceMeters,
} from '../../../utils/rescuerFormatters';
import { advanceStep, groupHazards, metersBetween } from '../../../utils/navHazards';
import { P } from '../../../constants/palette';

const NAV_PITCH = 45;
const NAV_ZOOM = 16.8;
const REROUTE_MS = 20000;

const getManeuverIcon = (maneuverType, modifier) => {
  if (maneuverType === 'arrive') return 'flag-checkered';
  if (maneuverType === 'depart') return 'navigation';
  if (maneuverType === 'roundabout' || maneuverType === 'rotary') return 'rotate-right';
  switch (modifier) {
    case 'left':
    case 'sharp left':
      return 'arrow-left-top';
    case 'slight left':
      return 'arrow-top-left';
    case 'right':
    case 'sharp right':
      return 'arrow-right-top';
    case 'slight right':
      return 'arrow-top-right';
    case 'uturn':
      return 'u-turn-left';
    default:
      return 'arrow-up';
  }
};

const formatArrivalClock = (etaSeconds) => {
  if (!Number.isFinite(etaSeconds) || etaSeconds <= 0) return '--:--';
  const arrival = new Date(Date.now() + etaSeconds * 1000);
  const hh = String(arrival.getHours()).padStart(2, '0');
  const mm = String(arrival.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
};

const MissionNavScreen = ({ navigation, route }) => {
  const { targetLat, targetLng, zoneName = 'Vùng cứu hộ khẩn cấp' } = route?.params ?? {};

  const [currentPos, setCurrentPos] = useState(null);
  const [speedKmh, setSpeedKmh] = useState(0);
  const [distance, setDistance] = useState(null);
  const [etaSeconds, setEtaSeconds] = useState(null);
  const [routeError, setRouteError] = useState('');
  const [routePath, setRoutePath] = useState([]);
  const [isStraight, setIsStraight] = useState(false);
  const [steps, setSteps] = useState([]);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [hazards, setHazards] = useState([]);
  const [googleMapsUrl, setGoogleMapsUrl] = useState(null);
  const [mapType, setMapType] = useState('standard');
  const [followMode, setFollowMode] = useState(true);
  const [showStepsModal, setShowStepsModal] = useState(false);
  const [hudHeight, setHudHeight] = useState(170);
  const [bannerHeight, setBannerHeight] = useState(110);
  const topInset = useScreenTopInset();
  const [isRouting, setIsRouting] = useState(false);
  const [modalState, setModalState] = useState({ visible: false, type: 'warning', title: '', message: '' });

  const mapRef = useRef(null);
  const lastRouteFetchRef = useRef(0);
  // Hàm nhận GPS sống suốt màn hình nên phải đọc giá trị mới nhất qua ref.
  const followRef = useRef(true);
  const headingRef = useRef(0);
  const posRef = useRef(null);
  const stepsRef = useRef([]);
  const stepIdxRef = useRef(0);
  const hasRouteRef = useRef(false);

  const targetCoords = useMemo(() => ({
    latitude: Number(targetLat),
    longitude: Number(targetLng),
  }), [targetLat, targetLng]);

  const validTarget =
    targetLat != null && targetLng != null &&
    Number.isFinite(targetCoords.latitude) && Math.abs(targetCoords.latitude) <= 90 &&
    Number.isFinite(targetCoords.longitude) && Math.abs(targetCoords.longitude) <= 180;

  const changeFollow = (value) => {
    followRef.current = value;
    setFollowMode(value);
  };

  const moveCamera = (center, duration) => mapRef.current?.animateCamera(
    { center, pitch: NAV_PITCH, heading: headingRef.current, zoom: NAV_ZOOM },
    { duration }
  );

  const syncStep = (index) => {
    stepIdxRef.current = index;
    setActiveStepIdx(index);
  };

  // Chưa có tuyến thật: chỉ kẻ hướng thẳng tới đích, vẽ nét đứt và nói rõ đó không phải đường đi.
  const showStraightLine = (startPos, message) => {
    const meters = Math.round(metersBetween(startPos, targetCoords));
    setDistance(meters);
    setEtaSeconds(null);
    setRoutePath([startPos, targetCoords]);
    setIsStraight(true);
    stepsRef.current = [];
    setSteps([]);
    syncStep(0);
    setRouteError(message);
  };

  const fetchRouteFromServer = async (startPos) => {
    lastRouteFetchRef.current = Date.now();
    setIsRouting(true);
    try {
      const response = await API.rescueOperations.getRoute(
        { lat: startPos.latitude, lng: startPos.longitude },
        { lat: targetCoords.latitude, lng: targetCoords.longitude }
      );
      if (response?.status !== 'success' || !(response.path?.length > 1)) throw new Error('no route');

      setHazards(Array.isArray(response.hazards) ? response.hazards : []);
      const nextSteps = Array.isArray(response.steps) ? response.steps : [];
      // Máy chủ mất kết nối dịch vụ bản đồ thì trả đường thẳng, không có bước rẽ nào.
      if (nextSteps.length === 0) {
        if (hasRouteRef.current) setRouteError('Chưa cập nhật được tuyến, đang dùng tuyến đã tải.');
        else showStraightLine(startPos, 'Chưa có tuyến đường. Nét đứt chỉ là hướng thẳng tới điểm đến.');
        return;
      }
      hasRouteRef.current = true;
      setRouteError('');
      setIsStraight(false);
      setRoutePath(response.path);
      stepsRef.current = nextSteps;
      setSteps(nextSteps);
      syncStep(advanceStep(nextSteps, 0, posRef.current || startPos));
      setGoogleMapsUrl(response.google_maps_url || null);
      setDistance(response.distance_meters || 0);
      setEtaSeconds(response.eta_seconds || 0);
    } catch (_) {
      if (hasRouteRef.current) setRouteError('Chưa cập nhật được tuyến, đang dùng tuyến đã tải.');
      else showStraightLine(startPos, 'Chưa tải được tuyến đường. Nét đứt chỉ là hướng thẳng tới điểm đến.');
    } finally {
      setIsRouting(false);
    }
  };

  useEffect(() => {
    if (!validTarget) return undefined;
    let subscription;
    let cancelled = false;
    hasRouteRef.current = false;

    const onPosition = ({ coords }) => {
      if (cancelled) return;
      const position = { latitude: coords.latitude, longitude: coords.longitude };
      posRef.current = position;
      setCurrentPos(position);
      setSpeedKmh(coords.speed > 0 ? Math.round(coords.speed * 3.6) : 0);
      if (Number.isFinite(coords.heading) && coords.heading >= 0) headingRef.current = coords.heading;

      const next = advanceStep(stepsRef.current, stepIdxRef.current, position);
      if (next !== stepIdxRef.current) syncStep(next);
      if (followRef.current) moveCamera(position, 650);
      if (Date.now() - lastRouteFetchRef.current > REROUTE_MS) fetchRouteFromServer(position);
    };

    const startNav = async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (status !== 'granted') {
        setRouteError('Cần bật quyền vị trí để dẫn đường.');
        return;
      }
      lastRouteFetchRef.current = 0;
      const last = await Location.getLastKnownPositionAsync();
      if (last) onPosition(last);
      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 8, timeInterval: 2000 },
        onPosition
      );
      if (cancelled) subscription.remove();
    };

    startNav().catch(() => { if (!cancelled) setRouteError('Chưa nhận được tín hiệu GPS.'); });
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [validTarget, targetLat, targetLng]);

  const hazardPoints = useMemo(
    () => (validTarget ? groupHazards(hazards, isStraight ? [] : routePath, targetCoords) : []),
    [hazards, routePath, isStraight, validTarget, targetCoords]
  );
  const hazardsOnRoute = hazardPoints.filter(h => h.onRoute).length;

  const cleanDisplayName = formatZoneDisplayName(zoneName);
  const currentStep = steps[activeStepIdx] || null;
  const nextStep = steps[activeStepIdx + 1] || null;

  const distToNextTurn = currentPos && currentStep?.location
    ? Math.round(metersBetween(currentPos, currentStep.location))
    : distance;

  const resumeFollowMode = () => {
    changeFollow(true);
    if (currentPos) moveCamera(currentPos, 500);
  };

  const fitOverview = () => {
    changeFollow(false);
    const points = routePath.length > 1 ? routePath : [currentPos, targetCoords].filter(Boolean);
    mapRef.current?.fitToCoordinates(points, {
      edgePadding: { top: 40, right: 60, bottom: 40, left: 40 },
      animated: true,
    });
  };

  const openGoogleMaps = () => {
    const url = googleMapsUrl
      || `https://www.google.com/maps/dir/?api=1&destination=${targetCoords.latitude},${targetCoords.longitude}&travelmode=driving`;
    Linking.openURL(url).catch(() => setModalState({
      visible: true,
      type: 'warning',
      title: 'Không thể mở Google Maps',
      message: 'Vui lòng kiểm tra ứng dụng Google Maps trên thiết bị.',
    }));
  };

  if (!validTarget) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <View style={styles.invalidHeader}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backCircleBtn}>
            <MaterialCommunityIcons name="arrow-left" size={22} color={P.slate900} />
          </TouchableOpacity>
          <Text style={styles.invalidTitle}>Dẫn đường nhiệm vụ</Text>
        </View>
        <View style={styles.errorBox}>
          <MaterialCommunityIcons name="map-marker-off" size={44} color={RCOLORS.primary} />
          <Text style={styles.errorBoxText}>Nhiệm vụ này chưa có tọa độ GPS hợp lệ để dẫn đường.</Text>
        </View>
      </ScreenSafeArea>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />

      {/* ── BẢN ĐỒ DẪN ĐƯỜNG 3D TOÀN MÀN HÌNH ──────────────────────────── */}
      <MapView
        ref={mapRef}
        provider={PROVIDER_GOOGLE}
        style={styles.map}
        mapType={mapType}
        initialCamera={{
          center: targetCoords,
          pitch: 45,
          heading: 0,
          zoom: 16,
        }}
        showsUserLocation
        showsMyLocationButton={false}
        showsCompass={false}
        mapPadding={{ top: topInset + bannerHeight + 6, right: 0, bottom: hudHeight + 12, left: 0 }}
        onPanDrag={() => { if (followRef.current) changeFollow(false); }}
      >
        {/* Điểm ngập / bị chặn: mỗi chỗ một ghim nhỏ, không vẽ vòng tròn vì chồng nhau che hết bản đồ */}
        {hazardPoints.map(h => (
          <Marker
            key={`${h.latitude},${h.longitude},${h.onRoute}`}
            coordinate={{ latitude: h.latitude, longitude: h.longitude }}
            anchor={{ x: 0.5, y: 0.5 }}
            title={h.severity >= 4 ? 'Đường bị chặn hoặc rất nguy hiểm' : 'Điểm ngập'}
            description={h.onRoute ? 'Tuyến đường đi qua chỗ này' : 'Tuyến đường không đi qua chỗ này'}
          >
            <View
              collapsable={false}
              style={[styles.hazardPin, { backgroundColor: h.severity >= 4 ? P.red700 : P.amber600 }]}
            >
              <MaterialCommunityIcons name="exclamation-thick" size={14} color={P.white} />
            </View>
          </Marker>
        ))}

        {/* Điểm đích cứu nạn */}
        <Marker coordinate={targetCoords} title={cleanDisplayName} anchor={{ x: 0.5, y: 0.5 }}>
          <View style={styles.targetMarkerOuter}>
            <View style={styles.targetMarkerInner}>
              <MaterialCommunityIcons name="flag-checkered" size={20} color={P.white} />
            </View>
          </View>
        </Marker>

        {/* Tuyến đường 2 lớp; nét đứt khi chỉ là hướng thẳng, chưa có đường đi */}
        {routePath.length > 1 && !isStraight && (
          <>
            <Polyline coordinates={routePath} strokeColor={P.blue800} strokeWidth={10} lineCap="round" lineJoin="round" />
            <Polyline coordinates={routePath} strokeColor={P.blue700} strokeWidth={6} lineCap="round" lineJoin="round" />
          </>
        )}
        {routePath.length > 1 && isStraight && (
          <Polyline coordinates={routePath} strokeColor={P.slate600} strokeWidth={3} lineDashPattern={[12, 10]} />
        )}
      </MapView>

      {/* ── TOP MANEUVER BANNER (CHỈ DẪN NGÃ RẼ THỰC THỤ) ───────────────── */}
      <View style={[styles.topOverlay, { top: topInset + 6 }]} pointerEvents="box-none">
        <View style={styles.maneuverCard} onLayout={event => setBannerHeight(event.nativeEvent.layout.height)}>
          <View style={styles.maneuverTopRow}>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.navBackBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Quay lại"
            >
              <MaterialCommunityIcons name="arrow-left" size={22} color={P.slate200} />
            </TouchableOpacity>

            <View style={styles.maneuverIconBox}>
              <MaterialCommunityIcons
                name={getManeuverIcon(currentStep?.maneuver_type, currentStep?.modifier)}
                size={34}
                color={P.white}
              />
            </View>

            <TouchableOpacity
              style={styles.maneuverTextCol}
              activeOpacity={0.8}
              onPress={() => setShowStepsModal(true)}
            >
              <Text style={styles.maneuverDistance}>
                {distToNextTurn != null ? formatDistanceMeters(distToNextTurn) : 'Đang định vị'}
              </Text>
              <Text style={styles.maneuverInstruction} numberOfLines={2}>
                {currentStep?.instruction || `Hướng về ${cleanDisplayName}`}
              </Text>
            </TouchableOpacity>

          </View>

          {nextStep ? (
            <View style={styles.nextStepBar}>
              <Text style={styles.nextStepLabel}>Tiếp theo:</Text>
              <MaterialCommunityIcons
                name={getManeuverIcon(nextStep.maneuver_type, nextStep.modifier)}
                size={15}
                color={P.blue200}
              />
              <Text style={styles.nextStepText} numberOfLines={1}>
                {nextStep.instruction}
              </Text>
            </View>
          ) : null}

          {routeError ? (
            <View style={styles.routeWarnBar}>
              <MaterialCommunityIcons name="alert-circle" size={16} color={P.amber200} />
              <Text style={styles.routeWarnText}>{routeError}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* ── CỤM ĐIỀU KHIỂN NỔI BÊN PHẢI ────────────────────────────────── */}
      <View style={[styles.fabContainer, { bottom: hudHeight + 24 }]}>
        <TouchableOpacity
          style={styles.fabBtn}
          accessibilityLabel="Đổi kiểu bản đồ"
          onPress={() => setMapType(prev => (prev === 'standard' ? 'hybrid' : 'standard'))}
          activeOpacity={0.85}
        >
          <MaterialCommunityIcons
            name={mapType === 'hybrid' ? 'map-outline' : 'satellite-variant'}
            size={21}
            color={P.slate900}
          />
        </TouchableOpacity>

        <TouchableOpacity style={styles.fabBtn} accessibilityLabel="Xem cả tuyến" onPress={fitOverview} activeOpacity={0.85}>
          <MaterialCommunityIcons name="routes" size={21} color={P.slate900} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.fabBtn}
          accessibilityLabel="Tải lại tuyến"
          disabled={!currentPos || isRouting}
          onPress={() => currentPos && fetchRouteFromServer(currentPos)}
          activeOpacity={0.85}
        >
          {isRouting ? (
            <ActivityIndicator size="small" color={P.blue700} />
          ) : (
            <MaterialCommunityIcons name="refresh" size={21} color={P.blue700} />
          )}
        </TouchableOpacity>
      </View>

      {/* Nút Về tâm 3D khi người dùng kéo bản đồ ra chỗ khác */}
      {!followMode && (
        <TouchableOpacity style={[styles.recenterPill, { bottom: hudHeight + 24 }]} onPress={resumeFollowMode} activeOpacity={0.9}>
          <MaterialCommunityIcons name="navigation-variant" size={18} color={P.white} />
          <Text style={styles.recenterPillText}>Tiếp tục dẫn đường</Text>
        </TouchableOpacity>
      )}

      {/* ── BOTTOM HUD LÁI XE CHUYÊN NGHIỆP ───────────────────────────────── */}
      <View style={styles.bottomHud} onLayout={event => setHudHeight(event.nativeEvent.layout.height)}>
        {/* Tốc độ + Thanh trạng thái né ngập */}
        <View style={styles.hudTopStrip}>
          <View style={styles.speedBadge}>
            <Text style={styles.speedNum}>{speedKmh}</Text>
            <Text style={styles.speedUnit}>km/h</Text>
          </View>

          <View style={styles.destinationPill}>
            <View style={styles.destDot} />
            <Text style={styles.destName} numberOfLines={1}>{cleanDisplayName}</Text>
          </View>

          {hazardsOnRoute > 0 ? (
            <View style={[styles.hazardAvoidBadge, styles.hazardOnRouteBadge]}>
              <MaterialCommunityIcons name="alert" size={14} color={P.amber700} />
              <Text style={[styles.hazardAvoidText, { color: P.amber700 }]}>Qua {hazardsOnRoute} điểm ngập</Text>
            </View>
          ) : hazardPoints.length > 0 && !isStraight && (
            <View style={styles.hazardAvoidBadge}>
              <MaterialCommunityIcons name="shield-check" size={14} color={P.green600} />
              <Text style={styles.hazardAvoidText}>Né {hazardPoints.length} điểm ngập</Text>
            </View>
          )}
        </View>

        {/* Hàng chỉ số ETA / Giờ đến / Quãng đường */}
        <View style={styles.metricsRow}>
          <View style={styles.metricItem}>
            <Text style={styles.metricPrimary}>{etaSeconds != null ? `${Math.max(1, Math.ceil(etaSeconds / 60))} phút` : '--'}</Text>
            <Text style={styles.metricLabel}>Thời gian</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricItem}>
            <Text style={styles.metricDark}>{formatArrivalClock(etaSeconds)}</Text>
            <Text style={styles.metricLabel}>Dự kiến đến</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricItem}>
            <Text style={styles.metricDark}>{formatDistanceMeters(distance)}</Text>
            <Text style={styles.metricLabel}>{isStraight ? 'Chim bay' : 'Còn lại'}</Text>
          </View>
        </View>

        {/* Hàng nút hoạt động cứu hộ */}
        <View style={styles.hudActionsRow}>
          <TouchableOpacity
            style={styles.stepsTriggerBtn}
            onPress={() => setShowStepsModal(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.stepsTriggerText}>Chặng ({steps.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.extMapsBtn}
            onPress={openGoogleMaps}
            activeOpacity={0.85}
          >
            <Text style={styles.extMapsText}>Google Maps</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.arriveBtn}
            onPress={() => navigation.navigate('MissionsTab', { screen: 'ActiveMissionScreen' })}
            activeOpacity={0.88}
          >
            <Text style={styles.arriveBtnText}>Vào nhiệm vụ</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ── MODAL DANH SÁCH TOÀN BỘ CÁC BƯỚC RẼ ───────────────────────────── */}
      <Modal
        visible={showStepsModal}
        animationType="slide"
        transparent
        onRequestClose={() => setShowStepsModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.stepsSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Chi tiết lộ trình ({steps.length} chặng)</Text>
              <TouchableOpacity onPress={() => setShowStepsModal(false)}>
                <MaterialCommunityIcons name="close" size={24} color={P.slate500} />
              </TouchableOpacity>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
              {steps.map((st, idx) => {
                const isActive = idx === activeStepIdx;
                return (
                  <View
                    key={`step-${idx}`}
                    style={[styles.stepRow, isActive && styles.stepRowActive]}
                  >
                    <View style={[styles.stepIconWrap, isActive && styles.stepIconWrapActive]}>
                      <MaterialCommunityIcons
                        name={getManeuverIcon(st.maneuver_type, st.modifier)}
                        size={20}
                        color={isActive ? P.white : P.slate800}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.stepInstruction, isActive && { color: P.blue700, fontWeight: '800' }]}>
                        {st.instruction}
                      </Text>
                      <Text style={styles.stepSub}>
                        {formatDistanceMeters(st.distance_meters)}
                        {st.road_name ? ` · ${st.road_name}` : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <CustomModal
        visible={modalState.visible}
        type={modalState.type}
        title={modalState.title}
        message={modalState.message}
        onConfirm={() => setModalState(prev => ({ ...prev, visible: false }))}
        onCancel={() => setModalState(prev => ({ ...prev, visible: false }))}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: P.slate900 },
  safe: { flex: 1, backgroundColor: P.slate50 },
  map: { ...StyleSheet.absoluteFillObject },

  invalidHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 12,
    backgroundColor: P.white,
    borderBottomWidth: 1,
    borderBottomColor: P.slate200,
  },
  backCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: P.slate100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  invalidTitle: { fontSize: 16, fontWeight: '700', color: P.slate900 },
  errorBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  errorBoxText: { fontSize: 15, color: RCOLORS.primary, textAlign: 'center', fontWeight: '600' },

  // Top Maneuver Banner
  topOverlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 20,
  },
  maneuverCard: {
    backgroundColor: P.slate900,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: P.slate800,
    ...RSHADOWS.elevated,
  },
  maneuverTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 10,
  },
  navBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverIconBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: P.blue700,
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverTextCol: {
    flex: 1,
    gap: 2,
  },
  maneuverDistance: {
    color: P.white,
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  maneuverInstruction: {
    color: P.slate200,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
  },
  nextStepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: P.slate800,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  nextStepLabel: {
    color: P.slate400,
    fontSize: 12,
    fontWeight: '700',
  },
  nextStepText: {
    flex: 1,
    color: P.slate200,
    fontSize: 13,
    fontWeight: '600',
  },
  routeWarnBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: P.slate800,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  routeWarnText: {
    color: P.amber200,
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },

  // Target Marker
  targetMarkerOuter: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(183, 19, 26, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetMarkerInner: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: RCOLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: P.white,
  },

  hazardPin: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // FABs
  fabContainer: {
    position: 'absolute',
    right: 12,
    gap: 10,
    zIndex: 15,
  },
  fabBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: P.slate200,
    ...RSHADOWS.card,
  },
  recenterPill: {
    position: 'absolute',
    left: 14,
    backgroundColor: P.blue700,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...RSHADOWS.elevated,
  },
  recenterPillText: {
    color: P.white,
    fontSize: 13,
    fontWeight: '700',
  },

  // Bottom HUD
  bottomHud: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    backgroundColor: P.white,
    borderRadius: 20,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: P.slate200,
    ...RSHADOWS.elevated,
  },
  hudTopStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  speedBadge: {
    backgroundColor: P.slate900,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
    minWidth: 52,
  },
  speedNum: { color: P.white, fontSize: 16, fontWeight: '900', lineHeight: 18 },
  speedUnit: { color: P.slate400, fontSize: 12, fontWeight: '700' },
  destinationPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: P.slate50,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  destDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: RCOLORS.primary },
  destName: { flex: 1, fontSize: 13, fontWeight: '700', color: P.slate900 },
  hazardAvoidBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: P.green50,
    borderWidth: 1,
    borderColor: P.green200,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
  },
  hazardOnRouteBadge: { backgroundColor: P.amber50, borderColor: P.amber200 },
  hazardAvoidText: { fontSize: 12, fontWeight: '800', color: P.green700 },

  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: P.slate50,
    borderRadius: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  metricItem: { flex: 1, alignItems: 'center', gap: 2 },
  metricPrimary: { fontSize: 20, fontWeight: '900', color: P.slate900 },
  metricDark: { fontSize: 20, fontWeight: '900', color: P.slate900 },
  metricLabel: { fontSize: 12, fontWeight: '700', color: P.slate500 },
  metricDivider: { width: 1, height: 28, backgroundColor: P.slate300 },

  hudActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  stepsTriggerBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: P.slate100,
    borderWidth: 1,
    borderColor: P.slate300,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  stepsTriggerText: { fontSize: 13, fontWeight: '700', color: P.slate900 },
  extMapsBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: P.blue50,
    borderWidth: 1,
    borderColor: P.blue200,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  extMapsText: { fontSize: 13, fontWeight: '700', color: P.blue700 },
  arriveBtn: {
    flex: 1.25,
    height: 48,
    borderRadius: 12,
    backgroundColor: RCOLORS.action,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  arriveBtnText: { fontSize: 13, fontWeight: '800', color: P.white },

  // Steps Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  stepsSheet: {
    backgroundColor: P.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '72%',
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: P.slate300,
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetTitle: { fontSize: 17, fontWeight: '800', color: P.slate900 },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: P.slate100,
  },
  stepRowActive: {
    backgroundColor: P.blue50,
    marginHorizontal: -10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderBottomWidth: 0,
  },
  stepIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: P.slate100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIconWrapActive: {
    backgroundColor: P.blue700,
  },
  stepInstruction: { fontSize: 14, fontWeight: '700', color: P.slate900 },
  stepSub: { fontSize: 12, color: P.slate500, marginTop: 2 },
});

export default MissionNavScreen;
