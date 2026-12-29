import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity, ActivityIndicator, TextInput, Image, Platform, Modal,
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
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';

const VERIFY_OPTIONS = [
  { id: 'CONFIRM_DANGER', label: 'Đúng, đang nguy hiểm', icon: 'alert-circle', color: P.red600, bg: P.red50 },
  { id: 'WORSENED', label: 'Đang nặng thêm', icon: 'trending-up', color: P.orange600, bg: P.amber50 },
  { id: 'RECEDING', label: 'Nước đang rút (còn ngập nhẹ)', icon: 'trending-down', color: P.amber600, bg: P.amber50 },
  { id: 'CLEARED', label: 'Đường đã thông', icon: 'checkmark-circle', color: P.green600, bg: P.green50 },
  { id: 'FALSE_REPORT', label: 'Báo cáo sai', icon: 'close-circle', color: P.slate500, bg: P.slate50 },
];

const WATER_QUICK_OPTIONS = [
  { cm: 0, label: '0cm' },
  { cm: 15, label: '15cm' },
  { cm: 45, label: '45cm' },
  { cm: 80, label: '80cm' },
  { cm: 120, label: '>120cm' },
];

const PASSABILITY_LABELS = {
  MOTORBIKE_OK: 'Xe máy qua được',
  HIGH_CLEARANCE_ONLY: 'Chỉ ô tô gầm cao',
  IMPASSABLE: 'Không thể đi qua',
};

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

const formatRemainingTime = (mins, status) => {
  if (mins === null || mins === undefined) return '';
  if (mins <= 0) return 'Sắp tự ẩn';
  if (status === 'CLEARED') return `Hiển thị thông đường thêm ${mins}p`;
  if (mins < 60) return `Còn ${mins}p`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `Còn ${h}h${m > 0 ? `${m}p` : ''}`;
};

const formatShortTime = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const getVerdictMeta = (verdict) => {
  switch (verdict) {
    case 'CONFIRM_DANGER':
    case 'TRUE':
      return { label: 'Đang nguy hiểm', color: P.red600, bg: P.red50 };
    case 'WORSENED':
    case 'STILL_DANGER':
      return { label: 'Đang nặng thêm', color: P.orange600, bg: P.amber100 };
    case 'RECEDING':
      return { label: 'Nước đang rút', color: P.amber600, bg: P.amber100 };
    case 'CLEARED':
    case 'RESCUED':
      return { label: 'Đường đã thông', color: P.green700, bg: P.green100 };
    case 'FALSE_REPORT':
    case 'FALSE':
      return { label: 'Báo cáo sai', color: P.slate600, bg: P.slate200 };
    default:
      return { label: verdict, color: P.slate700, bg: P.slate100 };
  }
};

