import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, ActivityIndicator, KeyboardAvoidingView, Platform, Image,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import MapView, { Marker, Polyline } from '../../../components/common/AppMap';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import CustomModal from '../../../components/common/CustomModal';
import { COLORS, SPACING, RADIUS, SHADOWS } from '../../../constants/citizen/theme';
import API from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';

const HAZARD_TYPES = [
  { id: 'FLOOD', label: 'Ngập lụt', icon: '🌊', color: '#0284C7', bg: '#EFF6FF' },
  { id: 'FALLEN_TREE', label: 'Cây đổ', icon: '🌲', color: '#15803D', bg: '#F0FDF4' },
  { id: 'LANDSLIDE', label: 'Sạt lở', icon: '⛰️', color: '#B45309', bg: '#FFFBEB' },
  { id: 'POWER_LINE', label: 'Dây điện đứt', icon: '⚡', color: '#DC2626', bg: '#FEF2F2' },
  { id: 'ROAD_BLOCKED', label: 'Đường bị chặn', icon: '🚧', color: '#7C3AED', bg: '#F5F3FF' },
];

const WATER_LEVELS = [
  { cm: 15, label: 'Mắt cá (~15cm)', desc: 'Xe máy đi chậm được', color: '#16A34A' },
  { cm: 45, label: 'Ngang gối (~45cm)', desc: 'Xe máy dễ chết máy', color: '#D97706' },
  { cm: 80, label: 'Ngang yên (~80cm)', desc: 'Chỉ xe gầm cao / xuồng', color: '#DC2626' },
  { cm: 120, label: 'Ngập sâu (>120cm)', desc: 'Nguy hiểm, cấm qua', color: '#7F1D1D' },
];

const PASSABILITY_OPTIONS = [
  { id: 'MOTORBIKE_OK', label: 'Xe máy qua được', icon: 'bicycle-outline', color: '#16A34A' },
  { id: 'HIGH_CLEARANCE_ONLY', label: 'Chỉ ô tô gầm cao', icon: 'car-outline', color: '#D97706' },
  { id: 'IMPASSABLE', label: 'Không thể đi qua', icon: 'ban-outline', color: '#DC2626' },
];

