/**
 * src/screens/rescuer/map/MissionNavScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hệ thống Dẫn đường Tác chiến Thực thụ (Turn-by-Turn 3D Navigation):
 *  - Bảng chỉ dẫn ngã rẽ trên cùng (Top Maneuver Banner) + bước kế tiếp.
 *  - Camera 3D tự xoay theo hướng di chuyển (Heading-up, pitch 50°) & nút Về tâm.
 *  - Hiển thị tốc độ (km/h), giờ đến dự kiến (ETA clock), quãng đường còn lại.
 *  - Vẽ trực quan các điểm ngập/chướng ngại vật đang được tuyến đường né tránh.
 *  - Hỗ trợ đọc chỉ dẫn giọng nói tiếng Việt (tùy chọn bật/tắt).
 *  - Danh sách toàn bộ các bước rẽ (Step-by-step drawer) + dự phòng Google Maps.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  Linking, ActivityIndicator, Modal, ScrollView, StatusBar,
} from 'react-native';
import ScreenSafeArea, { useScreenTopInset } from '../../../components/common/ScreenSafeArea';
import MapView, { Marker, Polyline, Circle, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import * as Location from 'expo-location';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import CustomModal from '../../../components/common/CustomModal';
import { RCOLORS, RSHADOWS } from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import {
  formatZoneDisplayName,
  calculateDistanceKm,
  formatDistanceMeters,
} from '../../../utils/rescuerFormatters';

let Speech = null;
try {
  Speech = require('expo-speech');
} catch (_) {
  Speech = null;
}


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
  const [heading, setHeading] = useState(0);
  const [speedKmh, setSpeedKmh] = useState(0);
  const [distance, setDistance] = useState(null);
  const [etaSeconds, setEtaSeconds] = useState(null);
  const [etaText, setEtaText] = useState('Đang tính...');
  const [routeError, setRouteError] = useState('');
  const [routePath, setRoutePath] = useState([]);
  const [steps, setSteps] = useState([]);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [hazards, setHazards] = useState([]);
  const [hazardsDetected, setHazardsDetected] = useState(0);
  const [googleMapsUrl, setGoogleMapsUrl] = useState(null);
  const [mapType, setMapType] = useState('standard');
  const [followMode, setFollowMode] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [showStepsModal, setShowStepsModal] = useState(false);
  const [hudHeight, setHudHeight] = useState(201);
  const topInset = useScreenTopInset();
  const [isRouting, setIsRouting] = useState(false);
  const [modalState, setModalState] = useState({ visible: false, type: 'warning', title: '', message: '' });

  const mapRef = useRef(null);
  const lastRouteFetchRef = useRef(0);
  const lastSpokenStepRef = useRef(-1);

  const targetCoords = useMemo(() => ({
    latitude: Number(targetLat),
    longitude: Number(targetLng),
  }), [targetLat, targetLng]);

  const validTarget =
    targetLat != null && targetLng != null &&
    Number.isFinite(targetCoords.latitude) && Math.abs(targetCoords.latitude) <= 90 &&
    Number.isFinite(targetCoords.longitude) && Math.abs(targetCoords.longitude) <= 180;

  const speakInstruction = (text) => {
    if (!voiceEnabled || !Speech || !text) return;
    try {
      Speech.stop();
      Speech.speak(text, { language: 'vi-VN', rate: 1.0 });
    } catch (_) {}
  };

  const fetchRouteFromServer = async (startPos, fitOverview = false) => {
    try {
      setIsRouting(true);
      const response = await API.rescueOperations.getRoute(
        { lat: startPos.latitude, lng: startPos.longitude },
        { lat: targetCoords.latitude, lng: targetCoords.longitude }
      );

      if (response && response.status === 'success' && Array.isArray(response.path) && response.path.length > 1) {
        setRouteError('');
        setRoutePath(response.path);
        setSteps(Array.isArray(response.steps) ? response.steps : []);
        setActiveStepIdx(0);
        setHazards(Array.isArray(response.hazards) ? response.hazards : []);
        setHazardsDetected(response.hazards_detected || 0);
        setGoogleMapsUrl(response.google_maps_url || null);

        const distM = response.distance_meters || 0;
        const sec = response.eta_seconds || 0;
        setDistance(distM);
        setEtaSeconds(sec);

        const mins = Math.max(1, Math.ceil(sec / 60));
        setEtaText(`${mins} phút`);

        if (fitOverview && mapRef.current && response.path.length > 0) {
          mapRef.current.fitToCoordinates(response.path, {
            edgePadding: { top: 150, right: 40, bottom: 260, left: 40 },
            animated: true,
          });
        }
      } else {
        fallbackDistanceAndEta(startPos);
      }
    } catch (_) {
      fallbackDistanceAndEta(startPos);
    } finally {
      setIsRouting(false);
    }
  };

  const fallbackDistanceAndEta = (startPos) => {
    const km = calculateDistanceKm(
      startPos.latitude,
      startPos.longitude,
      targetCoords.latitude,
      targetCoords.longitude
    ) || 0;
    const distM = Math.round(km * 1000);
    setDistance(distM);
    const approxSecs = Math.max(120, Math.ceil((km / 25) * 3600));
    setEtaSeconds(approxSecs);
    setEtaText(`~${Math.ceil(approxSecs / 60)} phút`);
    setRoutePath([
      { latitude: startPos.latitude, longitude: startPos.longitude },
      { latitude: targetCoords.latitude, longitude: targetCoords.longitude },
    ]);
    setSteps([
      {
        instruction: 'Di chuyển thẳng về hướng điểm cứu nạn',
        road_name: cleanDisplayName,
        distance_meters: distM,
        duration_seconds: approxSecs,
        maneuver_type: 'depart',
        modifier: 'straight',
        location: targetCoords,
      },
    ]);
  };

  // Cập nhật bước rẽ hiện tại dựa trên vị trí GPS
  const updateActiveStepByLocation = (pos) => {
    if (!steps || steps.length === 0) return;
    let bestIdx = activeStepIdx;
    for (let i = activeStepIdx; i < steps.length; i++) {
      const st = steps[i];
      if (!st?.location) continue;
      const dKm = calculateDistanceKm(
        pos.latitude,
        pos.longitude,
        st.location.latitude,
        st.location.longitude
      );
      if (dKm != null && dKm * 1000 <= 35 && i + 1 < steps.length) {
        bestIdx = i + 1;
      } else {
        break;
      }
    }
    if (bestIdx !== activeStepIdx) {
      setActiveStepIdx(bestIdx);
      if (lastSpokenStepRef.current !== bestIdx) {
        lastSpokenStepRef.current = bestIdx;
        speakInstruction(steps[bestIdx]?.instruction);
      }
    }
  };

  useEffect(() => {
    let subscription;
    let cancelled = false;
    if (!validTarget) return;

    const startNav = async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (status !== 'granted') {
        setRouteError('Cần cấp quyền vị trí GPS để định vị và dẫn đường.');
        return;
      }

      const last = await Location.getLastKnownPositionAsync();
      if (last && !cancelled) {
        setCurrentPos(last.coords);
        lastRouteFetchRef.current = Date.now();
        fetchRouteFromServer(last.coords, false);
      }

      subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          distanceInterval: 8,
          timeInterval: 2000,
        },
        (loc) => {
          if (cancelled) return;
          const { latitude, longitude, heading: gpsHeading, speed } = loc.coords;
          const nextPos = { latitude, longitude };
          setCurrentPos(nextPos);

          if (Number.isFinite(gpsHeading) && gpsHeading >= 0) {
            setHeading(gpsHeading);
          }
          if (Number.isFinite(speed) && speed >= 0) {
            setSpeedKmh(Math.round(speed * 3.6));
          }

          updateActiveStepByLocation(nextPos);

          // Tự động giữ camera 3D theo hướng di chuyển khi đang bật followMode
          if (followMode && mapRef.current) {
            mapRef.current.animateCamera(
              {
                center: nextPos,
                pitch: 50,
                heading: Number.isFinite(gpsHeading) && gpsHeading >= 0 ? gpsHeading : heading,
                zoom: 17.2,
              },
              { duration: 650 }
            );
          }

          const now = Date.now();
          if (now - lastRouteFetchRef.current > 20000) {
            lastRouteFetchRef.current = now;
            fetchRouteFromServer(nextPos, false);
          }
        }
      );
      if (cancelled) subscription.remove();
    };

    startNav().catch(() => setRouteError('Chưa nhận được tín hiệu GPS hiện tại.'));
    return () => {
      cancelled = true;
      subscription?.remove();
      if (Speech) {
        try { Speech.stop(); } catch (_) {}
      }
    };
  }, [validTarget, followMode]);

  const cleanDisplayName = formatZoneDisplayName(zoneName);
  const currentStep = steps[activeStepIdx] || null;
  const nextStep = steps[activeStepIdx + 1] || null;

  const distToNextTurn = useMemo(() => {
    if (!currentPos || !currentStep?.location) {
      return currentStep?.distance_meters ?? distance;
    }
    const km = calculateDistanceKm(
      currentPos.latitude,
      currentPos.longitude,
      currentStep.location.latitude,
      currentStep.location.longitude
    );
    return km != null ? Math.round(km * 1000) : currentStep?.distance_meters;
  }, [currentPos, currentStep, distance]);

  const resumeFollowMode = () => {
    setFollowMode(true);
    if (mapRef.current && currentPos) {
      mapRef.current.animateCamera(
        {
          center: currentPos,
          pitch: 50,
          heading,
          zoom: 17.2,
        },
        { duration: 500 }
      );
    }
  };

  const fitOverview = () => {
    setFollowMode(false);
    if (mapRef.current && currentPos) {
      const pts = routePath.length > 1 ? routePath : [currentPos, targetCoords];
      mapRef.current.fitToCoordinates(pts, {
        edgePadding: { top: 150, right: 45, bottom: 260, left: 45 },
        animated: true,
      });
    }
  };

  const toggleVoice = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    if (next && currentStep?.instruction) {
      speakInstruction(currentStep.instruction);
    } else if (!next && Speech) {
      try { Speech.stop(); } catch (_) {}
    }
  };

  if (!validTarget) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <View style={styles.invalidHeader}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backCircleBtn}>
            <MaterialCommunityIcons name="arrow-left" size={22} color="#0F172A" />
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
          center: currentPos || targetCoords,
          pitch: 45,
          heading: 0,
          zoom: 16,
        }}
        showsUserLocation
        showsMyLocationButton={false}
        showsCompass={false}
        showsTraffic
        onPanDrag={() => {
          if (followMode) setFollowMode(false);
        }}
      >
        {/* Vẽ vùng ngập / chướng ngại vật dọc tuyến */}
        {hazards.map((h, idx) => (
          <React.Fragment key={`hz-${idx}`}>
            <Circle
              center={{ latitude: Number(h.lat), longitude: Number(h.lng) }}
              radius={Number(h.radius || 120)}
              fillColor={h.severity >= 4 ? 'rgba(183, 19, 26, 0.22)' : 'rgba(234, 88, 12, 0.18)'}
              strokeColor={h.severity >= 4 ? '#B7131A' : '#EA580C'}
              strokeWidth={1.5}
            />
          </React.Fragment>
        ))}

        {/* Điểm đích cứu nạn */}
        <Marker coordinate={targetCoords} title={cleanDisplayName} anchor={{ x: 0.5, y: 0.5 }}>
          <View style={styles.targetMarkerOuter}>
            <View style={styles.targetMarkerInner}>
              <MaterialCommunityIcons name="flag-checkered" size={20} color="#FFF" />
            </View>
          </View>
        </Marker>

        {/* Tuyến đường 2 lớp (viền đậm + lõi xanh sáng chuẩn Navigation) */}
        {routePath.length > 1 && (
          <>
            <Polyline
              coordinates={routePath}
              strokeColor="#1E3A8A"
              strokeWidth={9}
              lineCap="round"
              lineJoin="round"
            />
            <Polyline
              coordinates={routePath}
              strokeColor="#3B82F6"
              strokeWidth={5}
              lineCap="round"
              lineJoin="round"
            />
          </>
        )}
      </MapView>

      {/* ── TOP MANEUVER BANNER (CHỈ DẪN NGÃ RẼ THỰC THỤ) ───────────────── */}
      <View style={[styles.topOverlay, { top: topInset + 6 }]} pointerEvents="box-none">
        <View style={styles.maneuverCard}>
          <View style={styles.maneuverTopRow}>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.navBackBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <MaterialCommunityIcons name="arrow-left" size={22} color="#E2E8F0" />
            </TouchableOpacity>

            <View style={styles.maneuverIconBox}>
              <MaterialCommunityIcons
                name={getManeuverIcon(currentStep?.maneuver_type, currentStep?.modifier)}
                size={34}
                color="#FFFFFF"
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

            <TouchableOpacity
              style={[styles.voiceBtn, voiceEnabled && styles.voiceBtnActive]}
              onPress={toggleVoice}
            >
              <MaterialCommunityIcons
                name={voiceEnabled ? 'volume-high' : 'volume-off'}
                size={20}
                color="#FFF"
              />
            </TouchableOpacity>
          </View>

          {nextStep ? (
            <View style={styles.nextStepBar}>
              <Text style={styles.nextStepLabel}>Tiếp theo:</Text>
              <MaterialCommunityIcons
                name={getManeuverIcon(nextStep.maneuver_type, nextStep.modifier)}
                size={15}
                color="#93C5FD"
              />
              <Text style={styles.nextStepText} numberOfLines={1}>
                {nextStep.instruction}
              </Text>
            </View>
          ) : null}

          {routeError ? (
            <View style={styles.routeWarnBar}>
              <MaterialCommunityIcons name="alert-circle" size={14} color="#FDE047" />
              <Text style={styles.routeWarnText}>{routeError}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* ── CỤM ĐIỀU KHIỂN NỔI BÊN PHẢI ────────────────────────────────── */}
      <View style={[styles.fabContainer, { bottom: hudHeight + 24 }]}>
        <TouchableOpacity
          style={styles.fabBtn}
          onPress={() => setMapType(prev => (prev === 'standard' ? 'satellite' : 'standard'))}
          activeOpacity={0.85}
        >
          <MaterialCommunityIcons
            name={mapType === 'satellite' ? 'map-outline' : 'satellite-variant'}
            size={21}
            color="#0F172A"
          />
        </TouchableOpacity>

        <TouchableOpacity style={styles.fabBtn} onPress={fitOverview} activeOpacity={0.85}>
          <MaterialCommunityIcons name="routes" size={21} color="#0F172A" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.fabBtn}
          disabled={!currentPos || isRouting}
          onPress={() => currentPos && fetchRouteFromServer(currentPos, false)}
          activeOpacity={0.85}
        >
          {isRouting ? (
            <ActivityIndicator size="small" color="#1D4ED8" />
          ) : (
            <MaterialCommunityIcons name="refresh" size={21} color="#1D4ED8" />
          )}
        </TouchableOpacity>
      </View>

      {/* Nút Về tâm 3D khi người dùng kéo bản đồ ra chỗ khác */}
      {!followMode && (
        <TouchableOpacity style={[styles.recenterPill, { bottom: hudHeight + 24 }]} onPress={resumeFollowMode} activeOpacity={0.9}>
          <MaterialCommunityIcons name="navigation-variant" size={18} color="#FFF" />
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

          {hazardsDetected > 0 && (
            <View style={styles.hazardAvoidBadge}>
              <MaterialCommunityIcons name="shield-check" size={14} color="#16A34A" />
              <Text style={styles.hazardAvoidText}>Né {hazardsDetected} ngập</Text>
            </View>
          )}
        </View>

        {/* Hàng chỉ số ETA / Giờ đến / Quãng đường */}
        <View style={styles.metricsRow}>
          <View style={styles.metricItem}>
            <Text style={styles.metricPrimary}>{etaText}</Text>
            <Text style={styles.metricLabel}>THỜI GIAN</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricItem}>
            <Text style={styles.metricDark}>{formatArrivalClock(etaSeconds)}</Text>
            <Text style={styles.metricLabel}>DỰ KIẾN ĐẾN</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricItem}>
            <Text style={styles.metricDark}>{formatDistanceMeters(distance)}</Text>
            <Text style={styles.metricLabel}>CÒN LẠI</Text>
          </View>
        </View>

        {/* Hàng nút tác chiến */}
        <View style={styles.hudActionsRow}>
          <TouchableOpacity
            style={styles.stepsTriggerBtn}
            onPress={() => setShowStepsModal(true)}
            activeOpacity={0.85}
          >
            <MaterialCommunityIcons name="format-list-numbered" size={19} color="#0F172A" />
            <Text style={styles.stepsTriggerText}>Chặng ({steps.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.extMapsBtn}
            onPress={() => {
              let url = googleMapsUrl;
              if (!url && currentPos && validTarget) {
                url = `https://www.google.com/maps/dir/?api=1&origin=${currentPos.latitude},${currentPos.longitude}&destination=${targetCoords.latitude},${targetCoords.longitude}&travelmode=driving`;
              }
              if (url) {
                Linking.openURL(url).catch(() => {
                  setModalState({
                    visible: true,
                    type: 'warning',
                    title: 'Không thể mở Google Maps',
                    message: 'Vui lòng kiểm tra ứng dụng Google Maps trên thiết bị.',
                  });
                });
              }
            }}
            activeOpacity={0.85}
          >
            <MaterialCommunityIcons name="google-maps" size={19} color="#1D4ED8" />
            <Text style={styles.extMapsText}>G-Maps</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.arriveBtn}
            onPress={() => navigation.navigate('MissionsTab', { screen: 'ActiveMissionScreen' })}
            activeOpacity={0.88}
          >
            <MaterialCommunityIcons name="check-circle" size={19} color="#FFF" />
            <Text style={styles.arriveBtnText}>TÁC CHIẾN</Text>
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
                <MaterialCommunityIcons name="close" size={24} color="#64748B" />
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
                        color={isActive ? '#FFF' : '#1E293B'}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.stepInstruction, isActive && { color: '#1D4ED8', fontWeight: '800' }]}>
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
  root: { flex: 1, backgroundColor: '#0F172A' },
  safe: { flex: 1, backgroundColor: '#F8FAFC' },
  map: { ...StyleSheet.absoluteFillObject },

  invalidHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  invalidTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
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
    backgroundColor: '#0F172A',
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1E293B',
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
    backgroundColor: '#1D4ED8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverTextCol: {
    flex: 1,
    gap: 2,
  },
  maneuverDistance: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  maneuverInstruction: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  voiceBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceBtnActive: {
    backgroundColor: '#16A34A',
  },
  nextStepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1E293B',
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  nextStepLabel: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
  },
  nextStepText: {
    flex: 1,
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  routeWarnBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#7F1D1D',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  routeWarnText: {
    color: '#FEF08A',
    fontSize: 11,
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
    borderColor: '#FFF',
  },

  // FABs
  fabContainer: {
    position: 'absolute',
    right: 12,
    gap: 10,
    zIndex: 15,
  },
  fabBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...RSHADOWS.card,
  },
  recenterPill: {
    position: 'absolute',
    left: 14,
    backgroundColor: '#1D4ED8',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...RSHADOWS.elevated,
  },
  recenterPillText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Bottom HUD
  bottomHud: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...RSHADOWS.elevated,
  },
  hudTopStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  speedBadge: {
    backgroundColor: '#0F172A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
    minWidth: 52,
  },
  speedNum: { color: '#FFF', fontSize: 16, fontWeight: '900', lineHeight: 18 },
  speedUnit: { color: '#94A3B8', fontSize: 9, fontWeight: '700' },
  destinationPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  destDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: RCOLORS.primary },
  destName: { flex: 1, fontSize: 13, fontWeight: '700', color: '#0F172A' },
  hazardAvoidBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
  },
  hazardAvoidText: { fontSize: 11, fontWeight: '800', color: '#15803D' },

  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  metricItem: { flex: 1, alignItems: 'center', gap: 2 },
  metricPrimary: { fontSize: 18, fontWeight: '900', color: '#16A34A' },
  metricDark: { fontSize: 18, fontWeight: '900', color: '#0F172A' },
  metricLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', letterSpacing: 0.4 },
  metricDivider: { width: 1, height: 28, backgroundColor: '#CBD5E1' },

  hudActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  stepsTriggerBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  stepsTriggerText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  extMapsBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  extMapsText: { fontSize: 13, fontWeight: '700', color: '#1D4ED8' },
  arriveBtn: {
    flex: 1.25,
    height: 44,
    borderRadius: 12,
    backgroundColor: RCOLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  arriveBtnText: { fontSize: 13, fontWeight: '800', color: '#FFF', letterSpacing: 0.3 },

  // Steps Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  stepsSheet: {
    backgroundColor: '#FFFFFF',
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
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  stepRowActive: {
    backgroundColor: '#EFF6FF',
    marginHorizontal: -10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderBottomWidth: 0,
  },
  stepIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIconWrapActive: {
    backgroundColor: '#1D4ED8',
  },
  stepInstruction: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  stepSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
});

export default MissionNavScreen;