export default function CommunityVerifyScreen({ navigation, route }) {
  const { reportId, alertId } = route.params || {};
  const targetId = reportId || alertId;
  const isFieldReport = Boolean(reportId || !alertId);

  const { userInfo, userToken, userRole } = useAuth();

  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [userGps, setUserGps] = useState(null);
  const [selectedVerdict, setSelectedVerdict] = useState(null);
  const [note, setNote] = useState('');
  const [waterLevelCm, setWaterLevelCm] = useState(null);
  const [votePhoto, setVotePhoto] = useState(null);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
    onConfirm: null,
  });

  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          setUserGps({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        }
      } catch { }
    })();
  }, []);

  const fetchDetail = useCallback(async () => {
    setLoadError('');
    if (!targetId) {
      setLoadError('Không tìm thấy báo cáo này.');
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      if (isFieldReport) {
        const data = await API.fieldReports.getDetails(targetId);
        setReportData(data);
        if (data?.my_active_vote) setSelectedVerdict(data.my_active_vote);
      } else {
        try {
          const data = await API.fieldReports.getDetails(targetId);
          setReportData(data);
          if (data?.my_active_vote) setSelectedVerdict(data.my_active_vote);
        } catch {
          const alertData = await API.alerts.getDetails(targetId, route.params?.location || {});
          setReportData(alertData);
        }
      }
    } catch (e) {
      console.log('Fetch verify detail error:', e);
      setLoadError(e?.status === 404 ? 'Báo cáo này không còn nữa.' : 'Kiểm tra kết nối mạng rồi thử lại.');
    } finally {
      setLoading(false);
    }
  }, [targetId, isFieldReport]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  const compressImage = async (asset) => {
    try {
      const actions = [];
      if (asset.width && asset.width > 1280) actions.push({ resize: { width: 1280 } });
      const manip = await ImageManipulator.manipulateAsync(
        asset.uri,
        actions,
        { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG }
      );
      return { uri: manip.uri, name: `vote_photo_${Date.now()}.jpg`, type: 'image/jpeg' };
    } catch {
      return {
        uri: asset.uri,
        name: asset.fileName || `vote_photo_${Date.now()}.jpg`,
        type: asset.mimeType || 'image/jpeg',
      };
    }
  };

  const handlePickPhoto = async (fromCamera = false) => {
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setModalConfig({
          visible: true,
          type: 'warning',
          title: 'Cần cấp quyền',
          message: 'Vui lòng cấp quyền máy ảnh hoặc thư viện ảnh.',
        });
        return;
      }
      const res = fromCamera
        ? await ImagePicker.launchCameraAsync({ quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      if (!res.canceled && res.assets?.[0]) {
        setVotePhoto(await compressImage(res.assets[0]));
      }
    } catch {}
  };

  const handleAdminToggleHide = async () => {
    if (!reportData?.id) return;
    try {
      setSubmitting(true);
      const nextVerdict = reportData.is_hidden ? 'UNHIDE' : 'HIDE';
      const updated = await API.fieldReports.vote(reportData.id, { verdict: nextVerdict });
      setReportData(updated);
      setModalConfig({
        visible: true,
        type: 'success',
        title: updated.is_hidden ? 'Đã ẩn khỏi bản đồ' : 'Đã hiện lại trên bản đồ',
        message: updated.is_hidden
          ? 'Điểm báo cáo đã được ẩn khỏi bản đồ công khai.'
          : 'Điểm báo cáo đã hiển thị trở lại.',
      });
    } catch (e) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi',
        message: e?.message || 'Không thể cập nhật trạng thái.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const myActiveVote = reportData?.my_active_vote || null;
  const isSameAsActiveVote =
    Boolean(myActiveVote) &&
    selectedVerdict === myActiveVote &&
    !note.trim() &&
    !votePhoto &&
    waterLevelCm === null;

  const handleSubmit = async () => {
    if (!userToken && !userInfo) {
      setModalConfig({
        visible: true,
        type: 'warning',
        title: 'Yêu cầu đăng nhập',
        message: 'Vui lòng đăng nhập tài khoản để vote xác nhận.',
      });
      return;
    }

    if (!selectedVerdict) {
      setModalConfig({
        visible: true,
        type: 'info',
        title: 'Chưa chọn tình hình',
        message: 'Hãy chọn đúng tình hình bạn đang thấy trước khi gửi.',
      });
      return;
    }

    if (isSameAsActiveVote) {
      setModalConfig({
        visible: true,
        type: 'info',
        title: 'Bạn đã vote trạng thái này',
        message: 'Mỗi tài khoản chỉ giữ 1 phiếu tại mỗi vị trí. Chọn trạng thái khác nếu tình hình đã thay đổi.',
      });
      return;
    }

    try {
      setSubmitting(true);
      if (reportData?.hazard_type) {
        const formData = new FormData();
        formData.append('verdict', selectedVerdict);
        formData.append('note', note.trim());
        if (waterLevelCm !== null && waterLevelCm !== undefined) {
          formData.append('water_level_cm', String(waterLevelCm));
        }

        if (votePhoto && votePhoto.uri) {
          if (Platform.OS === 'web') {
            try {
              const resp = await fetch(votePhoto.uri);
              const blob = await resp.blob();
              formData.append('image', blob, votePhoto.name || 'vote_photo.jpg');
            } catch { }
          } else {
            formData.append('image', {
              uri: votePhoto.uri,
              name: votePhoto.name || 'vote_photo.jpg',
              type: votePhoto.type || 'image/jpeg',
            });
          }
        }

        const updated = await API.fieldReports.vote(reportData.id, formData);
        setReportData(updated);
        setNote('');
        setVotePhoto(null);
        setWaterLevelCm(null);

        setModalConfig({
          visible: true,
          type: 'success',
          title: updated.updated_vote ? 'Đã cập nhật phiếu của bạn' : 'Đã ghi nhận phiếu xác nhận',
          message: updated.reopened
            ? `Đã mở lại Đợt sự cố #${updated.incident_wave} tại vị trí này.`
            : updated.status === 'CLEARED'
              ? 'Trạng thái đã chuyển sang ĐƯỜNG ĐÃ THÔNG.'
              : updated.status === 'RECEDING'
                ? 'Trạng thái đã chuyển sang NƯỚC ĐANG RÚT.'
                : 'Cảm ơn bạn đã cập nhật thông tin thực tế cho cộng đồng.',
        });
      } else if (alertId) {
        const legacyMap = {
          CONFIRM_DANGER: 'TRUE',
          WORSENED: 'STILL_DANGER',
          RECEDING: 'STILL_DANGER',
          CLEARED: 'RESCUED',
          FALSE_REPORT: 'FALSE',
        };
        await API.alerts.vote(alertId, {
          verdict: legacyMap[selectedVerdict] || 'TRUE',
          user: userInfo?.id,
        }, route.params?.location || {});
        await fetchDetail();
        setModalConfig({
          visible: true,
          type: 'success',
          title: 'Đã gửi xác nhận',
          message: 'Cảm ơn bạn đã đóng góp thông tin.',
        });
      }
    } catch (e) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Không thể gửi vote',
        message: e?.message || 'Vui lòng thử lại.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <SentinelHeader title="Chi tiết báo cáo" showBack onBack={() => navigation.goBack()} />
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={COLORS.action} />
          <Text style={styles.loadingText}>Đang tải thông tin...</Text>
        </View>
      </ScreenSafeArea>
    );
  }

  if (!reportData) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <SentinelHeader title="Chi tiết báo cáo" showBack onBack={() => navigation.goBack()} />
        <View style={[styles.centerBox, styles.errorBox]}>
          <Ionicons name="cloud-offline-outline" size={40} color={P.slate400} />
          <Text style={styles.errorTitle}>Không tải được báo cáo</Text>
          <Text style={styles.errorText}>{loadError || 'Vui lòng thử lại.'}</Text>
          {!!targetId && (
            <TouchableOpacity style={styles.retryBtn} onPress={fetchDetail} activeOpacity={0.85}>
              <Text style={styles.retryBtnText}>Thử lại</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScreenSafeArea>
    );
  }

  const isCleared = reportData?.status === 'CLEARED';
  const isReceding = reportData?.status === 'RECEDING';
  const isVerified = reportData?.is_verified;
  const votesList = reportData?.votes || [];
  const isStaff = userRole === 'ADMIN' || userRole === 'RESCUER';
  const totalVotes = reportData?.total_votes || reportData?.report_count || 1;

  const roadPoly = Array.isArray(reportData?.road_geometry)
    ? reportData.road_geometry
      .map((pt) => ({
        latitude: Number(Array.isArray(pt) ? pt[0] : pt.lat),
        longitude: Number(Array.isArray(pt) ? pt[1] : pt.lng),
      }))
      .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
    : [];
  const hasSegment = roadPoly.length >= 2;
  const centerLat = Number(reportData?.location_lat);
  const centerLng = Number(reportData?.location_lng);
  const hasMapCenter = Number.isFinite(centerLat) && Number.isFinite(centerLng);
  const markerPt = hasSegment
    ? roadPoly[Math.floor(roadPoly.length / 2)]
    : { latitude: centerLat, longitude: centerLng };

  const distFromUserM =
    userGps && hasMapCenter
      ? Math.round(haversineMeters(userGps.latitude, userGps.longitude, centerLat, centerLng))
      : null;

  const statusColor = isCleared ? P.green600 : isReceding ? P.amber600 : isVerified ? P.red600 : P.orange600;
  const statusLabel = isCleared
    ? 'Đường đã thông'
    : isReceding
      ? 'Nước đang rút'
      : isVerified
        ? 'Đã xác thực'
        : 'Chờ xác nhận';

  const summary = reportData?.vote_summary || {};
  const sumTotal = Math.max(
    1,
    (summary.confirm_count || 0) + (summary.receding_count || 0) + (summary.cleared_count || 0) + (summary.false_count || 0)
  );

  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader title="Chi tiết báo cáo" showBack onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {reportData && (
          <View style={styles.card}>
            {/* Top badges */}
            <View style={styles.topRow}>
              <View style={[styles.pill, { backgroundColor: `${statusColor}18` }]}>
                <Text style={[styles.pillText, { color: statusColor }]}>{statusLabel}</Text>
              </View>
              <View style={[styles.pill, { backgroundColor: P.blue50 }]}>
                <Ionicons name="people" size={12} color={P.blue700} />
                <Text style={[styles.pillText, { color: P.blue700 }]}>{totalVotes} vote</Text>
              </View>
              {distFromUserM !== null && (
                <Text style={styles.distText}>
                  Cách {distFromUserM < 1000 ? `${distFromUserM}m` : `${(distFromUserM / 1000).toFixed(1)}km`}
                </Text>
              )}
              <Text style={styles.timeRight}>
                {formatRemainingTime(reportData.remaining_minutes, reportData.status)}
              </Text>
            </View>

            <Text style={styles.title}>
              {reportData.hazard_display || reportData.title || 'Điểm cảnh báo'}
              {reportData.water_level_cm > 0 ? ` · ${reportData.water_level_cm}cm` : ''}
            </Text>

            <Text style={styles.address}>
              {reportData.address || `${centerLat.toFixed(5)}, ${centerLng.toFixed(5)}`}
            </Text>

            {reportData.passability ? (
              <Text style={styles.passabilityTag}>
                Phương tiện: {PASSABILITY_LABELS[reportData.passability] || reportData.passability}
              </Text>
            ) : null}

            {/* Mini Map: 1 point OR segment */}
            {hasMapCenter && (
              <View style={styles.miniMapWrap}>
                <MapView
                  style={styles.miniMap}
                  initialRegion={{
                    latitude: markerPt.latitude,
                    longitude: markerPt.longitude,
                    latitudeDelta: 0.004,
                    longitudeDelta: 0.004,
                  }}
                >
                  {hasSegment && (
                    <>
                      <Polyline coordinates={roadPoly} strokeColor={P.white} strokeWidth={9} />
                      <Polyline coordinates={roadPoly} strokeColor={statusColor} strokeWidth={6} />
                    </>
                  )}
                  <Marker coordinate={markerPt} anchor={{ x: 0.5, y: 0.5 }}>
                    <View style={styles.pinWrap}>
                      <View style={[styles.pinCircle, { backgroundColor: statusColor }]}>
                        <Ionicons
                          name={isCleared ? 'checkmark' : 'warning'}
                          size={15}
                          color={P.white}
                        />
                      </View>
                      <View style={styles.pinBadge}>
                        <Text style={styles.pinBadgeText}>{totalVotes}</Text>
                      </View>
                    </View>
                  </Marker>
                </MapView>
                <Text style={styles.miniMapCaption}>
                  {hasSegment
                    ? `Đoạn đường dài ~${reportData.segment_length_m || 150}m · Báo bởi ${reportData.reporter_name || 'Người dân'}`
                    : `Vị trí điểm · Báo bởi ${reportData.reporter_name || 'Người dân'}`}
                </Text>
              </View>
            )}

            {reportData.description ? (
              <Text style={styles.descText}>{reportData.description}</Text>
            ) : null}

            {/* Visual Vote Proportion Bar */}
            {reportData.vote_summary && (
              <View style={styles.ratioBlock}>
                <View style={styles.ratioBar}>
                  {summary.confirm_count > 0 && (
                    <View style={{ flex: summary.confirm_count / sumTotal, backgroundColor: P.red600 }} />
                  )}
                  {summary.receding_count > 0 && (
                    <View style={{ flex: summary.receding_count / sumTotal, backgroundColor: P.amber600 }} />
                  )}
                  {summary.cleared_count > 0 && (
                    <View style={{ flex: summary.cleared_count / sumTotal, backgroundColor: P.green600 }} />
                  )}
                  {summary.false_count > 0 && (
                    <View style={{ flex: summary.false_count / sumTotal, backgroundColor: P.slate400 }} />
                  )}
                </View>
                <View style={styles.ratioLegend}>
                  <Text style={styles.ratioItem}><Ico name="circle" size={10} color={P.red600} /> Nguy hiểm ({summary.confirm_count || 0})</Text>
                  <Text style={styles.ratioItem}><Ico name="circle" size={10} color={P.amber600} /> Đang rút ({summary.receding_count || 0})</Text>
                  <Text style={styles.ratioItem}><Ico name="circle" size={10} color={P.green600} /> Đã thông ({summary.cleared_count || 0})</Text>
                </View>
              </View>
            )}

            {isStaff && (
              <TouchableOpacity
                style={[styles.staffBtn, reportData.is_hidden && { backgroundColor: P.blue700 }]}
                onPress={handleAdminToggleHide}
                disabled={submitting}
              >
                <Ionicons name={reportData.is_hidden ? 'eye-outline' : 'eye-off-outline'} size={16} color={P.white} />
                <Text style={styles.staffBtnText}>
                  {reportData.is_hidden ? 'Hiện lại trên bản đồ' : 'Ẩn khỏi bản đồ (Quản trị)'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* KHU VỰC VOTE (1 PHIẾU / TÀI KHOẢN, CHO ĐỔI TRẠNG THÁI) */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Vote xác nhận tình hình</Text>

          {!userToken && !userInfo ? (
            <View style={styles.loginReqBox}>
              <Ionicons name="lock-closed-outline" size={20} color={P.amber700} />
              <Text style={styles.loginReqText}>
                Bạn cần đăng nhập tài khoản để vote xác nhận (mỗi tài khoản 1 phiếu tại mỗi vị trí).
              </Text>
            </View>
          ) : (
            <>
              {myActiveVote ? (
                <View style={styles.myVoteBanner}>
                  <Ionicons name="checkmark-done-circle" size={18} color={P.blue700} />
                  <Text style={styles.myVoteText}>
                    Phiếu hiện tại của bạn: <Text style={{ fontWeight: '800' }}>{getVerdictMeta(myActiveVote).label}</Text>. Bạn có thể chọn trạng thái khác nếu tình hình đã thay đổi.
                  </Text>
                </View>
              ) : (
                <Text style={styles.voteHint}>
                  Mỗi tài khoản chỉ có 1 phiếu tại mỗi điểm và có thể cập nhật khi nước rút hoặc đường thông.
                </Text>
              )}

              <View style={styles.optionsList}>
                {VERIFY_OPTIONS.map((opt) => {
                  const active = selectedVerdict === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      style={[
                        styles.optionRow,
                        active && { borderColor: opt.color, backgroundColor: opt.bg },
                      ]}
                      onPress={() => {
                        setSelectedVerdict(opt.id);
                        if (opt.id === 'CLEARED') setWaterLevelCm(0);
                      }}
                      activeOpacity={0.85}
                    >
                      <Ionicons name={opt.icon} size={20} color={active ? opt.color : P.slate500} />
                      <Text style={[styles.optionText, active && { color: opt.color, fontWeight: '700' }]}>
                        {opt.label}
                      </Text>
                      {myActiveVote === opt.id && (
                        <View style={styles.currentTag}>
                          <Text style={styles.currentTagText}>Hiện tại</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>

              {reportData?.hazard_type === 'FLOOD' && (
                <View style={{ marginBottom: 12 }}>
                  <Text style={styles.subLabel}>Cập nhật mức nước (tùy chọn)</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {WATER_QUICK_OPTIONS.map((w) => {
                      const active = waterLevelCm === w.cm;
                      return (
                        <TouchableOpacity
                          key={w.cm}
                          style={[styles.waterChip, active && styles.waterChipActive]}
                          onPress={() => setWaterLevelCm(active ? null : w.cm)}
                        >
                          <Text style={[styles.waterChipText, active && { color: P.white }]}>{w.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              <View style={styles.photoRow}>
                <TouchableOpacity style={styles.photoBtn} onPress={() => handlePickPhoto(true)}>
                  <Ionicons name="camera-outline" size={16} color={P.blue700} />
                  <Text style={styles.photoBtnText}>Chụp ảnh</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.photoBtn} onPress={() => handlePickPhoto(false)}>
                  <Ionicons name="images-outline" size={16} color={P.blue700} />
                  <Text style={styles.photoBtnText}>Chọn ảnh</Text>
                </TouchableOpacity>
              </View>

              {votePhoto && (
                <View style={styles.votePhotoWrap}>
                  <TouchableOpacity activeOpacity={0.88} onPress={() => setPreviewImageUrl(votePhoto.uri)}>
                    <Image source={{ uri: votePhoto.uri }} style={styles.votePhoto} resizeMode="cover" />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setVotePhoto(null)}>
                    <Ionicons name="close-circle" size={22} color={P.red600} />
                  </TouchableOpacity>
                </View>
              )}

              <TextInput
                style={styles.noteInput}
                placeholder="Ghi chú ngắn (tùy chọn)..."
                placeholderTextColor={P.slate400}
                multiline
                numberOfLines={2}
                value={note}
                onChangeText={setNote}
              />

              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  (submitting || isSameAsActiveVote || !selectedVerdict) && { backgroundColor: P.slate400 },
                ]}
                onPress={handleSubmit}
                disabled={submitting || isSameAsActiveVote}
              >
                {submitting ? (
                  <ActivityIndicator color={P.white} />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {!selectedVerdict
                      ? 'Chọn tình hình ở trên'
                      : isSameAsActiveVote
                      ? 'Đã vote trạng thái này'
                      : myActiveVote
                        ? 'Cập nhật trạng thái vote'
                        : 'Gửi vote xác nhận'}
                  </Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* NHẬT KÝ CỘNG ĐỒNG */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Nhật ký cập nhật ({votesList.length})</Text>
          {reportData.image_url && !votesList.some((v) => v.image_url === reportData.image_url) ? (
            <View style={styles.logItem}>
              <View style={styles.logHeader}>
                <Text style={styles.logUser}>{reportData.reporter_name || 'Người báo cáo'}</Text>
                <Text style={styles.logTime}>Ảnh báo cáo ban đầu</Text>
              </View>
              <TouchableOpacity activeOpacity={0.88} onPress={() => setPreviewImageUrl(reportData.image_url)}>
                <Image source={{ uri: reportData.image_url }} style={styles.logPhoto} resizeMode="cover" />
              </TouchableOpacity>
            </View>
          ) : null}
          {votesList.length === 0 ? (
            <Text style={styles.emptyText}>Chưa có phản hồi nào.</Text>
          ) : (
            votesList.map((v) => {
              const meta = getVerdictMeta(v.verdict);
              const isOfficial = v.voter_role === 'RESCUER' || v.voter_role === 'ADMIN';
              const isActive = v.is_active_vote !== false;
              return (
                <View key={v.id} style={[styles.logItem, !isActive && { opacity: 0.6 }]}>
                  <View style={styles.logHeader}>
                    <Text style={styles.logUser}>
                      {v.voter_name || 'Người dân'}
                      {isOfficial ? (v.voter_role === 'RESCUER' ? ' · Cứu hộ' : ' · Quản trị') : ''}
                    </Text>
                    <Text style={styles.logTime}>{formatShortTime(v.voted_at)}</Text>
                  </View>
                  <View style={styles.logBadgeRow}>
                    <View style={[styles.pill, { backgroundColor: meta.bg }]}>
                      <Text style={[styles.pillText, { color: meta.color }]}>{meta.label}</Text>
                    </View>
                    {v.water_level_cm !== null && v.water_level_cm !== undefined && (
                      <Text style={styles.logWater}>{v.water_level_cm}cm</Text>
                    )}
                    {!isActive && <Text style={styles.oldTag}>Lịch sử cũ</Text>}
                  </View>
                  {v.note ? <Text style={styles.logNote}>{v.note}</Text> : null}
                  {v.image_url ? (
                    <TouchableOpacity activeOpacity={0.88} onPress={() => setPreviewImageUrl(v.image_url)}>
                      <Image source={{ uri: v.image_url }} style={styles.logPhoto} resizeMode="cover" />
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmText={modalConfig.confirmText}
        onConfirm={modalConfig.onConfirm || (() => setModalConfig((prev) => ({ ...prev, visible: false })))}
        onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />
      <Modal
        visible={!!previewImageUrl}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center', alignItems: 'center' }}>
          <TouchableOpacity
            style={StyleSheet.absoluteFillObject}
            activeOpacity={1}
            onPress={() => setPreviewImageUrl(null)}
          />
          <TouchableOpacity
            style={{ position: 'absolute', top: 44, right: 18, zIndex: 10, padding: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)' }}
            onPress={() => setPreviewImageUrl(null)}
          >
            <Ionicons name="close" size={26} color={P.white} />
          </TouchableOpacity>
          {previewImageUrl ? (
            <Image
              source={{ uri: previewImageUrl }}
              style={{ width: '96%', height: '80%' }}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>
    </ScreenSafeArea>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: P.slate50 },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorBox: { padding: 24, gap: 8 },
  errorTitle: { color: P.slate900, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  errorText: { color: P.slate500, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  retryBtn: {
    marginTop: 8,
    minHeight: 48,
    paddingHorizontal: 28,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.action,
    justifyContent: 'center',
  },
  retryBtnText: { color: P.white, fontSize: 15, fontWeight: '700' },
  loadingText: { marginTop: 10, color: P.slate500, fontSize: 13 },
  content: { padding: SPACING.base, paddingBottom: 36, gap: 14 },
  card: {
    backgroundColor: P.white,
    borderRadius: RADIUS.md,
    padding: 14,
    borderWidth: 1,
    borderColor: P.slate200,
    ...SHADOWS.card,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
  },
  pillText: { fontSize: 12, fontWeight: '700' },
  distText: { fontSize: 12, fontWeight: '600', color: P.slate600 },
  timeRight: { marginLeft: 'auto', fontSize: 12, color: P.slate500 },
  title: { fontSize: 17, fontWeight: '800', color: P.slate900, marginBottom: 4 },
  address: { fontSize: 13, color: P.blue700, fontWeight: '600', marginBottom: 4 },
  passabilityTag: { fontSize: 12, color: P.slate600, fontWeight: '600', marginBottom: 10 },
  miniMapWrap: {
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: P.slate300,
    marginTop: 6,
    marginBottom: 10,
  },
  miniMap: { width: '100%', height: 170 },
  pinWrap: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  pinCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: P.slate900,
    borderWidth: 1.5,
    borderColor: P.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  pinBadgeText: { color: P.white, fontSize: 11, fontWeight: '800' },
  miniMapCaption: {
    fontSize: 12,
    color: P.slate600,
    backgroundColor: P.slate50,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: P.slate200,
  },
  mainPhoto: { width: '100%', height: 170, borderRadius: RADIUS.sm, marginBottom: 10 },
  descText: { fontSize: 13, color: P.slate700, lineHeight: 19, marginBottom: 10 },
  ratioBlock: { marginTop: 4 },
  ratioBar: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: P.slate200,
    marginBottom: 6,
  },
  ratioLegend: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  ratioItem: { fontSize: 12, color: P.slate600, fontWeight: '600' },
  staffBtn: {
    marginTop: 12,
    backgroundColor: P.slate700,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  staffBtnText: { color: P.white, fontSize: 12, fontWeight: '700' },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: P.slate900, marginBottom: 10 },
  loginReqBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: P.amber50,
    borderWidth: 1,
    borderColor: P.amber200,
    borderRadius: RADIUS.sm,
    padding: 12,
  },
  loginReqText: { flex: 1, fontSize: 13, color: P.amber700, fontWeight: '600' },
  myVoteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: P.blue50,
    borderWidth: 1,
    borderColor: P.blue200,
    borderRadius: RADIUS.sm,
    padding: 10,
    marginBottom: 10,
  },
  myVoteText: { flex: 1, fontSize: 12, color: P.blue700, lineHeight: 17 },
  voteHint: { fontSize: 12, color: P.slate500, marginBottom: 10, lineHeight: 17 },
  optionsList: { gap: 8, marginBottom: 12 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    borderWidth: 1.2,
    borderColor: P.slate200,
    backgroundColor: P.white,
  },
  optionText: { flex: 1, fontSize: 13, fontWeight: '600', color: P.slate700 },
  currentTag: {
    backgroundColor: P.blue50,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
  },
  currentTagText: { fontSize: 12, fontWeight: '700', color: P.blue700 },
  subLabel: { fontSize: 12, fontWeight: '700', color: P.slate600, marginBottom: 6 },
  waterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: P.slate300,
    backgroundColor: P.slate50,
  },
  waterChipActive: { backgroundColor: P.blue700, borderColor: P.blue700 },
  waterChipText: { fontSize: 12, fontWeight: '600', color: P.slate700 },
  photoRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  photoBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: P.blue200,
    backgroundColor: P.blue50,
  },
  photoBtnText: { fontSize: 12, fontWeight: '700', color: P.blue700 },
  votePhotoWrap: {
    position: 'relative',
    marginBottom: 10,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: P.slate300,
  },
  votePhoto: { width: '100%', height: 150 },
  removePhotoBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: P.white,
    borderRadius: 12,
  },
  noteInput: {
    backgroundColor: P.slate50,
    borderWidth: 1,
    borderColor: P.slate300,
    borderRadius: RADIUS.sm,
    padding: 10,
    fontSize: 13,
    color: P.slate900,
    minHeight: 60,
    textAlignVertical: 'top',
    marginBottom: 12,
  },
  submitBtn: {
    backgroundColor: P.blue700,
    borderRadius: RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: { color: P.white, fontSize: 13, fontWeight: '800' },
  emptyText: { fontSize: 13, color: P.slate500 },
  logItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: P.slate100,
  },
  logHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  logUser: { fontSize: 13, fontWeight: '700', color: P.slate900 },
  logTime: { fontSize: 12, color: P.slate500 },
  logBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  logWater: { fontSize: 12, fontWeight: '700', color: P.blue700 },
  oldTag: { fontSize: 12, color: P.slate500, fontStyle: 'italic' },
  logNote: { fontSize: 12, color: P.slate700, lineHeight: 17 },
  logPhoto: { width: '100%', height: 130, borderRadius: RADIUS.sm, marginTop: 6 },
});