const haversineMeters = (lat1, lng1, lat2, lng2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export default function FieldReportScreen({ navigation, route }) {
  const { userInfo, userToken } = useAuth();
  const mapRef = useRef(null);
  const initialCoordsParam = route?.params?.initialCoords || null;
  const initialAddressParam = route?.params?.initialAddress || '';

  const [reportScope, setReportScope] = useState('POINT'); // 'POINT' | 'SEGMENT'
  const [hazardType, setHazardType] = useState('FLOOD');
  const [waterLevelCm, setWaterLevelCm] = useState(45);
  const [passability, setPassability] = useState('HIGH_CLEARANCE_ONLY');

  const [userGps, setUserGps] = useState(null);
  const [pointCoord, setPointCoord] = useState(initialCoordsParam);
  const [startCoord, setStartCoord] = useState(null);
  const [endCoord, setEndCoord] = useState(null);
  const [roadGeometry, setRoadGeometry] = useState([]);
  const [segmentLengthM, setSegmentLengthM] = useState(0);

  const [locLoading, setLocLoading] = useState(true);
  const [roadPreviewLoading, setRoadPreviewLoading] = useState(false);
  const [address, setAddress] = useState(initialAddressParam);
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [recentReports, setRecentReports] = useState([]);

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
    onConfirm: null,
  });

  useEffect(() => {
    fetchLocation(false);
    loadRecentReports();
  }, []);

  const loadRecentReports = async () => {
    try {
      const res = await API.fieldReports.getAll({ active_only: 'true', limit: 30 });
      if (res?.results) setRecentReports(res.results);
    } catch {}
  };

  const reverseGeocodeLabel = async (coord) => {
    try {
      const geo = await Location.reverseGeocodeAsync(coord);
      if (geo && geo.length > 0) {
        const g = geo[0];
        const parts = [g.name || g.street, g.subregion || g.district, g.region || g.city].filter(Boolean);
        if (parts.length > 0) return parts.join(', ');
      }
    } catch {}
    return '';
  };

  const snapPointToRoad = async (coord) => {
    try {
      const info = await API.fieldReports.previewRoad({
        lat: coord.latitude,
        lng: coord.longitude,
        scope: 'POINT',
      });
      if (info && Number.isFinite(Number(info.center_lat)) && Number.isFinite(Number(info.center_lng))) {
        return {
          coord: { latitude: Number(info.center_lat), longitude: Number(info.center_lng) },
          roadName: info.road_name || '',
        };
      }
    } catch {}
    return { coord, roadName: '' };
  };

  const fetchLocation = async (forceUpdatePoint = true) => {
    try {
      setLocLoading(true);
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocLoading(false);
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const current = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      };
      setUserGps(current);
      if (forceUpdatePoint || !initialCoordsParam) {
        const snapped = await snapPointToRoad(current);
        setPointCoord(snapped.coord);
        mapRef.current?.animateToRegion(
          { ...snapped.coord, latitudeDelta: 0.004, longitudeDelta: 0.004 },
          300
        );
        const label = snapped.roadName || (await reverseGeocodeLabel(snapped.coord));
        if (label) setAddress((prev) => prev || label);
      }
    } catch (e) {
      console.log('FieldReport GPS error:', e);
    } finally {
      setLocLoading(false);
    }
  };

  const previewSegment = async ({ start, end, query }) => {
    try {
      setRoadPreviewLoading(true);
      const params = {};
      if (start) {
        params.lat = start.latitude;
        params.lng = start.longitude;
      }
      if (end) {
        params.end_lat = end.latitude;
        params.end_lng = end.longitude;
      }
      if (query) {
        params.road_query = query;
      }

      const info = await API.fieldReports.previewRoad(params);
      if (info && Array.isArray(info.road_geometry) && info.road_geometry.length >= 2) {
        const poly = info.road_geometry
          .map((pt) => ({
            latitude: Number(Array.isArray(pt) ? pt[0] : pt.lat),
            longitude: Number(Array.isArray(pt) ? pt[1] : pt.lng),
          }))
          .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));

        setRoadGeometry(poly);
        setSegmentLengthM(info.segment_length_m || 150);
        if (!start && poly.length >= 2) {
          setStartCoord(poly[0]);
          setEndCoord(poly[poly.length - 1]);
        }

        const cLat = Number(info.center_lat || poly[Math.floor(poly.length / 2)]?.latitude);
        const cLng = Number(info.center_lng || poly[Math.floor(poly.length / 2)]?.longitude);
        if (Number.isFinite(cLat) && Number.isFinite(cLng)) {
          mapRef.current?.animateToRegion(
            { latitude: cLat, longitude: cLng, latitudeDelta: 0.005, longitudeDelta: 0.005 },
            350
          );
        }
        if (info.road_name && !query) {
          setAddress(info.road_name);
        }
      }
    } catch {
      if (query) {
        setModalConfig({
          visible: true,
          type: 'warning',
          title: 'Chưa tìm thấy đoạn đường',
          message: 'Hãy nhập rõ tên đường kèm quận/thành phố hoặc chạm trực tiếp 2 điểm Đầu – Cuối trên bản đồ.',
        });
      }
    } finally {
      setRoadPreviewLoading(false);
    }
  };

  const handleSwitchScope = (nextScope) => {
    setReportScope(nextScope);
    if (nextScope === 'POINT') {
      setRoadGeometry([]);
      setSegmentLengthM(0);
      setStartCoord(null);
      setEndCoord(null);
      if (!pointCoord && userGps) setPointCoord(userGps);
    } else {
      // SEGMENT mode
      setStartCoord(null);
      setEndCoord(null);
      setRoadGeometry([]);
      setSegmentLengthM(0);
    }
  };

  const handleMapTap = async (e) => {
    const tapped = e?.nativeEvent?.coordinate;
    if (!tapped) return;

    if (reportScope === 'POINT') {
      setPointCoord(tapped);
      const snapped = await snapPointToRoad(tapped);
      setPointCoord(snapped.coord);
      const label = snapped.roadName || (await reverseGeocodeLabel(snapped.coord));
      if (label) setAddress(label);
      return;
    }

    // SEGMENT mode: tap A, then tap B, or reset if both were set
    if (!startCoord || (startCoord && endCoord)) {
      setStartCoord(tapped);
      setEndCoord(null);
      setRoadGeometry([]);
      setSegmentLengthM(0);
    } else {
      setEndCoord(tapped);
      await previewSegment({ start: startCoord, end: tapped });
    }
  };

  const handleUseGpsAsStart = async () => {
    const gps = userGps || pointCoord;
    if (!gps) {
      await fetchLocation();
      return;
    }
    setStartCoord(gps);
    setEndCoord(null);
    setRoadGeometry([]);
    setSegmentLengthM(0);
    mapRef.current?.animateToRegion(
      { ...gps, latitudeDelta: 0.0045, longitudeDelta: 0.0045 },
      300
    );
  };

  const handleSearchRoadByName = async () => {
    const q = address.trim();
    if (!q) {
      setModalConfig({
        visible: true,
        type: 'info',
        title: 'Nhập tên đường',
        message: 'Nhập tên đường (VD: "Đường Hàm Nghi, Đà Nẵng") hoặc chạm 2 điểm Đầu – Cuối trên bản đồ.',
      });
      return;
    }
    setReportScope('SEGMENT');
    await previewSegment({
      query: q,
      start: userGps || pointCoord,
    });
  };

  const compressImage = async (asset) => {
    try {
      const actions = [];
      if (asset.width && asset.width > 1280) {
        actions.push({ resize: { width: 1280 } });
      }
      const manip = await ImageManipulator.manipulateAsync(
        asset.uri,
        actions,
        { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG }
      );
      return {
        uri: manip.uri,
        name: `road_report_${Date.now()}.jpg`,
        type: 'image/jpeg',
      };
    } catch {
      return {
        uri: asset.uri,
        name: asset.fileName || `road_report_${Date.now()}.jpg`,
        type: asset.mimeType || 'image/jpeg',
      };
    }
  };

  const handlePickFromGallery = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setModalConfig({
          visible: true,
          type: 'warning',
          title: 'Cần quyền truy cập ảnh',
          message: 'Vui lòng cấp quyền thư viện ảnh để đính kèm hình ảnh hiện trường.',
        });
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
      });
      if (!res.canceled && res.assets?.[0]) {
        setPhoto(await compressImage(res.assets[0]));
      }
    } catch {}
  };

  const handleTakePhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setModalConfig({
          visible: true,
          type: 'warning',
          title: 'Cần quyền máy ảnh',
          message: 'Vui lòng cấp quyền máy ảnh để chụp trực tiếp hiện trường.',
        });
        return;
      }
      const res = await ImagePicker.launchCameraAsync({ quality: 0.8 });
      if (!res.canceled && res.assets?.[0]) {
        setPhoto(await compressImage(res.assets[0]));
      }
    } catch {}
  };

  // Gợi ý báo cáo trùng gần đó (< 120m)
  const nearbyDuplicate = useMemo(() => {
    const ref = reportScope === 'POINT'
      ? pointCoord
      : (roadGeometry.length >= 2 ? roadGeometry[Math.floor(roadGeometry.length / 2)] : startCoord);
    if (!ref || recentReports.length === 0) return null;

    let closest = null;
    let minD = 120;
    for (const rep of recentReports) {
      if (rep.hazard_type !== hazardType) continue;
      const rLat = Number(rep.location_lat);
      const rLng = Number(rep.location_lng);
      if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
      const d = haversineMeters(ref.latitude, ref.longitude, rLat, rLng);
      if (d <= minD) {
        minD = d;
        closest = { ...rep, _distM: Math.round(d) };
      }
    }
    return closest;
  }, [reportScope, pointCoord, startCoord, roadGeometry, recentReports, hazardType]);

  const handleSubmit = async () => {
    if (!userToken && !userInfo) {
      setModalConfig({
        visible: true,
        type: 'warning',
        title: 'Yêu cầu đăng nhập',
        message: 'Vui lòng đăng nhập tài khoản để gửi báo cáo tình hình thực tế.',
      });
      return;
    }

    if (reportScope === 'POINT' && !pointCoord && !address.trim()) {
      setModalConfig({
        visible: true,
        type: 'warning',
        title: 'Chưa chọn vị trí',
        message: 'Vui lòng bật GPS hoặc chạm 1 điểm trên bản đồ.',
      });
      return;
    }

    if (reportScope === 'SEGMENT' && (!startCoord || !endCoord) && roadGeometry.length < 2) {
      setModalConfig({
        visible: true,
        type: 'warning',
        title: 'Chưa chọn đủ đoạn đường',
        message: 'Vui lòng chạm Điểm đầu (A) và Điểm cuối (B) trên bản đồ, hoặc tìm theo tên đường.',
      });
      return;
    }

    try {
      setSubmitting(true);
      const reporterName = userInfo?.full_name || userInfo?.username || 'Người dân';

      const formData = new FormData();
      formData.append('reporter_name', reporterName);
      formData.append('report_scope', reportScope);
      formData.append('hazard_type', hazardType);
      formData.append('water_level_cm', String(hazardType === 'FLOOD' ? waterLevelCm : 0));
      formData.append('passability', passability);
      formData.append('address', address.trim());
      formData.append('description', description.trim());

      if (reportScope === 'POINT' && pointCoord) {
        formData.append('location_lat', String(pointCoord.latitude));
        formData.append('location_lng', String(pointCoord.longitude));
      } else if (reportScope === 'SEGMENT') {
        const s = startCoord || roadGeometry[0];
        const e = endCoord || roadGeometry[roadGeometry.length - 1];
        if (s) {
          formData.append('location_lat', String(s.latitude));
          formData.append('location_lng', String(s.longitude));
        }
        if (e) {
          formData.append('end_lat', String(e.latitude));
          formData.append('end_lng', String(e.longitude));
        }
      }

      if (photo && photo.uri) {
        if (Platform.OS === 'web') {
          try {
            const resp = await fetch(photo.uri);
            const blob = await resp.blob();
            formData.append('image', blob, photo.name || 'road_report.jpg');
          } catch {}
        } else {
          formData.append('image', {
            uri: photo.uri,
            name: photo.name || 'road_report.jpg',
            type: photo.type || 'image/jpeg',
          });
        }
      }

      const res = await API.fieldReports.create(formData);
      setModalConfig({
        visible: true,
        type: 'success',
        title: res?.corroborated ? 'Đã gộp vào báo cáo gần đây' : 'Đã gửi báo cáo lên bản đồ',
        message: res?.corroborated
          ? `Vị trí này đã có báo cáo (cách ${res.distance_merged_m || 20}m). Hệ thống đã cộng thêm xác nhận của bạn (${res.total_votes || res.report_count} lượt vote).`
          : reportScope === 'SEGMENT'
            ? `Đã đánh dấu đoạn đường (~${res?.segment_length_m || segmentLengthM || 150}m) kèm icon trên bản đồ chung.`
            : 'Đã chấm 1 điểm icon sự cố tại vị trí bạn chọn trên bản đồ chung.',
        confirmText: 'Xem trên chi tiết',
        onConfirm: () => {
          setModalConfig((prev) => ({ ...prev, visible: false }));
          navigation.replace('CommunityVerifyScreen', { reportId: res.id });
        },
      });
    } catch (e) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Không thể gửi báo cáo',
        message: e?.message || 'Vui lòng kiểm tra đăng nhập hoặc kết nối mạng.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const activeHazardObj = HAZARD_TYPES.find((h) => h.id === hazardType) || HAZARD_TYPES[0];
  const mapCenter = pointCoord || startCoord || userGps || { latitude: 16.0544, longitude: 108.2022 };
  const segmentMid = roadGeometry.length >= 2 ? roadGeometry[Math.floor(roadGeometry.length / 2)] : null;

  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader title="Báo cáo tình hình" showBack onBack={() => navigation.goBack()} />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {!userToken && !userInfo && (
            <View style={styles.authWarnBox}>
              <Ionicons name="lock-closed-outline" size={18} color="#B45309" />
              <Text style={styles.authWarnText}>
                Bạn cần đăng nhập tài khoản để gửi báo cáo và vote xác nhận.
              </Text>
            </View>
          )}

          {/* BƯỚC 1: CHỌN VỊ TRÍ (1 ĐIỂM HOẶC ĐOẠN ĐƯỜNG A-B) */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>1. Chọn vị trí sự cố</Text>

            <View style={styles.scopeTabs}>
              <TouchableOpacity
                style={[styles.scopeTab, reportScope === 'POINT' && styles.scopeTabActive]}
                onPress={() => handleSwitchScope('POINT')}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="location"
                  size={16}
                  color={reportScope === 'POINT' ? '#FFF' : '#475569'}
                />
                <Text style={[styles.scopeTabText, reportScope === 'POINT' && styles.scopeTabTextActive]}>
                  1 Điểm hiện tại
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.scopeTab, reportScope === 'SEGMENT' && styles.scopeTabActive]}
                onPress={() => handleSwitchScope('SEGMENT')}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="git-commit-outline"
                  size={16}
                  color={reportScope === 'SEGMENT' ? '#FFF' : '#475569'}
                />
                <Text style={[styles.scopeTabText, reportScope === 'SEGMENT' && styles.scopeTabTextActive]}>
                  Đoạn đường (A → B)
                </Text>
              </TouchableOpacity>
            </View>

            {/* Thanh nhập địa chỉ / tìm tên đường */}
            <View style={styles.addressRow}>
              <TextInput
                style={styles.addressInput}
                placeholder={
                  reportScope === 'POINT'
                    ? 'Tên đường / mốc gần nhất (tùy chọn)...'
                    : 'Nhập tên đường để tìm nhanh...'
                }
                placeholderTextColor="#94A3B8"
                value={address}
                onChangeText={setAddress}
                returnKeyType={reportScope === 'SEGMENT' ? 'search' : 'done'}
                onSubmitEditing={reportScope === 'SEGMENT' ? handleSearchRoadByName : undefined}
              />
              {reportScope === 'POINT' ? (
                <TouchableOpacity style={styles.gpsBtn} onPress={fetchLocation}>
                  {locLoading ? (
                    <ActivityIndicator size="small" color="#0284C7" />
                  ) : (
                    <>
                      <Ionicons name="locate" size={16} color="#0284C7" />
                      <Text style={styles.gpsBtnText}>GPS</Text>
                    </>
                  )}
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.searchBtn}
                  onPress={handleSearchRoadByName}
                  disabled={roadPreviewLoading}
                >
                  {roadPreviewLoading ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Ionicons name="search" size={17} color="#FFF" />
                  )}
                </TouchableOpacity>
              )}
            </View>

            {/* Mini Map */}
            <View style={styles.mapWrap}>
              <MapView
                ref={mapRef}
                style={styles.map}
                initialRegion={{
                  latitude: mapCenter.latitude,
                  longitude: mapCenter.longitude,
                  latitudeDelta: 0.0045,
                  longitudeDelta: 0.0045,
                }}
                onPress={handleMapTap}
              >
                {reportScope === 'POINT' && pointCoord && (
                  <Marker coordinate={pointCoord} anchor={{ x: 0.5, y: 0.5 }}>
                    <View style={[styles.pinMarker, { backgroundColor: activeHazardObj.color }]}>
                      <Text style={{ fontSize: 15 }}>{activeHazardObj.icon}</Text>
                    </View>
                  </Marker>
                )}

                {reportScope === 'SEGMENT' && (
                  <>
                    {roadGeometry.length >= 2 && (
                      <>
                        <Polyline coordinates={roadGeometry} strokeColor="#FFFFFF" strokeWidth={10} />
                        <Polyline coordinates={roadGeometry} strokeColor={activeHazardObj.color} strokeWidth={6} />
                      </>
                    )}
                    {startCoord && (
                      <Marker coordinate={startCoord} anchor={{ x: 0.5, y: 0.5 }}>
                        <View style={styles.endPointBadge}>
                          <Text style={styles.endPointText}>A</Text>
                        </View>
                      </Marker>
                    )}
                    {endCoord && (
                      <Marker coordinate={endCoord} anchor={{ x: 0.5, y: 0.5 }}>
                        <View style={styles.endPointBadge}>
                          <Text style={styles.endPointText}>B</Text>
                        </View>
                      </Marker>
                    )}
                    {segmentMid && (
                      <Marker coordinate={segmentMid} anchor={{ x: 0.5, y: 0.5 }}>
                        <View style={[styles.pinMarker, { backgroundColor: activeHazardObj.color }]}>
                          <Text style={{ fontSize: 14 }}>{activeHazardObj.icon}</Text>
                        </View>
                      </Marker>
                    )}
                  </>
                )}
              </MapView>

              <View style={styles.mapHintBar}>
                <Text style={styles.mapHintText}>
                  {reportScope === 'POINT'
                    ? 'Chạm vào bản đồ để đổi điểm icon (chỉ chấm 1 điểm, không tô cả đường).'
                    : !startCoord
                      ? 'Chạm điểm ĐẦU (A) trên bản đồ hoặc bấm "A = Vị trí tôi".'
                      : !endCoord
                        ? 'Đã chọn A. Chạm điểm CUỐI (B) để tô màu đoạn đường.'
                        : `Đã tô đoạn đường ~${segmentLengthM || 150}m. Chạm lại bản đồ để chọn A mới.`}
                </Text>
                {reportScope === 'SEGMENT' && (
                  <View style={styles.segmentQuickActions}>
                    <TouchableOpacity style={styles.miniActionBtn} onPress={handleUseGpsAsStart}>
                      <Text style={styles.miniActionText}>A = Vị trí tôi</Text>
                    </TouchableOpacity>
                    {(startCoord || endCoord) && (
                      <TouchableOpacity
                        style={styles.miniActionBtn}
                        onPress={() => {
                          setStartCoord(null);
                          setEndCoord(null);
                          setRoadGeometry([]);
                        }}
                      >
                        <Text style={styles.miniActionText}>Chọn lại A–B</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            </View>

            {/* Gợi ý trùng lặp gần đây */}
            {nearbyDuplicate && (
              <TouchableOpacity
                style={styles.dupBanner}
                onPress={() =>
                  navigation.navigate('CitizenTabs', {
                    screen: 'MapTab',
                    params: {
                      focusReportId: nearbyDuplicate.id,
                      focusCoords: {
                        latitude: Number(nearbyDuplicate.location_lat),
                        longitude: Number(nearbyDuplicate.location_lng),
                      },
                    },
                  })
                }
                activeOpacity={0.85}
              >
                <Ionicons name="navigate-circle" size={22} color="#0369A1" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.dupTitle}>
                    Đã có báo cáo gần đây (cách {nearbyDuplicate._distM}m · {nearbyDuplicate.total_votes || nearbyDuplicate.report_count || 1} vote)
                  </Text>
                  <Text style={styles.dupSub}>
                    Bấm để mở bản đồ, zoom tới điểm này và vote xác nhận.
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#0369A1" />
              </TouchableOpacity>
            )}
          </View>

          {/* BƯỚC 2: LOẠI SỰ CỐ & MỨC ĐỘ */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>2. Tình trạng thực tế</Text>

            <View style={styles.chipWrap}>
              {HAZARD_TYPES.map((h) => {
                const active = hazardType === h.id;
                return (
                  <TouchableOpacity
                    key={h.id}
                    style={[
                      styles.hazardChip,
                      active && { backgroundColor: h.bg, borderColor: h.color },
                    ]}
                    onPress={() => setHazardType(h.id)}
                    activeOpacity={0.85}
                  >
                    <Text style={{ fontSize: 16 }}>{h.icon}</Text>
                    <Text style={[styles.hazardChipText, active && { color: h.color, fontWeight: '700' }]}>
                      {h.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {hazardType === 'FLOOD' && (
              <View style={styles.subBlock}>
                <Text style={styles.subLabel}>Ước lượng mức nước</Text>
                <View style={styles.waterGrid}>
                  {WATER_LEVELS.map((w) => {
                    const active = waterLevelCm === w.cm;
                    return (
                      <TouchableOpacity
                        key={w.cm}
                        style={[
                          styles.waterItem,
                          active && { borderColor: w.color, backgroundColor: `${w.color}12` },
                        ]}
                        onPress={() => setWaterLevelCm(w.cm)}
                        activeOpacity={0.85}
                      >
                        <View style={[styles.waterDot, { backgroundColor: w.color }]} />
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.waterItemTitle, active && { color: w.color }]}>{w.label}</Text>
                          <Text style={styles.waterItemDesc}>{w.desc}</Text>
                        </View>
                        {active && <Ionicons name="checkmark-circle" size={18} color={w.color} />}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={styles.subBlock}>
              <Text style={styles.subLabel}>Khả năng di chuyển</Text>
              <View style={styles.chipWrap}>
                {PASSABILITY_OPTIONS.map((p) => {
                  const active = passability === p.id;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      style={[
                        styles.passChip,
                        active && { borderColor: p.color, backgroundColor: `${p.color}14` },
                      ]}
                      onPress={() => setPassability(p.id)}
                      activeOpacity={0.85}
                    >
                      <Ionicons name={p.icon} size={15} color={active ? p.color : '#64748B'} />
                      <Text style={[styles.passChipText, active && { color: p.color, fontWeight: '700' }]}>
                        {p.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>

          {/* BƯỚC 3: ẢNH & GHI CHÚ */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>3. Ảnh & Ghi chú (tùy chọn)</Text>

            <View style={styles.photoRow}>
              <TouchableOpacity style={styles.photoBtn} onPress={handleTakePhoto}>
                <Ionicons name="camera-outline" size={18} color="#0284C7" />
                <Text style={styles.photoBtnText}>Chụp ảnh</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.photoBtn} onPress={handlePickFromGallery}>
                <Ionicons name="images-outline" size={18} color="#0284C7" />
                <Text style={styles.photoBtnText}>Chọn ảnh</Text>
              </TouchableOpacity>
            </View>

            {photo && (
              <View style={styles.photoPreviewWrap}>
                <Image source={{ uri: photo.uri }} style={styles.photoPreview} resizeMode="cover" />
                <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setPhoto(null)}>
                  <Ionicons name="close-circle" size={24} color="#DC2626" />
                </TouchableOpacity>
              </View>
            )}

            <TextInput
              style={styles.noteInput}
              placeholder="Ghi chú thêm: Nước chảy xiết, kẹt xe, cây đổ..."
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              value={description}
              onChangeText={setDescription}
            />
          </View>
        </ScrollView>

        {/* Sticky Submit Bar */}
        <View style={styles.bottomBar}>
          <TouchableOpacity
            style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
            onPress={handleSubmit}
            disabled={submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Ionicons name="paper-plane" size={18} color="#FFF" />
                <Text style={styles.submitBtnText}>
                  {reportScope === 'SEGMENT' ? 'GỬI BÁO CÁO ĐOẠN ĐƯỜNG' : 'GỬI BÁO CÁO TẠI ĐIỂM NÀY'}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmText={modalConfig.confirmText}
        onConfirm={modalConfig.onConfirm || (() => setModalConfig((prev) => ({ ...prev, visible: false })))}
        onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />
    </ScreenSafeArea>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: SPACING.base, paddingBottom: 24, gap: 14 },
  authWarnBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: RADIUS.sm,
    padding: 12,
  },
  authWarnText: { flex: 1, fontSize: 13, color: '#92400E', fontWeight: '600' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.md,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...SHADOWS.card,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 12,
  },
  scopeTabs: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: RADIUS.sm,
    padding: 4,
    gap: 6,
    marginBottom: 12,
  },
  scopeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.sm - 2,
  },
  scopeTabActive: {
    backgroundColor: '#0284C7',
  },
  scopeTabText: { fontSize: 13, fontWeight: '700', color: '#475569' },
  scopeTabTextActive: { color: '#FFFFFF' },
  addressRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  addressInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
  },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
  },
  gpsBtnText: { fontSize: 13, fontWeight: '700', color: '#0284C7' },
  searchBtn: {
    backgroundColor: '#0284C7',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapWrap: {
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  map: { width: '100%', height: 220 },
  pinMarker: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  endPointBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  endPointText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  mapHintBar: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  mapHintText: { fontSize: 12, color: '#475569', lineHeight: 17 },
  segmentQuickActions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  miniActionBtn: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
  },
  miniActionText: { fontSize: 11, fontWeight: '700', color: '#0369A1' },
  dupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#7DD3FC',
    borderRadius: RADIUS.sm,
    padding: 10,
  },
  dupTitle: { fontSize: 12, fontWeight: '700', color: '#0369A1' },
  dupSub: { fontSize: 11, color: '#0284C7', marginTop: 2 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hazardChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  hazardChipText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  subBlock: { marginTop: 14 },
  subLabel: { fontSize: 13, fontWeight: '700', color: '#334155', marginBottom: 8 },
  waterGrid: { gap: 8 },
  waterItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: RADIUS.sm,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  waterDot: { width: 10, height: 10, borderRadius: 5 },
  waterItemTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  waterItemDesc: { fontSize: 11, color: '#64748B', marginTop: 1 },
  passChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  passChipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  photoRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  photoBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#BAE6FD',
    backgroundColor: '#F0F9FF',
  },
  photoBtnText: { fontSize: 13, fontWeight: '700', color: '#0284C7' },
  photoPreviewWrap: {
    position: 'relative',
    marginBottom: 10,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  photoPreview: { width: '100%', height: 160 },
  removePhotoBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
  },
  noteInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: RADIUS.sm,
    padding: 12,
    fontSize: 13,
    color: '#0F172A',
    minHeight: 74,
    textAlignVertical: 'top',
  },
  bottomBar: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: SPACING.base,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  submitBtn: {
    backgroundColor: '#EA580C',
    borderRadius: RADIUS.sm,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', letterSpacing: 0.4 },
});
