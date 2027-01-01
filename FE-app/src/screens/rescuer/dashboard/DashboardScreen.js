/**
 * src/screens/rescuer/dashboard/DashboardScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Hoạt động cứu hộ — Trung tâm Hoạt động cứu hộ Thực địa (Tab 1 HOẠT ĐỘNG CỨU HỘ).
 * Tối ưu hoá cho lực lượng cứu hộ:
 *  1. Thẻ Nhiệm vụ đang thực hiện (Hero Card) đặt trên cùng với nút Dẫn đường & Xử lý.
 *  2. Nếu rảnh việc: Hiển thị trạng thái Trực chiến & Danh sách SOS cần ứng cứu gần nhất.
 *  3. Nút Báo động Khẩn cấp (Panic Alert) gửi tín hiệu cầu cứu về BCH.
 *  4. Bản tin thiên tai đưa xuống dưới cùng làm tài liệu tham khảo.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity, ActivityIndicator,
  RefreshControl, Linking,
  Modal, TextInput, Pressable, KeyboardAvoidingView, Platform,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import PermissionPromptModal from '../../../components/common/PermissionPromptModal';
import { useAuth } from '../../../context/AuthContext';
import {
  RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT,
} from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import useLiveRefresh from '../../../hooks/useLiveRefresh';
import usePendingAction from '../../../hooks/usePendingAction';
import { getOfflineQueueCount, subscribeToQueueChange } from '../../../services/bleGridService';
import {
  checkPermissionsBatch,
  isPermissionPromptInCooldown,
  markPermissionPromptCooldown,
} from '../../../services/permissionService';
import {
  formatZoneDisplayName,
  parseSosDetails,
  formatTimeAgo,
  getEmergencyTypeLabel,
  getSosVerificationMeta,
  getMissionStatusText,
} from '../../../utils/rescuerFormatters';
import Ico from '../../../components/common/Ico';
import SosInfo from '../../../components/rescuer/common/SosInfo';
import { P } from '../../../constants/palette';

const formatDisplayName = (name, desc, id) => formatZoneDisplayName(name, desc, id);

// Máy chủ chỉ nhận báo động khi đội đang di chuyển hoặc đã ở hiện trường.
const PANIC_STATUSES = ['ON_MY_WAY', 'ACTIVE'];
const QUICK_PANIC_MESSAGE = 'Đội cần chi viện gấp. Báo nhanh từ màn hình chính, chưa có mô tả chi tiết.';

const OPEN_SOS_STATUSES = ['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'];
const MAX_HOME_SOS = 4;

const DashboardScreen = ({ navigation }) => {
  const { userInfo } = useAuth();
  const dataRequest = useRef(0);
  const [zones, setZones] = useState([]);
  const [pendingSos, setPendingSos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [extraStats, setExtraStats] = useState({ completed: 0, staff: 1 });
  const [error, setError] = useState('');
  const [news, setNews] = useState([]);
  const [showNews, setShowNews] = useState(false);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const { busy: sendingPanic, run: runPanic } = usePendingAction();
  const { busy: accepting, run: runAccept } = usePendingAction();
  const [permModal, setPermModal] = useState({ visible: false, list: [] });

  useEffect(() => {
    getOfflineQueueCount().then(setOfflineQueueCount).catch(() => {});
    const unsub = subscribeToQueueChange(setOfflineQueueCount);
    return () => unsub();
  }, []);

  useEffect(() => {
    let timer = null;
    let cancelled = false;
    (async () => {
      const inCooldown = await isPermissionPromptInCooldown('dashboard_auto');
      if (inCooldown || cancelled) return;
      timer = setTimeout(async () => {
        const { results, missing } = await checkPermissionsBatch(['location', 'notifications']);
        if (!cancelled && missing.length > 0) {
          setPermModal({ visible: true, list: results });
        }
      }, 800);
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
    cancelText: 'Hủy',
    onConfirm: null,
  });
  const [declineModal, setDeclineModal] = useState({ visible: false, missionId: null });
  const [declineReason, setDeclineReason] = useState('');
  const [declining, setDeclining] = useState(false);

  const loadNews = useCallback(async isCurrent => {
    try {
      const result = await API.news.getPublished({ limit: 4 });
      if (!isCurrent()) return;
      setNews(result.results || []);
    } catch (_) {}
  }, []);
  useLiveRefresh(loadNews, 45000);

  const fetchData = useCallback(async () => {
    const requestId = ++dataRequest.current;
    try {
      const [zonesData, missionsData, resourcesData, sosData] = await Promise.all([
        API.zones.getAll(),
        API.missions.getAll({ rescuer_id: userInfo?.id }),
        API.resources.current(),
        API.sos.getAll({ signal_type: 'SOS' }).catch(() => ({ results: [] })),
      ]);
      if (requestId !== dataRequest.current) return;
      setError('');

      const rawSos = Array.isArray(sosData) ? sosData : (sosData?.results || []);
      const openSos = rawSos.filter(sos => OPEN_SOS_STATUSES.includes(sos.status));

      const rawMissions = Array.isArray(missionsData) ? missionsData : (missionsData?.results || []);
      const activeStatuses = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'];
      const myMissions = rawMissions.filter(m => activeStatuses.includes(m.status));

      const rawZones = Array.isArray(zonesData) ? zonesData : (zonesData?.results || []);
      const myZones = myMissions.map(m => {
        const matchedZone = rawZones.find(z => z.id === m.zone);
        const assignedSos = openSos.filter(sos => sos.assigned_mission === m.id);
        const directSos = m.zone ? null : assignedSos[0];
        return {
          ...matchedZone,
          id: m.zone || m.id,
          name: m.zone_name || 'Ca cứu hộ SOS đơn lẻ',
          description: matchedZone?.description || directSos?.address || directSos?.note || 'Hiện trường ngoài vùng tập trung',
          severity: matchedZone?.severity || 'HIGH',
          _mission: m,
          _isDirect: !m.zone,
          _openSos: assignedSos,
        };
      });

      setZones(myZones);

      const completedCount = rawMissions.filter(m => m.status === 'COMPLETED').length;
      const totalStaff = resourcesData?.resource?.number_staff || 1;
      setExtraStats({ completed: completedCount, staff: totalStaff });

      // Trang chính chỉ hiện SOS đơn lẻ; SOS thuộc vùng xem ở tab Khu vực.
      setPendingSos(openSos.filter(sos =>
        (!sos.assigned_mission || sos.mission_status === 'PENDING_ACCEPTANCE') &&
        !sos.zone &&
        sos.verification_status !== 'INCORRECT'));

    } catch (err) {
      if (requestId === dataRequest.current) {
        setError(err.message || 'Không thể tải dữ liệu nhiệm vụ.');
      }
    } finally {
      if (requestId === dataRequest.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userInfo?.id]);

  useFocusEffect(useCallback(() => {
    fetchData();
    return () => { dataRequest.current += 1; };
  }, [fetchData]));

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  // Báo động chi viện: chỉ báo thành công khi máy chủ đã nhận.
  const closeModal = () => setModalConfig(prev => ({ ...prev, visible: false }));

  const openMission = (mission) => navigation.navigate('MissionsTab', {
    screen: 'ActiveMissionScreen',
    params: { missionId: mission.id },
  });

  const sendPanic = (mission) => runPanic(async () => {
    try {
      await API.missions.action(mission.id, 'needs_help', { message: QUICK_PANIC_MESSAGE });
      setModalConfig({
        visible: true,
        type: 'success',
        title: 'Đã gửi báo động',
        message: 'Ban Chỉ Huy đã nhận yêu cầu chi viện của đội. Hãy giữ an toàn và giữ liên lạc.',
        confirmText: 'Đóng',
        onConfirm: closeModal,
      });
    } catch (err) {
      setModalConfig({
        visible: true,
        type: 'danger',
        title: 'Chưa gửi được báo động',
        message: `${err.status ? err.message : 'Không kết nối được máy chủ, chưa chắc Ban Chỉ Huy đã nhận.'}\n\nNếu nguy hiểm, hãy gọi 114 ngay.`,
        confirmText: 'Gọi 114',
        cancelText: 'Đóng',
        onConfirm: () => {
          closeModal();
          Linking.openURL('tel:114').catch(() => {});
        },
      });
    }
    await fetchData();
  });

  const handlePanicHelp = (zone) => {
    setModalConfig({
      visible: true,
      type: 'danger',
      title: 'Báo động cần chi viện?',
      message: `Gửi ngay yêu cầu chi viện khẩn cấp về Ban Chỉ Huy cho nhiệm vụ "${formatDisplayName(zone.name, zone.description, zone.id)}".`,
      confirmText: 'Gửi báo động',
      cancelText: 'Hủy',
      onConfirm: () => {
        closeModal();
        sendPanic(zone._mission);
      },
    });
  };

  // Nhận một SOS đơn lẻ: máy chủ tạo nhiệm vụ mới và kiểm tra đội còn rảnh, đã cập nhật khả năng hỗ trợ.
  const acceptSos = (sos) => runAccept(async () => {
    try {
      const mission = await API.missions.create({ sos_ids: [sos.id], role: 'Đội Cứu hộ' });
      openMission(mission);
    } catch (err) {
      const needsResources = /nguồn lực/i.test(err.message || '');
      setModalConfig({
        visible: true,
        type: needsResources ? 'confirm' : 'error',
        title: 'Chưa nhận được SOS',
        message: err.message || 'Không kết nối được máy chủ. Vui lòng thử lại.',
        confirmText: needsResources ? 'Khai báo' : 'Đã hiểu',
        cancelText: 'Để sau',
        onConfirm: () => {
          closeModal();
          if (needsResources) navigation.navigate('ResourceDeclareScreen');
        },
      });
      await fetchData();
    }
  });

  const confirmAcceptSos = (sos, address) => {
    setModalConfig({
      visible: true,
      type: 'confirm',
      title: 'Tiếp nhận SOS này?',
      message: `${getEmergencyTypeLabel(sos.emergency_type)}, ${sos.people_count || 1} người.\n${address}\n\nNgười gửi sẽ được báo là đội của bạn đã nhận.`,
      confirmText: 'Tiếp nhận',
      cancelText: 'Để sau',
      onConfirm: () => {
        closeModal();
        acceptSos(sos);
      },
    });
  };

  const panicZone = zones.find(zone => PANIC_STATUSES.includes(zone._mission?.status));
  const waitingHelpZone = zones.find(zone => zone._mission?.status === 'NEEDS_HELP');
  const topActiveMission = zones[0];
  const standaloneSos = topActiveMission
    ? zones.filter(zone => zone._isDirect).flatMap(zone => zone._openSos)
    : pendingSos;
  const visibleSos = standaloneSos.slice(0, MAX_HOME_SOS);

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, readableContent]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} color={RCOLORS.action} />
        }
      >
        {loading && !refreshing ? (
          <View style={styles.centerLoading}>
            <ActivityIndicator size="large" color={RCOLORS.action} />
            <Text style={styles.loadingText}>Đang cập nhật tình hình...</Text>
          </View>
        ) : (
          <>
            {/* ─── 1. HERO CARD: NHIỆM VỤ ĐANG PHỤ TRÁCH HOẶC TRỰC CHIẾN ─── */}
            {topActiveMission ? (
              <View style={styles.heroMissionCard}>
                <View style={styles.heroHeader}>
                  <View style={styles.heroBadge}>
                    <View style={styles.pulseDot} />
                    <Text style={styles.heroBadgeText}>
                      {getMissionStatusText(topActiveMission._mission?.status)}
                    </Text>
                  </View>
                  <View style={styles.heroMetaRight}>
                    <MaterialCommunityIcons name="alert-circle-outline" size={14} color={P.slate500} />
                    <Text style={styles.heroTimeLabel}>
                      {topActiveMission._openSos.length} SOS còn mở
                    </Text>
                  </View>
                </View>

                <Text style={styles.heroTitle} numberOfLines={2}>
                  {formatDisplayName(topActiveMission.name, topActiveMission.description, topActiveMission.id)}
                </Text>
                <View style={styles.heroDescRow}>
                  <MaterialCommunityIcons name="map-marker-outline" size={16} color={RCOLORS.textSecondary} />
                  <Text style={styles.heroDesc} numberOfLines={2}>
                    {topActiveMission.description}
                  </Text>
                </View>

                <View style={styles.heroDivider} />

                {/* Các nút hành động chính */}
                <View style={styles.heroActionsRow}>
                  {topActiveMission._mission?.status === 'PENDING_ACCEPTANCE' ? (
                    <>
                      <TouchableOpacity
                        style={styles.heroBtnPrimary}
                        onPress={() => navigation.navigate('MissionsTab', {
                          screen: 'ActiveMissionScreen',
                          params: {
                            missionId: topActiveMission._mission?.id,
                            zoneId: topActiveMission._isDirect ? null : topActiveMission.id,
                            zoneName: topActiveMission.name,
                          }
                        })}
                        activeOpacity={0.85}
                      >
                        <MaterialCommunityIcons name="file-document-outline" size={20} color={P.white} />
                        <Text style={styles.heroBtnPrimaryText}>Chi tiết NV</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.heroBtnDanger}
                        disabled={declining}
                        onPress={() => {
                          setDeclineReason('');
                          setDeclineModal({ visible: true, missionId: topActiveMission._mission?.id });
                        }}
                        activeOpacity={0.85}
                      >
                        <MaterialCommunityIcons name="close-circle-outline" size={20} color={P.red700} />
                        <Text style={styles.heroBtnDangerText}>Hủy nhiệm vụ</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      <TouchableOpacity
                        style={styles.heroBtnPrimary}
                        onPress={() => navigation.navigate('MissionsTab', {
                          screen: 'ActiveMissionScreen',
                          params: {
                            missionId: topActiveMission._mission?.id,
                            zoneId: topActiveMission._isDirect ? null : topActiveMission.id,
                            zoneName: topActiveMission.name,
                          }
                        })}
                        activeOpacity={0.85}
                      >
                        <MaterialCommunityIcons name="shield-check" size={20} color={P.white} />
                        <Text style={styles.heroBtnPrimaryText}>Vào nhiệm vụ</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.heroBtnSecondary}
                        onPress={() => navigation.navigate('MapTab', {
                          screen: 'MissionNavScreen',
                          params: {
                            // Nhiệm vụ SOS trực tiếp không có tọa độ vùng nên dẫn tới điểm SOS đầu tiên.
                            targetLat: topActiveMission.location_lat ?? topActiveMission._openSos[0]?.location_lat,
                            targetLng: topActiveMission.location_lng ?? topActiveMission._openSos[0]?.location_lng,
                            zoneName: topActiveMission.name,
                          }
                        })}
                        activeOpacity={0.85}
                      >
                        <MaterialCommunityIcons name="navigation-variant" size={20} color={RCOLORS.action} />
                        <Text style={styles.heroBtnSecondaryText}>Dẫn đường</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </View>
            ) : (
              <View style={styles.standbyCard}>
                <View style={styles.standbyHeader}>
                  <View style={styles.standbyDot} />
                  <Text style={styles.standbyTitle}>Sẵn sàng hỗ trợ · Sẵn sàng nhận nhiệm vụ</Text>
                </View>
                <Text style={styles.standbyDesc}>
                  Bạn chưa được chỉ định nhiệm vụ mới. SOS đơn lẻ hiện ngay bên dưới, SOS theo vùng xem ở tab Khu vực.
                </Text>
              </View>
            )}

            {/* Nếu có thêm các nhiệm vụ khác đang phụ trách */}
            {zones.length > 1 && (
              <View style={styles.additionalMissionsBox}>
                <Text style={styles.subSectionTitle}>Ca cứu hộ khác đang phụ trách ({zones.length - 1})</Text>
                {zones.slice(1).map(zone => (
                  <TouchableOpacity
                    key={zone.id}
                    style={styles.compactMissionRow}
                    onPress={() => navigation.navigate('MissionsTab', {
                      screen: 'ActiveMissionScreen',
                      params: { missionId: zone._mission?.id, zoneName: zone.name }
                    })}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.compactMissionTitle}>{zone.name}</Text>
                      <Text style={styles.compactMissionSub}>{getMissionStatusText(zone._mission?.status)}</Text>
                    </View>
                    <MaterialCommunityIcons name="chevron-right" size={22} color={P.slate500} />
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* ─── HOẠT ĐỘNG CỨU HỘ NGOẠI TUYẾN BLE (RADAR SONAR) ─── */}
            <TouchableOpacity
              style={styles.bleTacticalCard}
              onPress={() => navigation.navigate('RescuerOfflineScreen')}
              activeOpacity={0.88}
            >
              <View style={styles.bleTacticalIconWrap}>
                <MaterialCommunityIcons name="radar" size={28} color={P.sky400} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={styles.bleTacticalTitle}>Radar Bluetooth</Text>
                  {offlineQueueCount > 0 && (
                    <View style={[styles.bleLiveBadge, { backgroundColor: P.amber600 }]}>
                      <Text style={styles.bleLiveText}>{offlineQueueCount} chờ gửi</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.bleTacticalSub}>
                  Tìm người đang bật phao ở gần khi không có mạng.
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={22} color={P.sky400} />
            </TouchableOpacity>

            {/* ─── 2. DANH SÁCH SOS CÒN MỞ ─── */}
            {visibleSos.length > 0 && (
              <View style={styles.sectionContainer}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>
                    {topActiveMission ? 'SOS đơn lẻ đang phụ trách' : 'SOS đơn lẻ đang chờ'}
                  </Text>
                  <Text style={styles.sosCount}>{standaloneSos.length} ca</Text>
                </View>

                {visibleSos.map(sos => {
                  const parsed = parseSosDetails(sos);
                  return (
                    <View key={sos.id} style={styles.sosCard}>
                      <SosInfo
                        title={getEmergencyTypeLabel(sos.emergency_type)}
                        people={sos.people_count}
                        meta={[formatTimeAgo(sos.created_at), getSosVerificationMeta(sos.verification_status).label]}
                        address={parsed.address}
                        note={parsed.cleanNote}
                        noteLines={2}
                        warning={sos.fake_sos_warning}
                      />

                      <View style={styles.sosActionRow}>
                        {!!sos.location_lat && !!sos.location_lng && (
                          <TouchableOpacity
                            style={styles.sosQuickBtn}
                            onPress={() => navigation.navigate('MapTab', {
                              screen: 'MissionNavScreen',
                              params: {
                                targetLat: parseFloat(sos.location_lat),
                                targetLng: parseFloat(sos.location_lng),
                                zoneName: parsed.address,
                              },
                            })}
                            activeOpacity={0.8}
                          >
                            <MaterialCommunityIcons name="navigation-variant" size={18} color={P.slate900} />
                            <Text style={styles.sosQuickText}>Dẫn đường</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={[styles.sosAcceptBtn, accepting && { opacity: 0.6 }]}
                          disabled={accepting}
                          onPress={() => (sos.assigned_mission
                            ? openMission({ id: sos.assigned_mission })
                            : confirmAcceptSos(sos, parsed.address))}
                        >
                          <Text style={styles.sosAcceptText}>
                            {sos.assigned_mission ? 'Xem nhiệm vụ' : 'Tiếp nhận'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
                {standaloneSos.length > visibleSos.length && (
                  <TouchableOpacity
                    style={styles.sosMore}
                    onPress={() => navigation.navigate('MapTab', { screen: 'RescuerMapScreen' })}
                  >
                    <Text style={styles.sosMoreText}>
                      Còn {standaloneSos.length - visibleSos.length} ca khác, xem trên bản đồ
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* ─── 3. THỐNG KÊ & CHỈ SỐ NHANH ─── */}
            <View style={styles.statsRow}>
              <TouchableOpacity
                style={[styles.statCard, styles.statCardLeft]}
                onPress={() => navigation.navigate('MissionHistoryScreen')}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Xem lịch sử nhiệm vụ"
              >
                <View style={styles.statTopRow}>
                  <Text style={styles.statLabel}>Ca đã hoàn thành</Text>
                  <View style={[styles.statIconPill, { backgroundColor: P.green100 }]}>
                    <MaterialCommunityIcons name="check-decagram" size={16} color={P.green600} />
                  </View>
                </View>
                <Text style={styles.statValue}>{extraStats.completed}</Text>
                <Text style={[styles.statSub, { color: RCOLORS.action }]}>Xem lịch sử ›</Text>
              </TouchableOpacity>

              <View style={[styles.statCard, styles.statCardRight]}>
                <View style={styles.statTopRow}>
                  <Text style={styles.statLabel}>Quân số nhóm</Text>
                  <View style={[styles.statIconPill, { backgroundColor: P.blue50 }]}>
                    <MaterialCommunityIcons name="account-group" size={16} color={P.blue700} />
                  </View>
                </View>
                <Text style={styles.statValue}>{extraStats.staff}</Text>
                <Text style={styles.statSub}>Thành viên sẵn sàng hỗ trợ</Text>
              </View>
            </View>

            {/* ─── 4. CẬP NHẬT KHẢ NĂNG HỖ TRỢ ─── */}
            <TouchableOpacity
              style={styles.resourceRow}
              onPress={() => navigation.navigate('ResourceDeclareScreen')}
              activeOpacity={0.8}
            >
              <View style={styles.resourceIcon}>
                <MaterialCommunityIcons name="package-variant-closed" size={24} color={P.green600} />
              </View>
              <Text style={styles.resourceLabel}>Cập nhật khả năng hỗ trợ</Text>
              <MaterialCommunityIcons name="chevron-right" size={22} color={P.slate500} />
            </TouchableOpacity>

            {/* ─── 5. NÚT BÁO ĐỘNG KHẨN CẤP (FIELD PANIC BUTTON) ─── */}
            {waitingHelpZone && (
              <TouchableOpacity
                style={styles.panicSentCard}
                onPress={() => openMission(waitingHelpZone._mission)}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons name="alert-octagon" size={24} color={RCOLORS.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.panicSentTitle}>Đã báo động, đang chờ chi viện</Text>
                  <Text style={styles.panicSentSub}>Chạm để mở nhiệm vụ</Text>
                </View>
                <MaterialCommunityIcons name="chevron-right" size={22} color={RCOLORS.primary} />
              </TouchableOpacity>
            )}

            {panicZone && (
              <TouchableOpacity
                style={[styles.panicButton, sendingPanic && { opacity: 0.7 }]}
                onPress={() => handlePanicHelp(panicZone)}
                disabled={sendingPanic}
                activeOpacity={0.85}
              >
                <View style={styles.panicIconBox}>
                  <MaterialCommunityIcons name="alert-octagon" size={28} color={P.white} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.panicTitle}>
                    {sendingPanic ? 'Đang gửi báo động...' : 'Báo động cần chi viện khẩn cấp'}
                  </Text>
                  <Text style={styles.panicSub}>Gửi yêu cầu chi viện về Ban Chỉ Huy</Text>
                </View>
                {sendingPanic
                  ? <ActivityIndicator color={P.white} />
                  : <MaterialCommunityIcons name="chevron-right" size={24} color="rgba(255,255,255,0.7)" />}
              </TouchableOpacity>
            )}

            {/* ─── 6. BẢN TIN THIÊN TAI THAM KHẢO (ĐƯA XUỐNG ĐÁY) ─── */}
            {news.length > 0 && (
              <View style={styles.newsCollapseBox}>
                <TouchableOpacity
                  style={styles.newsCollapseHeader}
                  onPress={() => setShowNews(v => !v)}
                  activeOpacity={0.8}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <MaterialCommunityIcons name="newspaper-variant-outline" size={20} color={P.slate500} />
                    <Text style={styles.newsCollapseTitle}>Bản tin thiên tai tham khảo ({news.length})</Text>
                  </View>
                  <MaterialCommunityIcons
                    name={showNews ? "chevron-up" : "chevron-down"}
                    size={22}
                    color={P.slate500}
                  />
                </TouchableOpacity>

                {showNews && (
                  <View style={styles.newsList}>
                    {news.map(item => (
                        <TouchableOpacity
                          key={item.id}
                          onPress={() => navigation.navigate('NewsDetail', { newsId: item.id })}
                          style={styles.newsItem}
                          activeOpacity={0.7}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                            <View style={styles.newsBadge}>
                              <Text style={styles.newsBadgeText}>{item.source_platform || 'Tin tức'}</Text>
                            </View>
                            <Text style={styles.newsLocationText}><Ico name="map-marker-outline" /> {item.location || 'Toàn quốc'}</Text>
                          </View>
                          <Text style={styles.newsItemTitle} numberOfLines={2}>{item.title}</Text>
                        </TouchableOpacity>
                      ))}
                  </View>
                )}
              </View>
            )}

            {!!error && (
              <TouchableOpacity style={styles.errorCard} onPress={fetchData}>
                <Text style={styles.errorText}>{error}</Text>
                <Text style={styles.retryText}>Chạm để thử lại</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmText={modalConfig.confirmText}
        cancelText={modalConfig.cancelText}
        onConfirm={modalConfig.onConfirm}
        onCancel={() => setModalConfig(prev => ({ ...prev, visible: false }))}
      />

      <Modal
        visible={declineModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setDeclineModal({ visible: false, missionId: null })}
      >
        <KeyboardAvoidingView style={styles.declineBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.declineCenter}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setDeclineModal({ visible: false, missionId: null })}
            />
            <View style={styles.declineCard}>
              <Text style={styles.declineTitle}>Hủy nhiệm vụ đang chờ</Text>
              <Text style={styles.declineSub}>Nhập lý do hủy nếu cần (tùy chọn):</Text>
              <TextInput
                style={styles.declineInput}
                value={declineReason}
                onChangeText={setDeclineReason}
                placeholder="Lý do hủy (tùy chọn)..."
                placeholderTextColor={P.slate400}
                multiline
              />
              <View style={styles.declineActions}>
                <TouchableOpacity
                  style={styles.declineCancelBtn}
                  disabled={declining}
                  onPress={() => setDeclineModal({ visible: false, missionId: null })}
                >
                  <Text style={styles.declineCancelText}>Đóng</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.declineConfirmBtn, declining && { opacity: 0.6 }]}
                  disabled={declining}
                  onPress={async () => {
                    if (!declineModal.missionId || declining) return;
                    setDeclining(true);
                    try {
                      const payload = declineReason.trim() ? { message: declineReason.trim() } : {};
                      await API.missions.action(declineModal.missionId, 'decline', payload);
                      setDeclineModal({ visible: false, missionId: null });
                      setDeclineReason('');
                      await fetchData();
                    } catch (err) {
                      setDeclineModal({ visible: false, missionId: null });
                      setModalConfig({
                        visible: true,
                        type: 'error',
                        title: 'Không thể hủy nhiệm vụ',
                        message: err?.message || 'Vui lòng thử lại sau.',
                        confirmText: 'Đóng',
                        cancelText: '',
                        onConfirm: () => setModalConfig(prev => ({ ...prev, visible: false })),
                      });
                    } finally {
                      setDeclining(false);
                    }
                  }}
                >
                  <Text style={styles.declineConfirmText}>{declining ? 'Đang hủy...' : 'Xác nhận hủy'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <PermissionPromptModal
        visible={permModal.visible}
        theme="light"
        title="Sẵn sàng nhận nhiệm vụ"
        subtitle="Cấp quyền Vị trí và Thông báo để nhận điều phối nhiệm vụ mới và dẫn đường GPS:"
        permissions={permModal.list}
        onUpdatePermissions={(list) => setPermModal((p) => ({ ...p, list }))}
        onDismissLater={() => markPermissionPromptCooldown('dashboard_auto')}
        onClose={() => setPermModal((p) => ({ ...p, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  scroll: { flex: 1 },
  centerLoading: { flex: 1, justifyContent: 'center', alignItems: 'center', marginTop: 120, gap: 12 },
  loadingText: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, fontWeight: '500' },
  content: { padding: RLAYOUT.screenPadding, paddingBottom: 40, gap: RSPACING.md },

  // Hero Active Mission
  heroMissionCard: {
    backgroundColor: P.white,
    borderRadius: 16,
    padding: 18,
    borderLeftWidth: 5,
    borderLeftColor: RCOLORS.primary,
    ...RSHADOWS.card,
    gap: 10,
  },
  heroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: RCOLORS.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RRADIUS.full,
    gap: 6,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: RCOLORS.primary,
  },
  heroBadgeText: {
    color: RCOLORS.primary,
    fontSize: 12,
    fontWeight: '800',
  },
  heroTimeLabel: {
    fontSize: 12,
    color: P.slate500,
    fontWeight: '600',
  },
  heroMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  heroTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: RCOLORS.textPrimary,
    lineHeight: 24,
  },
  heroDescRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  heroDesc: {
    flex: 1,
    fontSize: 14,
    color: RCOLORS.textSecondary,
    lineHeight: 20,
  },
  heroDivider: {
    height: 1,
    backgroundColor: P.slate200,
    marginVertical: 4,
  },
  heroActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  heroBtnPrimary: {
    flexGrow: 1,
    flexBasis: 132,
    backgroundColor: RCOLORS.action,
    borderRadius: 10,
    minHeight: 48,
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  heroBtnPrimaryText: {
    flexShrink: 1,
    color: P.white,
    fontWeight: '700',
    fontSize: 14,
  },
  heroBtnSecondary: {
    flexGrow: 1,
    flexBasis: 132,
    backgroundColor: P.blue50,
    borderWidth: 1,
    borderColor: P.blue200,
    borderRadius: 10,
    minHeight: 48,
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroBtnSecondaryText: {
    flexShrink: 1,
    color: RCOLORS.action,
    fontWeight: '700',
    fontSize: 14,
  },
  heroBtnDanger: {
    flexGrow: 1,
    flexBasis: 132,
    backgroundColor: P.red50,
    borderWidth: 1,
    borderColor: P.red300,
    borderRadius: 10,
    minHeight: 48,
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroBtnDangerText: {
    flexShrink: 1,
    color: P.red700,
    fontWeight: '700',
    fontSize: 14,
  },
  declineBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)' },
  declineCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  declineCard: { width: '100%', maxWidth: 400, backgroundColor: P.white, borderRadius: 16, padding: 18, gap: 12 },
  declineTitle: { fontSize: 17, fontWeight: '800', color: P.slate900 },
  declineSub: { fontSize: 13, color: P.slate600 },
  declineInput: {
    height: 96,
    borderWidth: 1,
    borderColor: P.slate300,
    borderRadius: 10,
    padding: 12,
    textAlignVertical: 'top',
    fontSize: 14,
    color: P.slate900,
  },
  declineActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  declineCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: P.slate100 },
  declineCancelText: { fontSize: 13, fontWeight: '700', color: P.slate700 },
  declineConfirmBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8, backgroundColor: P.red700 },
  declineConfirmText: { fontSize: 13, fontWeight: '800', color: P.white },

  // Standby Ready Card
  standbyCard: {
    backgroundColor: P.white,
    borderRadius: 16,
    padding: 18,
    borderLeftWidth: 5,
    borderLeftColor: P.green600,
    ...RSHADOWS.card,
    gap: 8,
  },
  standbyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  standbyDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: P.green600,
  },
  standbyTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: P.green600,
  },
  standbyDesc: {
    fontSize: 13,
    color: RCOLORS.textSecondary,
    lineHeight: 19,
  },

  // Additional Missions
  additionalMissionsBox: {
    backgroundColor: P.white,
    borderRadius: 14,
    padding: 14,
    gap: 8,
    ...RSHADOWS.card,
  },
  subSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: P.slate700,
    marginBottom: 4,
  },
  compactMissionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: P.slate100,
  },
  compactMissionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: RCOLORS.textPrimary,
  },
  compactMissionSub: {
    fontSize: 12,
    color: P.slate500,
    marginTop: 2,
  },

  // SOS Section
  sectionContainer: {
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: RCOLORS.textPrimary,
  },
  sosCard: {
    backgroundColor: P.white,
    borderRadius: 12,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  sosCount: { fontSize: 13, color: P.slate500 },
  sosMore: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sosMoreText: { fontSize: 13, fontWeight: '600', color: RCOLORS.action },
  sosActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  sosQuickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: P.slate300,
    backgroundColor: P.white,
  },
  sosQuickText: { fontSize: 13, fontWeight: '700', color: P.slate900 },
  sosAcceptBtn: {
    flexGrow: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: RCOLORS.action,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  sosAcceptText: {
    color: P.white,
    fontSize: 12,
    fontWeight: '700',
  },

  // Stats
  statsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  statCard: {
    flex: 1,
    backgroundColor: P.white,
    borderRadius: 14,
    padding: 16,
    gap: 4,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  statTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  statIconPill: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statCardLeft: {
    borderTopWidth: 3,
    borderTopColor: RCOLORS.statusGreen,
  },
  statCardRight: {
    borderTopWidth: 3,
    borderTopColor: P.blue700,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: P.slate500,
  },
  statValue: {
    fontSize: 28,
    fontWeight: '800',
    color: RCOLORS.textPrimary,
  },
  statSub: {
    fontSize: 12,
    color: P.green600,
    fontWeight: '600',
  },

  resourceRow: {
    backgroundColor: P.white,
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    ...RSHADOWS.card,
  },
  resourceIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: P.green50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resourceLabel: { flex: 1, fontSize: 14, fontWeight: '700', color: RCOLORS.textPrimary },

  // Panic Button
  panicButton: {
    backgroundColor: RCOLORS.primary,
    borderRadius: 14,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowColor: P.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  panicSentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: P.red300,
    backgroundColor: P.red50,
  },
  panicSentTitle: { fontSize: RFONTS.sm, fontWeight: '800', color: RCOLORS.primary },
  panicSentSub: { fontSize: RFONTS.xs, color: P.red900, marginTop: 2 },
  panicIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panicTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: P.white,
  },
  panicSub: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
  },

  // Collapsible News
  newsCollapseBox: {
    backgroundColor: P.white,
    borderRadius: 14,
    padding: 14,
    ...RSHADOWS.card,
  },
  newsCollapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  newsCollapseTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: P.slate500,
  },
  newsList: {
    marginTop: 12,
    borderTopWidth: 1,
    borderTopColor: P.slate100,
    paddingTop: 8,
    gap: 8,
  },
  newsItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: P.slate100,
  },
  newsBadge: {
    backgroundColor: P.blue50,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  newsBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: P.blue700,
  },
  newsLocationText: {
    fontSize: 12,
    color: P.slate500,
  },
  newsItemTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: RCOLORS.textPrimary,
    lineHeight: 18,
  },
  newsItemMeta: {
    fontSize: 12,
    color: P.slate400,
    marginTop: 2,
  },

  errorCard: {
    backgroundColor: P.red50,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: P.red200,
  },
  errorText: { color: RCOLORS.primary, fontSize: 13 },
  retryText: { color: RCOLORS.action, fontSize: 12, fontWeight: '800', marginTop: 4 },

  bleTacticalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: P.slate900,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: P.blue700,
    marginVertical: 4,
    shadowColor: P.black,
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  bleTacticalIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(2, 132, 199, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
  },
  bleTacticalTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: P.white,
  },
  bleLiveBadge: {
    backgroundColor: P.blue700,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  bleLiveText: {
    fontSize: 12,
    fontWeight: '900',
    color: P.white,
  },
  bleTacticalSub: {
    fontSize: 12,
    color: P.slate400,
    marginTop: 3,
    lineHeight: 15,
  },
});

export default DashboardScreen;
