/**
 * src/screens/rescuer/offline/RescuerOfflineScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Radar cứu nạn ngoại tuyến BLE (Rescuer).
 *
 * Giao diện tác chiến gồm:
 * 1. Thanh điều khiển quét sóng & badge đồng bộ nhanh.
 * 2. Radar Sonar chuyên nghiệp (TacticalRadarScope): tia quét hình quạt xoay mượt,
 *    vạch chia độ la bàn, thang đo động (30m/50m/150m/Tự động), mục tiêu phân màu.
 * 3. Cụm Tab tác chiến phía dưới:
 *    - Tab "Mục tiêu": Danh sách phao cuộn ngang + Chi tiết cự ly/hướng + PING / Đã cứu.
 *    - Tab "Nhắn tin": Khung chat 2 chiều chuẩn chat app (BleQuickChatPanel).
 *    - Tab "Đồng bộ": Bồ câu đưa thư số (Store-and-Forward).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import * as Location from 'expo-location';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import PermissionPromptModal from '../../../components/common/PermissionPromptModal';
import TacticalRadarScope from '../../../components/rescuer/ble/TacticalRadarScope';
import BleQuickChatPanel from '../../../components/ble/BleQuickChatPanel';
import { useAuth } from '../../../context/AuthContext';
import { RFONTS, RSPACING, RRADIUS, RLAYOUT } from '../../../constants/rescuer/theme';
import { RESCUER_MESSAGES, compassLabel } from '../../../services/bleProtocol';
import { checkPermissionsBatch } from '../../../services/permissionService';
import {
  startRescuerScanner,
  stopRescuerScanner,
  setRescuerPosition,
  setBleTestBypass,
  getTransportInfo,
  sendRemotePing,
  sendQuickChatMessage,
  sendFreeTextChatMessage,
  getQuickChatHistory,
  subscribeToChatMessage,
  markVictimResolvedOffline,
  syncOfflineQueueToBackend,
  getOfflineQueueCount,
  getOfflineQueueItems,
  subscribeToQueueChange,
  playSonarBeep,
  triggerHaptic,
} from '../../../services/bleGridService';

const SEVERITY_META = {
  1: { label: 'Cần hỗ trợ', color: '#38BDF8' },
  2: { label: 'Ngập sâu', color: '#F59E0B' },
  3: { label: 'Nguy kịch', color: '#EF4444' },
};

const RescuerOfflineScreen = ({ navigation, route }) => {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const radarSize = Math.max(1, Math.min(width - left - right - 2 * RLAYOUT.screenPadding - 26, 286));
  const { canUseRescuerRadar, isOfflineSession } = useAuth();
  const isTestBypass = Boolean(route?.params?.testBypass);
  const effectiveCanUseRadar = canUseRescuerRadar || isTestBypass;
  const transport = getTransportInfo();

  // Trạng thái Radar & Quét sóng
  const [isScanning, setIsScanning] = useState(true);
  const [scanError, setScanError] = useState(null);
  const [discoveredSignals, setDiscoveredSignals] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [rangeMode, setRangeMode] = useState('AUTO');
  const [activeTab, setActiveTab] = useState('targets'); // 'targets' | 'chat' | 'sync'

  // Vị trí & hướng của cứu hộ
  const [hasPosition, setHasPosition] = useState(false);
  const [heading, setHeading] = useState(null);
  const headingRef = useRef(null);

  // Trạng thái đồng bộ hàng đợi
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [offlineQueueItems, setOfflineQueueItems] = useState([]);
  const [syncing, setSyncing] = useState(false);

  // Tin nhắn
  const [chatMessages, setChatMessages] = useState([]);
  const [chatChannel, setChatChannel] = useState('target'); // 'target' | 'broadcast'
  const lastBeepAt = useRef(0);

  // Modal thông báo & xin quyền
  const [permModal, setPermModal] = useState({ visible: false, list: [] });
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });
  const showModal = (type, title, message) => setModalConfig({ visible: true, type, title, message });

  // 0. Kích hoạt chế độ Test Bypass nếu vào trực tiếp từ WelcomeScreen
  useEffect(() => {
    if (!isTestBypass) return undefined;
    setBleTestBypass(true);
    return () => setBleTestBypass(false);
  }, [isTestBypass]);

  // 0b. Tự động kiểm tra quyền GPS & Bluetooth khi mở Radar
  useEffect(() => {
    if (!effectiveCanUseRadar) return undefined;
    let cancelled = false;
    (async () => {
      const keys = transport.isSimulated ? ['location'] : ['location', 'bluetooth'];
      const { results, missing } = await checkPermissionsBatch(keys);
      if (!cancelled && missing.length > 0) {
        setPermModal({ visible: true, list: results });
      }
    })();
    return () => { cancelled = true; };
  }, [effectiveCanUseRadar]);

  // Sắp xếp mục tiêu: còn sóng lên trước, mức độ cao & gần nhất lên trước
  const sortedSignals = useMemo(() => {
    return [...discoveredSignals].sort((a, b) => {
      if (Boolean(a.isStale) !== Boolean(b.isStale)) return a.isStale ? 1 : -1;
      if ((b.severity || 0) !== (a.severity || 0)) return (b.severity || 0) - (a.severity || 0);
      return (a.distanceM ?? 9999) - (b.distanceM ?? 9999);
    });
  }, [discoveredSignals]);

  const selectedSignal =
    sortedSignals.find((s) => s.sosId === selectedId) || sortedSignals[0] || null;

  const isBroadcastChat = chatChannel === 'broadcast' || !selectedSignal;

  const visibleChatMessages = useMemo(() => {
    if (isBroadcastChat) {
      return chatMessages.filter((m) => m.sosId == null);
    }
    return chatMessages.filter((m) => m.sosId === selectedSignal.sosId);
  }, [chatMessages, isBroadcastChat, selectedSignal?.sosId]);

  // 1. GPS và la bàn của máy cứu hộ
  useEffect(() => {
    let positionSub = null;
    let headingSub = null;
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted' || cancelled) return;
        positionSub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 2 },
          (loc) => {
            setRescuerPosition({ lat: loc.coords.latitude, lng: loc.coords.longitude });
            setHasPosition(true);
          }
        );
        headingSub = await Location.watchHeadingAsync((h) => {
          const value = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
          if (typeof value !== 'number' || value < 0) return;
          const previous = headingRef.current;
          const delta = previous == null ? 360 : Math.abs(((value - previous + 540) % 360) - 180);
          if (delta >= 4) {
            headingRef.current = value;
            setHeading(Math.round(value));
          }
        });
        if (cancelled) {
          positionSub.remove();
          headingSub.remove();
        }
      } catch (e) {
        // Không có GPS / la bàn: radar vẫn chạy theo cường độ sóng.
      }
    })();
    return () => {
      cancelled = true;
      if (positionSub) positionSub.remove();
      if (headingSub) headingSub.remove();
      setRescuerPosition(null);
    };
  }, []);

  // 2. Bật / tắt quét BLE
  useEffect(() => {
    if (!effectiveCanUseRadar || !isScanning) {
      stopRescuerScanner();
      return undefined;
    }
    let cancelled = false;
    setScanError(null);
    startRescuerScanner((signals) => {
      if (cancelled) return;
      setDiscoveredSignals(signals);
      const nearest = signals.find((s) => s.distanceM != null && !s.isStale);
      if (nearest && nearest.distanceM <= 30) {
        const interval = Math.min(Math.max(nearest.distanceM * 100, 500), 3000);
        if (Date.now() - lastBeepAt.current >= interval) {
          lastBeepAt.current = Date.now();
          playSonarBeep();
        }
      }
    }).catch((e) => {
      if (cancelled) return;
      setScanError(e?.message || 'Không bắt đầu quét được.');
      setIsScanning(false);
    });
    return () => {
      cancelled = true;
      stopRescuerScanner();
    };
  }, [isScanning, effectiveCanUseRadar]);

  // 3. Tin nhắn & số hồ sơ chờ đồng bộ
  useEffect(() => {
    const refreshQueue = async () => {
      setOfflineQueueCount(await getOfflineQueueCount());
      setOfflineQueueItems(await getOfflineQueueItems());
    };
    (async () => {
      setChatMessages(await getQuickChatHistory());
      await refreshQueue();
    })();
    const unsubChat = subscribeToChatMessage((msg) => {
      setChatMessages((prev) => [msg, ...prev.filter((m) => m.id !== msg.id)].slice(0, 100));
    });
    const unsubQueue = subscribeToQueueChange(() => {
      refreshQueue();
    });
    return () => {
      unsubChat();
      unsubQueue();
    };
  }, []);

  const handlePingTarget = async () => {
    if (!selectedSignal) return;
    try {
      await sendRemotePing(selectedSignal.sosId);
      showModal(
        'success',
        'Đang phát lệnh PING',
        `Lệnh PING tới phao GP-#${selectedSignal.sosId} đang được phát trong vài giây. Nếu còn trong tầm sóng, máy nạn nhân sẽ hú còi và chớp đèn flash.`
      );
    } catch (e) {
      showModal('warning', 'Chưa phát được lệnh PING', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const handleMarkResolved = async () => {
    if (!selectedSignal) return;
    const { sosId, peopleCount } = selectedSignal;
    await markVictimResolvedOffline(selectedSignal, `Đã cứu ${peopleCount} người lên ca-nô tuần tra an toàn`);
    setSelectedId(null);
    showModal(
      'success',
      'Đã ghi nhận cứu nạn an toàn',
      `Hồ sơ GP-#${sosId} (${peopleCount} người) đã lưu trên máy. Khi có mạng, hệ thống sẽ tự đồng bộ lên Bản đồ Chỉ huy.`
    );
    syncOfflineQueueToBackend();
  };

  const handleSyncToBackend = async () => {
    setSyncing(true);
    triggerHaptic('impact');
    const result = await syncOfflineQueueToBackend();
    setSyncing(false);

    if (!result.success) {
      showModal(
        'warning',
        result.offline ? 'Chưa có kết nối mạng' : 'Đồng bộ chưa thành công',
        result.offline
          ? 'Thiết bị chưa kết nối được máy chủ. Hồ sơ vẫn được giữ an toàn trên máy và sẽ tự đồng bộ sau.'
          : result.error
      );
      return;
    }
    if (result.empty) {
      showModal('info', 'Không có hồ sơ chờ', 'Mọi hồ sơ cứu nạn ngoại tuyến đã được đồng bộ.');
      return;
    }
    const notes = [];
    if (result.resolveIgnored) {
      notes.push(`${result.resolveIgnored} hồ sơ chưa được chuyển sang "đã cứu" vì tài khoản này không có quyền cứu hộ.`);
    }
    if (result.rejectedCount) notes.push(`${result.rejectedCount} gói tin hỏng đã bị loại.`);
    showModal(
      'success',
      'Đồng bộ thành công',
      [`Đã đẩy ${result.syncedCount} hồ sơ cứu nạn ngoại tuyến lên máy chủ.`, ...notes].join(' ')
    );
  };

  const handleSendRescuerChat = async (code, txCallbacks) => {
    try {
      const targetId = isBroadcastChat ? null : selectedSignal?.sosId ?? null;
      await sendQuickChatMessage('RESCUER', code, targetId, txCallbacks);
    } catch (e) {
      showModal('warning', 'Chưa gửi được tin nhắn', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const handleSendFreeText = async (text, txCallbacks) => {
    try {
      const targetId = isBroadcastChat ? null : selectedSignal?.sosId ?? null;
      await sendFreeTextChatMessage('RESCUER', text, targetId, txCallbacks);
    } catch (e) {
      showModal('warning', 'Chưa gửi được tin nhắn', e?.message || 'Không phát được tín hiệu.');
    }
  };

  if (!effectiveCanUseRadar) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <RescuerHeader dark showBack onBack={() => navigation.goBack()} title="RADAR CỨU NẠN NGOẠI TUYẾN" />
        <View style={styles.lockedContainer}>
          <MaterialCommunityIcons name="shield-lock-outline" size={56} color="#F87171" />
          <Text style={styles.lockedTitle}>Không có quyền truy cập Radar Cứu hộ</Text>
          <Text style={styles.lockedSub}>
            Chỉ tài khoản Đội cứu hộ đã được phê duyệt và còn hạn phiên đăng nhập mới được sử dụng Radar, phát lệnh PING hoặc duyệt hoàn thành cứu nạn.
          </Text>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.lockedBackBtn}>
            <Text style={styles.lockedBackText}>Quay lại</Text>
          </TouchableOpacity>
        </View>
      </ScreenSafeArea>
    );
  }

  const selectedSev = selectedSignal ? SEVERITY_META[selectedSignal.severity] || SEVERITY_META[2] : null;

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader dark showBack onBack={() => navigation.goBack()} title="RADAR CỨU NẠN NGOẠI TUYẾN" />

      <ScrollView
        contentContainerStyle={[styles.content, readableContent]}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Thanh điều khiển trạng thái quét */}
        <View style={styles.headerBanner}>
          <View style={styles.headerLeft}>
            <View style={[styles.livePulseDot, !isScanning && { backgroundColor: '#64748B' }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle} numberOfLines={1}>
                {transport.isSimulated ? 'RADAR MÔ PHỎNG QUA MẠNG' : 'RADAR BLUETOOTH BLE'}
              </Text>
              <Text style={styles.bannerSub}>
                {sortedSignals.length > 0
                  ? `Phát hiện ${sortedSignals.length} phao SOS`
                  : isScanning
                    ? 'Đang quét tín hiệu xung quanh...'
                    : 'Đã tạm dừng quét'}
                {isOfflineSession ? ' · Offline đã xác thực' : ''}
                {isTestBypass ? ' · Chế độ Test' : ''}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.scanToggleBtn, !isScanning && styles.scanToggleBtnOff]}
            onPress={() => setIsScanning((s) => !s)}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons name={isScanning ? 'radar' : 'play-circle-outline'} size={15} color="#FFF" />
            <Text style={styles.scanToggleText}>{isScanning ? 'ĐANG QUÉT' : 'TIẾP TỤC'}</Text>
          </TouchableOpacity>
        </View>

        {scanError && (
          <Text style={styles.errorNotice}>⚠️ {scanError} Nhấn "TIẾP TỤC" để thử quét lại.</Text>
        )}

        {/* 2. Mặt Radar Sonar Chuyên nghiệp */}
        <View style={styles.radarCard}>
          <TacticalRadarScope
            size={radarSize}
            isScanning={isScanning}
            signals={sortedSignals}
            selectedSosId={selectedSignal?.sosId}
            onSelectSignal={(id) => {
              setSelectedId(id);
              setActiveTab('targets');
            }}
            heading={heading}
            hasPosition={hasPosition}
            rangeMode={rangeMode}
            onChangeRangeMode={setRangeMode}
          />
        </View>

        {/* 3. Segmented Tabs điều hành */}
        <View style={styles.tabBar}>
          {[
            { key: 'targets', label: `Mục tiêu (${sortedSignals.length})`, icon: 'crosshairs-gps' },
            { key: 'chat', label: `Nhắn tin (${visibleChatMessages.length})`, icon: 'message-text-outline' },
            { key: 'sync', label: `Đồng bộ (${offlineQueueCount})`, icon: 'cloud-sync-outline' },
          ].map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabItem, active && styles.tabItemActive]}
                onPress={() => setActiveTab(tab.key)}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons
                  name={tab.icon}
                  size={15}
                  color={active ? '#FFF' : '#94A3B8'}
                />
                <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={1}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* ─── TAB 1: MỤC TIÊU & DẪN ĐƯỜNG ─── */}
        {activeTab === 'targets' && (
          <View style={styles.tabContent}>
            {sortedSignals.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.targetCarousel}
              >
                {sortedSignals.map((sig) => {
                  const isSel = selectedSignal?.sosId === sig.sosId;
                  const sev = SEVERITY_META[sig.severity] || SEVERITY_META[2];
                  return (
                    <TouchableOpacity
                      key={sig.id || sig.sosId}
                      style={[
                        styles.targetPill,
                        isSel && { borderColor: '#38BDF8', backgroundColor: 'rgba(2, 132, 199, 0.2)' },
                        sig.isStale && { opacity: 0.55 },
                      ]}
                      onPress={() => setSelectedId(sig.sosId)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.pillDot, { backgroundColor: sev.color }]} />
                      <View>
                        <Text style={styles.pillId}>GP-#{String(sig.sosId).slice(-4)}</Text>
                        <Text style={styles.pillMeta}>
                          {sig.distanceM != null ? `${sig.distanceM}m` : '—'} · {sig.peopleCount} người
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            {selectedSignal ? (
              <View style={[styles.targetCard, { borderColor: selectedSev.color }]}>
                <View style={styles.targetHeader}>
                  <View style={[styles.targetBadge, { backgroundColor: `${selectedSev.color}22` }]}>
                    <Text style={[styles.targetBadgeText, { color: selectedSev.color }]}>
                      PHAO GP-#{selectedSignal.sosId} · {selectedSev.label.toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.rssiBadge}>
                    <MaterialCommunityIcons name="signal" size={12} color="#22C55E" />
                    <Text style={styles.rssiText}>
                      {selectedSignal.smoothedRSSI != null ? `${selectedSignal.smoothedRSSI} dBm` : 'GPS'}
                    </Text>
                  </View>
                </View>

                <View style={styles.distMeterRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.distSubLabel}>
                      {selectedSignal.distanceSource === 'GPS'
                        ? 'KHOẢNG CÁCH THEO GPS'
                        : selectedSignal.distanceSource === 'RSSI'
                          ? 'ƯỚC TÍNH THEO CƯỜNG ĐỘ SÓNG'
                          : 'CHƯA XÁC ĐỊNH CỰ LY'}
                    </Text>
                    <View style={styles.distValueRow}>
                      <Text style={styles.distBigValue}>{selectedSignal.distanceM ?? '—'}</Text>
                      <Text style={styles.distUnit}>MÉT</Text>
                    </View>
                  </View>

                  <View style={styles.proximityStatus}>
                    <Text style={styles.proximityStatusText}>
                      {selectedSignal.isStale
                        ? 'MẤT SÓNG TẠM THỜI'
                        : selectedSignal.distanceM == null
                          ? 'ĐANG BẮT SÓNG'
                          : selectedSignal.distanceM <= 5
                            ? 'ĐÃ ÁP SÁT'
                            : selectedSignal.distanceM <= 15
                              ? 'RẤT GẦN'
                              : 'TRONG TẦM'}
                    </Text>
                  </View>
                </View>

                {/* Hướng & toạ độ */}
                <View style={styles.metaGrid}>
                  <View style={styles.metaBox}>
                    <MaterialCommunityIcons name="compass" size={15} color="#38BDF8" />
                    <Text style={styles.metaText}>
                      {selectedSignal.bearing != null
                        ? `Hướng ${compassLabel(selectedSignal.bearing)} (${selectedSignal.bearing}°)`
                        : 'Chưa xác định hướng'}
                    </Text>
                  </View>
                  <View style={styles.metaBox}>
                    <MaterialCommunityIcons name="clock-outline" size={15} color="#94A3B8" />
                    <Text style={styles.metaText}>Đã phát {selectedSignal.minutesActive} phút</Text>
                  </View>
                </View>

                {/* Nhân khẩu */}
                <View style={styles.demoTags}>
                  <View style={styles.demoTag}>
                    <MaterialCommunityIcons name="account-group" size={13} color="#38BDF8" />
                    <Text style={styles.demoTagText}>{selectedSignal.peopleCount} người</Text>
                  </View>
                  {selectedSignal.hasElderly && (
                    <View style={styles.demoTag}>
                      <MaterialCommunityIcons name="human-cane" size={13} color="#FBBF24" />
                      <Text style={styles.demoTagText}>Người già</Text>
                    </View>
                  )}
                  {selectedSignal.hasChildren && (
                    <View style={styles.demoTag}>
                      <MaterialCommunityIcons name="baby-face-outline" size={13} color="#FBBF24" />
                      <Text style={styles.demoTagText}>Trẻ nhỏ</Text>
                    </View>
                  )}
                  {selectedSignal.hasInjury && (
                    <View style={styles.demoTag}>
                      <MaterialCommunityIcons name="medical-bag" size={13} color="#F87171" />
                      <Text style={styles.demoTagText}>Thương tích</Text>
                    </View>
                  )}
                </View>

                <Text style={styles.gpsCoordText}>
                  {selectedSignal.hasLocation
                    ? `GPS nạn nhân: ${selectedSignal.lat.toFixed(6)}°, ${selectedSignal.lng.toFixed(6)}°`
                    : 'Máy nạn nhân chưa có GPS: dò theo cường độ sóng và dùng lệnh PING.'}
                </Text>

                {/* Nút hành động */}
                <View style={styles.actionRow}>
                  <TouchableOpacity style={styles.pingActionBtn} onPress={handlePingTarget} activeOpacity={0.85}>
                    <MaterialCommunityIcons name="bullhorn-outline" size={18} color="#FFF" />
                    <Text style={styles.actionBtnText}>PING (CÒI + FLASH)</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.resolvedActionBtn} onPress={handleMarkResolved} activeOpacity={0.85}>
                    <MaterialCommunityIcons name="check-decagram" size={18} color="#FFF" />
                    <Text style={styles.actionBtnText}>ĐÃ CỨU AN TOÀN</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.noTargetCard}>
                <MaterialCommunityIcons name="radar" size={34} color="#475569" />
                <Text style={styles.noTargetTitle}>
                  {isScanning ? 'Đang quét phao cứu sinh xung quanh...' : 'Đã tạm dừng quét'}
                </Text>
                <Text style={styles.noTargetSub}>
                  {transport.isSimulated
                    ? 'Đang chạy chế độ mô phỏng qua máy chủ (dùng để test khi không có BLE phần cứng).'
                    : 'Giữ thiết bị ở nơi thoáng, bật Bluetooth và GPS để bắt tín hiệu 0xGP.'}
                </Text>
              </View>
            )}
          </View>
        )}

        {/* ─── TAB 2: NHẮN TIN NHANH 2 CHIỀU ─── */}
        {activeTab === 'chat' && (
          <View style={styles.tabContent}>
            <View style={styles.chatChannelRow}>
              <TouchableOpacity
                style={[
                  styles.chatChannelBtn,
                  !isBroadcastChat && styles.chatChannelBtnActive,
                  !selectedSignal && styles.chatChannelBtnDisabled,
                ]}
                onPress={() => { if (selectedSignal) setChatChannel('target'); }}
                disabled={!selectedSignal}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons
                  name="account-voice"
                  size={14}
                  color={!isBroadcastChat ? '#FFF' : '#94A3B8'}
                />
                <Text
                  style={[styles.chatChannelText, !isBroadcastChat && styles.chatChannelTextActive]}
                  numberOfLines={1}
                >
                  {selectedSignal ? `Riêng GP-#${String(selectedSignal.sosId).slice(-4)}` : 'Chưa chọn phao'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.chatChannelBtn, isBroadcastChat && styles.chatChannelBtnActive]}
                onPress={() => setChatChannel('broadcast')}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons
                  name="broadcast"
                  size={14}
                  color={isBroadcastChat ? '#FFF' : '#94A3B8'}
                />
                <Text style={[styles.chatChannelText, isBroadcastChat && styles.chatChannelTextActive]}>
                  Kênh chung (Broadcast)
                </Text>
              </TouchableOpacity>
            </View>

            <BleQuickChatPanel
              role="RESCUER"
              presets={RESCUER_MESSAGES}
              messages={visibleChatMessages}
              onSend={handleSendRescuerChat}
              onSendText={handleSendFreeText}
              targetLabel={
                isBroadcastChat
                  ? 'Tất cả phao ở gần (Broadcast)'
                  : `Phao GP-#${selectedSignal.sosId}`
              }
            />
          </View>
        )}

        {/* ─── TAB 3: BỒ CÂU ĐƯA THƯ SỐ (ĐỒNG BỘ OFFLINE) ─── */}
        {activeTab === 'sync' && (
          <View style={styles.mulingCard}>
            <View style={styles.mulingHeader}>
              <View style={styles.mulingIconWrap}>
                <MaterialCommunityIcons name="database-sync" size={22} color="#38BDF8" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.mulingTitle}>BỒ CÂU ĐƯA THƯ SỐ (STORE-AND-FORWARD)</Text>
                <Text style={styles.mulingDesc}>
                  Mọi tín hiệu SOS thu được và hồ sơ đã cứu đều được lưu cục bộ trên máy. Hệ thống sẽ tự động đồng bộ ngay khi thiết bị có kết nối mạng trở lại.
                </Text>
              </View>
            </View>

            <View style={styles.queueStatRow}>
              <Text style={styles.queueStatLabel}>Hồ sơ đang chờ đẩy lên máy chủ:</Text>
              <Text style={styles.queueStatValue}>{offlineQueueCount} hồ sơ</Text>
            </View>

            {offlineQueueItems.length > 0 && (
              <View style={styles.queueList}>
                {offlineQueueItems.slice(0, 10).map((item) => (
                  <View key={item.sosId} style={styles.queueItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.queueItemTitle}>Phao GP-#{item.sosId}</Text>
                      <Text style={styles.queueItemSub}>
                        {item.heardAt ? new Date(item.heardAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : ''}
                        {item.rssi != null ? ` · ${item.rssi} dBm` : ''}
                      </Text>
                    </View>
                    <View style={[styles.queueStatusBadge, item.status === 'RESOLVED' ? styles.queueBadgeResolved : styles.queueBadgePending]}>
                      <Text style={styles.queueStatusText}>
                        {item.status === 'RESOLVED' ? 'Đã cứu' : 'Chờ cứu'}
                      </Text>
                    </View>
                  </View>
                ))}
                {offlineQueueItems.length > 10 && (
                  <Text style={styles.queueMoreText}>...và {offlineQueueItems.length - 10} hồ sơ khác</Text>
                )}
              </View>
            )}

            <TouchableOpacity
              style={styles.syncBtn}
              onPress={handleSyncToBackend}
              disabled={syncing}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name={syncing ? 'loading' : 'cloud-upload'} size={18} color="#FFF" />
              <Text style={styles.syncBtnText}>
                {syncing ? 'ĐANG ĐỒNG BỘ DỮ LIỆU...' : 'ĐỒNG BỘ NGAY LÊN MÁY CHỦ'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      <CustomModal
        visible={modalConfig.visible}
        theme="dark"
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
        onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />

      <PermissionPromptModal
        visible={permModal.visible}
        theme="dark"
        title="Cấp quyền Radar Cứu Hộ"
        subtitle="Radar cần quyền Vị trí và Bluetooth (Thiết bị ở gần) để dò tìm và định hướng phao cứu sinh ngoại tuyến:"
        permissions={permModal.list}
        onUpdatePermissions={(list) => setPermModal((p) => ({ ...p, list }))}
        onClose={() => setPermModal((p) => ({ ...p, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#070C18' },
  content: {
    padding: RLAYOUT.screenPadding,
    paddingBottom: 40,
    gap: 12,
  },
  lockedContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  lockedTitle: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '700',
    marginTop: 16,
    textAlign: 'center',
  },
  lockedSub: {
    color: '#94A3B8',
    fontSize: 14,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },
  lockedBackBtn: {
    marginTop: 20,
    backgroundColor: '#1E293B',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  lockedBackText: { color: '#38BDF8', fontWeight: '700' },

  // Header Banner
  headerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.2)',
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  livePulseDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#22C55E',
  },
  bannerTitle: {
    fontSize: 12,
    fontWeight: '900',
    color: '#F8FAFC',
    letterSpacing: 0.4,
  },
  bannerSub: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
  },
  scanToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0284C7',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 10,
  },
  scanToggleBtnOff: {
    backgroundColor: '#475569',
  },
  scanToggleText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFF',
  },
  errorNotice: {
    fontSize: 12,
    lineHeight: 17,
    color: '#FCA5A5',
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderRadius: 10,
    padding: 10,
  },

  // Radar Card
  radarCard: {
    backgroundColor: '#0B1120',
    borderRadius: 20,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(14, 165, 233, 0.22)',
  },

  // Segmented Tabs
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#111827',
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 4,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10,
  },
  tabItemActive: {
    backgroundColor: '#0284C7',
  },
  tabText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
  },
  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabContent: {
    gap: 10,
  },

  // Target Carousel
  targetCarousel: {
    gap: 8,
    paddingVertical: 2,
  },
  targetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  pillDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pillId: {
    fontSize: 12,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  pillMeta: {
    fontSize: 10,
    color: '#94A3B8',
  },

  // Target Card
  targetCard: {
    backgroundColor: '#111827',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1.5,
    gap: 10,
  },
  targetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  targetBadge: {
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 8,
  },
  targetBadgeText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  rssiBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  rssiText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4ADE80',
  },
  distMeterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#070C18',
    borderRadius: 14,
    padding: 12,
  },
  distSubLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#94A3B8',
    letterSpacing: 0.5,
  },
  distValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 2,
  },
  distBigValue: {
    fontSize: 32,
    fontWeight: '900',
    color: '#38BDF8',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  distUnit: {
    fontSize: 13,
    fontWeight: '800',
    color: '#94A3B8',
  },
  proximityStatus: {
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderWidth: 1,
    borderColor: '#38BDF8',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 99,
  },
  proximityStatusText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#7DD3FC',
  },
  metaGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  metaBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.04)',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  metaText: {
    fontSize: 11,
    color: '#E2E8F0',
    fontWeight: '600',
    flexShrink: 1,
  },
  demoTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  demoTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 8,
  },
  demoTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  gpsCoordText: {
    fontSize: 11,
    color: '#64748B',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  pingActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#DC2626',
    paddingVertical: 12,
    borderRadius: 12,
  },
  resolvedActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#16A34A',
    paddingVertical: 12,
    borderRadius: 12,
  },
  actionBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFF',
  },

  noTargetCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  noTargetTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#E2E8F0',
    textAlign: 'center',
  },
  noTargetSub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 17,
  },

  // Muling Sync Card
  mulingCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.2)',
    gap: 12,
  },
  mulingHeader: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
  },
  mulingIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mulingTitle: {
    fontSize: 12,
    fontWeight: '900',
    color: '#38BDF8',
    letterSpacing: 0.4,
  },
  mulingDesc: {
    fontSize: 11,
    color: '#94A3B8',
    lineHeight: 16,
    marginTop: 3,
  },
  queueStatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#070C18',
    padding: 12,
    borderRadius: 12,
  },
  queueStatLabel: {
    fontSize: 12,
    color: '#CBD5E1',
    fontWeight: '600',
  },
  queueStatValue: {
    fontSize: 14,
    fontWeight: '900',
    color: '#38BDF8',
  },
  syncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#2563EB',
    paddingVertical: 12,
    borderRadius: 12,
  },
  syncBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFF',
    letterSpacing: 0.4,
  },
  chatChannelRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  chatChannelBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  chatChannelBtnActive: {
    backgroundColor: '#0284C7',
    borderColor: '#38BDF8',
  },
  chatChannelBtnDisabled: {
    opacity: 0.45,
  },
  chatChannelText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
  },
  chatChannelTextActive: {
    color: '#FFF',
  },
  queueList: {
    gap: 6,
    backgroundColor: '#070C18',
    padding: 10,
    borderRadius: 12,
  },
  queueItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  queueItemTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  queueItemSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  queueStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  queueBadgeResolved: {
    backgroundColor: 'rgba(34, 197, 94, 0.2)',
  },
  queueBadgePending: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
  },
  queueStatusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  queueMoreText: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
  },
});

export default RescuerOfflineScreen;
