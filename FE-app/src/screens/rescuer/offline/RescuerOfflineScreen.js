/**
 * src/screens/rescuer/offline/RescuerOfflineScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Radar cứu nạn ngoại tuyến BLE (Rescuer).
 *
 * Giao diện hoạt động cứu hộ gồm:
 * 1. Thanh điều khiển quét sóng & badge đồng bộ nhanh.
 * 2. Radar Sonar chuyên nghiệp (TacticalRadarScope): tia quét hình quạt xoay mượt,
 *    vạch chia độ la bàn, thang đo động (30m/50m/150m/Tự động), mục tiêu phân màu.
 * 3. Cụm Tab hoạt động cứu hộ phía dưới:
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
  AppState,
  Linking,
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
import { PING_ACK, RESCUER_MESSAGES, compassLabel } from '../../../services/bleProtocol';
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
  subscribeToPingAck,
  markVictimResolvedOffline,
  syncOfflineQueueToBackend,
  getOfflineQueueCount,
  getOfflineQueueItems,
  subscribeToQueueChange,
  playSonarBeep,
  triggerHaptic,
} from '../../../services/bleGridService';
import Ico from '../../../components/common/Ico';
import {
  BEACON_SEVERITY_LABEL, addDistanceSample, beaconName, distanceTrend, formatDistance,
} from '../../../utils/beaconDisplay';
import { P } from '../../../constants/palette';
import { EMERGENCY_TYPE } from '../../../constants/symbols';
import { safeRemove } from '../../../utils/safeRemove';

const SEVERITY_META = {
  1: { label: BEACON_SEVERITY_LABEL[1], color: P.sky400, textColor: P.sky300 },
  2: { label: BEACON_SEVERITY_LABEL[2], color: P.amber600, textColor: P.amber400 },
  3: { label: BEACON_SEVERITY_LABEL[3], color: P.red600, textColor: P.red300 },
};

const PING_ACK_TIMEOUT_MS = 20000;

// Kết quả lệnh gọi còi, theo phản hồi thật từ máy nạn nhân.
const PING_RESULT = {
  waiting: { icon: 'broadcast', color: P.sky300, text: 'Đang gọi, chờ máy nạn nhân phản hồi…' },
  [PING_ACK.SIREN]: { icon: 'volume-high', color: P.green400, text: 'Máy nạn nhân đã nhận và đang hú còi. Hãy lắng nghe.' },
  [PING_ACK.MUTED]: { icon: 'volume-off', color: P.amber400, text: 'Máy nạn nhân đã nhận nhưng đang tắt tiếng còi. Hãy gọi to.' },
  [PING_ACK.COOLDOWN]: { icon: 'timer-sand', color: P.amber400, text: 'Máy nạn nhân vừa hú còi nên chưa hú lại. Thử lại sau khoảng 45 giây.' },
  timeout: { icon: 'alert-outline', color: P.amber400, text: 'Chưa thấy phản hồi. Có thể còn ngoài tầm sóng: tới gần hơn rồi gọi lại.' },
};

const RescuerOfflineScreen = ({ navigation, route }) => {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const radarSize = Math.max(1, Math.min(width - left - right - 2 * RLAYOUT.screenPadding - 26, 286));
  const { canUseRescuerRadar } = useAuth();
  const isTestBypass = Boolean(route?.params?.testBypass);
  const effectiveCanUseRadar = canUseRescuerRadar || isTestBypass;
  const transport = getTransportInfo();

  // Trạng thái Radar & Quét sóng
  const [isScanning, setIsScanning] = useState(true);
  const [scanError, setScanError] = useState(null);
  const [discoveredSignals, setDiscoveredSignals] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const lastSeenRef = useRef(new Map()); // dữ liệu cuối cùng của từng phao, để không mất phao đang chọn khi mất sóng
  const distanceHistoryRef = useRef(new Map());
  const [beepOn, setBeepOn] = useState(true);
  const beepOnRef = useRef(true);
  beepOnRef.current = beepOn;
  const [pingState, setPingState] = useState(null); // { sosId, status }
  const [rangeMode, setRangeMode] = useState('AUTO');
  const [activeTab, setActiveTab] = useState('targets'); // 'targets' | 'chat' | 'sync'

  // Vị trí & hướng của cứu hộ
  const [hasPosition, setHasPosition] = useState(false);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [heading, setHeading] = useState(null);
  const headingRef = useRef(null);

  // Trạng thái đồng bộ hàng đợi
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [offlineQueueItems, setOfflineQueueItems] = useState([]);
  const [syncing, setSyncing] = useState(false);

  // Tin nhắn
  const [chatMessages, setChatMessages] = useState([]);
  const [chatChannel, setChatChannel] = useState('target'); // 'target' | 'broadcast'
  const [unreadChat, setUnreadChat] = useState({}); // { [sosId | 'all']: số tin chưa xem }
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
    const list = discoveredSignals.map((s) => (isScanning ? s : { ...s, isStale: true }));
    // Phao đang chọn mất sóng thì vẫn giữ lại, không nhảy sang người khác.
    const lost = selectedId != null && !list.some((s) => s.sosId === selectedId) && lastSeenRef.current.get(selectedId);
    if (lost) list.push({ ...lost, isStale: true, isLost: true });
    return list.sort((a, b) => {
      if (Boolean(a.isStale) !== Boolean(b.isStale)) return a.isStale ? 1 : -1;
      if ((b.severity || 0) !== (a.severity || 0)) return (b.severity || 0) - (a.severity || 0);
      return (a.distanceM ?? 9999) - (b.distanceM ?? 9999);
    });
  }, [discoveredSignals, isScanning, selectedId]);

  // Chưa chọn thì lấy phao ưu tiên nhất, rồi GIỮ nguyên tới khi người dùng tự đổi.
  // Nếu để tự đổi theo cự ly, lệnh gọi còi hoặc tin riêng có thể tới nhầm người.
  const firstId = sortedSignals[0]?.sosId ?? null;
  useEffect(() => {
    if (selectedId == null && firstId != null) setSelectedId(firstId);
  }, [selectedId, firstId]);

  const selectedSignal = sortedSignals.find((s) => s.sosId === selectedId) || null;
  const liveCount = sortedSignals.filter((s) => !s.isStale).length;

  const isBroadcastChat = chatChannel === 'broadcast' || !selectedSignal;

  const visibleChatMessages = useMemo(() => {
    if (isBroadcastChat) {
      return chatMessages.filter((m) => m.sosId == null);
    }
    return chatMessages.filter((m) => m.sosId === selectedSignal.sosId);
  }, [chatMessages, isBroadcastChat, selectedSignal?.sosId]);

  // Tin chưa xem: tính theo từng phao, xoá khi mở đúng khung chat đó.
  const openChatKey = activeTab !== 'chat' ? null : isBroadcastChat ? 'all' : String(selectedSignal.sosId);
  const openChatKeyRef = useRef(openChatKey);
  openChatKeyRef.current = openChatKey;
  useEffect(() => {
    if (openChatKey == null) return;
    setUnreadChat((prev) => (prev[openChatKey] ? { ...prev, [openChatKey]: 0 } : prev));
  }, [openChatKey]);
  const unreadTotal = Object.values(unreadChat).reduce((sum, n) => sum + n, 0);
  const otherUnread = sortedSignals.find(
    (s) => String(s.sosId) !== openChatKey && unreadChat[String(s.sosId)] > 0
  );

  // Vừa bật GPS / cấp quyền trong Cài đặt rồi quay lại: thử lấy vị trí lại.
  const hasPositionRef = useRef(false);
  hasPositionRef.current = hasPosition;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !hasPositionRef.current) setGpsAttempt((n) => n + 1);
    });
    return () => sub.remove();
  }, []);

  // Hết giờ chờ thì báo chưa có phản hồi; kết quả cũng tự ẩn khi không còn đúng (còi chỉ hú 15 giây).
  useEffect(() => {
    if (!pingState) return undefined;
    const waiting = pingState.status === 'waiting';
    const delay = waiting ? PING_ACK_TIMEOUT_MS : pingState.status === PING_ACK.SIREN ? 15000 : 45000;
    const timer = setTimeout(
      () => setPingState((prev) => (prev !== pingState ? prev : waiting ? { ...prev, status: 'timeout' } : null)),
      delay
    );
    return () => clearTimeout(timer);
  }, [pingState]);

  // 1. GPS và la bàn của máy cứu hộ. Việc xin quyền do hộp thoại ở bước 0b lo.
  useEffect(() => {
    let positionSub = null;
    let headingSub = null;
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status !== 'granted' || cancelled) return;
        positionSub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 2 },
          (loc) => {
            setRescuerPosition({ lat: loc.coords.latitude, lng: loc.coords.longitude });
            setHasPosition(true);
          }
        );
        if (cancelled) {
          safeRemove(positionSub);
          return;
        }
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
          safeRemove(positionSub);
          safeRemove(headingSub);
        }
      } catch (e) {
        // Không có GPS / la bàn: radar vẫn chạy theo cường độ sóng.
      }
    })();
    return () => {
      cancelled = true;
      safeRemove(positionSub);
      safeRemove(headingSub);
      setRescuerPosition(null);
    };
  }, [gpsAttempt]);

  // 2. Bật / tắt quét BLE
  useEffect(() => {
    if (!effectiveCanUseRadar || !isScanning) {
      stopRescuerScanner();
      return undefined;
    }
    let cancelled = false;
    setScanError(null);
    startRescuerScanner((signals, info) => {
      if (cancelled) return;
      signals.forEach((s) => {
        lastSeenRef.current.set(s.sosId, s);
        const history = distanceHistoryRef.current;
        history.set(s.sosId, s.isStale ? [] : addDistanceSample(history.get(s.sosId), s));
      });
      setScanError(info?.fault || null);
      setDiscoveredSignals(signals);
      const nearest = signals.find((s) => s.distanceM != null && !s.isStale);
      if (nearest && nearest.distanceM <= 30) {
        const interval = Math.min(Math.max(nearest.distanceM * 100, 500), 3000);
        if (Date.now() - lastBeepAt.current >= interval) {
          lastBeepAt.current = Date.now();
          if (beepOnRef.current) playSonarBeep();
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
      const key = msg.sosId == null ? 'all' : String(msg.sosId);
      if (!msg.mine && key !== openChatKeyRef.current) {
        setUnreadChat((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
      }
    });
    const unsubPingAck = subscribeToPingAck(({ sosId, code }) => {
      setPingState((prev) => (prev?.sosId === sosId ? { sosId, status: code } : prev));
    });
    const unsubQueue = subscribeToQueueChange(() => {
      refreshQueue();
    });
    return () => {
      unsubChat();
      unsubPingAck();
      unsubQueue();
    };
  }, []);

  const handlePingTarget = async () => {
    if (!selectedSignal) return;
    const { sosId } = selectedSignal;
    setPingState({ sosId, status: 'waiting' });
    try {
      await sendRemotePing(sosId);
    } catch (e) {
      setPingState(null);
      showModal('warning', 'Chưa gọi được còi', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const handleCall = () => {
    Linking.openURL(`tel:${selectedSignal.contactPhone}`).catch(() =>
      showModal('warning', 'Không gọi được', `Hãy gọi thủ công số ${selectedSignal.contactPhone}.`)
    );
  };

  // geo: mở được bản đồ đã tải sẵn khi mất mạng; không có thì thử Google Maps trên web.
  const handleOpenMap = () => {
    const { lat, lng, sosId } = selectedSignal;
    const web = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    const url = Platform.OS === 'android'
      ? `geo:${lat},${lng}?q=${lat},${lng}(${encodeURIComponent(beaconName(sosId))})`
      : web;
    Linking.openURL(url)
      .catch(() => Linking.openURL(web))
      .catch(() => showModal('warning', 'Không mở được bản đồ', `Tọa độ của phao: ${lat.toFixed(6)}, ${lng.toFixed(6)}`));
  };

  const markResolved = async (signal) => {
    const { sosId, peopleCount } = signal;
    try {
      await markVictimResolvedOffline(signal, `Đội cứu hộ xác nhận đã cứu ${peopleCount} người`);
    } catch (e) {
      showModal('error', 'Chưa ghi nhận được', e?.message || 'Không lưu được hồ sơ cứu nạn.');
      return;
    }
    lastSeenRef.current.delete(sosId);
    setDiscoveredSignals((prev) => prev.filter((s) => s.sosId !== sosId));
    setPingState(null);
    setSelectedId(null);
    showModal(
      'success',
      'Đã ghi nhận cứu nạn an toàn',
      `${beaconName(sosId)} (${peopleCount} người) đã lưu trên máy và tự gửi lên máy chủ khi có mạng.`
    );
  };

  // Lệnh này đóng yêu cầu cứu nên phải hỏi lại, và giữ đúng phao đang chọn lúc bấm.
  const handleMarkResolved = () => {
    if (!selectedSignal) return;
    const signal = selectedSignal;
    setModalConfig({
      visible: true,
      type: 'danger',
      title: 'Xác nhận đã cứu an toàn?',
      message: `${beaconName(signal.sosId)} (${signal.peopleCount} người) sẽ biến khỏi radar. Máy nạn nhân sẽ hỏi họ đã an toàn chưa rồi mới tắt phao. Chỉ xác nhận khi đã đưa đủ người tới nơi an toàn.`,
      confirmText: 'Đã cứu đủ',
      cancelText: 'Chưa, quay lại',
      onConfirm: () => markResolved(signal),
    });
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
      notes.push(`${result.resolveIgnored} hồ sơ chưa được chuyển sang "đã cứu" vì máy chủ không nhận ra tài khoản đội. Hãy đăng xuất rồi đăng nhập lại khi có mạng, máy sẽ tự gửi tiếp.`);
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
        <RescuerHeader dark showBack onBack={() => navigation.goBack()} title="Radar Bluetooth" />
        <View style={styles.lockedContainer}>
          <MaterialCommunityIcons name="shield-lock-outline" size={56} color={P.red400} />
          <Text style={styles.lockedTitle}>Chưa dùng được Radar Bluetooth</Text>
          <Text style={styles.lockedSub}>
            Radar chỉ dành cho tài khoản đội cứu hộ đã được duyệt và còn hạn đăng nhập. Hãy đăng nhập lại khi có mạng.
          </Text>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.lockedBackBtn}>
            <Text style={styles.lockedBackText}>Quay lại</Text>
          </TouchableOpacity>
        </View>
      </ScreenSafeArea>
    );
  }

  const isPaused = !isScanning;
  const pingResult = pingState && pingState.sosId === selectedSignal?.sosId ? PING_RESULT[pingState.status] : null;
  const trend = selectedSignal && !selectedSignal.isStale
    ? distanceTrend(distanceHistoryRef.current.get(selectedSignal.sosId))
    : null;
  const selectedSev = selectedSignal ? SEVERITY_META[selectedSignal.severity] || SEVERITY_META[2] : null;

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader dark showBack onBack={() => navigation.goBack()} title="Radar Bluetooth" />

      <ScrollView
        contentContainerStyle={[styles.content, readableContent]}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Thanh điều khiển trạng thái quét */}
        <View style={styles.headerBanner}>
          <View style={styles.headerLeft}>
            <View style={[styles.livePulseDot, (isPaused || scanError) && { backgroundColor: scanError ? P.amber400 : P.slate500 }]} />
            <Text style={styles.bannerTitle}>
              {isPaused
                ? 'Đã tạm dừng quét, số liệu dưới đây là cũ'
                : scanError
                  ? 'Không quét được'
                  : liveCount > 0
                    ? `Đang bắt được ${liveCount} phao`
                    : 'Đang quét, chưa bắt được phao nào'}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.beepBtn}
            onPress={() => setBeepOn((on) => !on)}
            accessibilityRole="switch"
            accessibilityState={{ checked: beepOn }}
            accessibilityLabel="Tiếng bíp khi tới gần phao"
          >
            <MaterialCommunityIcons name={beepOn ? 'volume-high' : 'volume-off'} size={20} color={beepOn ? P.white : P.amber400} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.scanToggleBtn, !isScanning && styles.scanToggleBtnOff]}
            onPress={() => setIsScanning((s) => !s)}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons name={isScanning ? 'pause' : 'play'} size={20} color={P.white} />
            <Text style={styles.scanToggleText}>{isScanning ? 'Tạm dừng' : 'Quét tiếp'}</Text>
          </TouchableOpacity>
        </View>

        {(transport.isSimulated || isTestBypass) && (
          <Text style={styles.bannerSub}>Chế độ thử nghiệm, không phải sóng Bluetooth thật</Text>
        )}

        {scanError && (
          <Text style={styles.errorNotice}><Ico name="alert-outline" /> {scanError} {isPaused ? 'Nhấn "Quét tiếp" để thử lại.' : 'Radar sẽ tự quét lại khi hết lỗi.'}</Text>
        )}

        {/* 2. Mặt Radar Sonar Chuyên nghiệp */}
        <View style={styles.radarCard}>
          <TacticalRadarScope
            size={radarSize}
            isScanning={isScanning && !scanError}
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
            { key: 'targets', label: `Phao (${sortedSignals.length})` },
            { key: 'chat', label: unreadTotal > 0 ? `Nhắn tin (${unreadTotal})` : 'Nhắn tin', unread: unreadTotal > 0 },
            { key: 'sync', label: offlineQueueCount > 0 ? `Chờ gửi (${offlineQueueCount})` : 'Chờ gửi' },
          ].map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabItem, active && styles.tabItemActive]}
                onPress={() => setActiveTab(tab.key)}
                activeOpacity={0.8}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tab.unread ? `Nhắn tin, ${unreadTotal} tin mới` : tab.label}
              >
                <Text style={[styles.tabText, tab.unread && styles.tabTextUnread, active && styles.tabTextActive]}>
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
                        isSel && styles.targetPillSelected,
                        sig.isStale && { opacity: 0.55 },
                      ]}
                      onPress={() => setSelectedId(sig.sosId)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.pillDot, { backgroundColor: sev.color }]} />
                      <View>
                        <Text style={styles.pillId}>{beaconName(sig.sosId)}</Text>
                        <Text style={styles.pillMeta}>
                          {sig.isLost ? 'Mất sóng' : formatDistance(sig.distanceM) || 'Chưa rõ cự ly'} · {sig.peopleCount} người
                          {unreadChat[String(sig.sosId)] > 0 ? ' · Có tin mới' : ''}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            {selectedSignal ? (
              <View style={styles.targetCard}>
                <View style={styles.targetHeader}>
                  <Text style={styles.targetTitle}>
                    {beaconName(selectedSignal.sosId)} · <Text style={{ color: selectedSev.textColor }}>{selectedSev.label}</Text>
                  </Text>
                  {selectedSignal.smoothedRSSI != null && !selectedSignal.isStale && (
                    <Text style={styles.rssiText}>
                      {selectedSignal.smoothedRSSI >= -65 ? 'Sóng mạnh' : selectedSignal.smoothedRSSI >= -80 ? 'Sóng vừa' : 'Sóng yếu'}
                    </Text>
                  )}
                </View>

                <View style={styles.distMeterRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.distSubLabel}>
                      {selectedSignal.isStale
                        ? 'Cự ly đo được lần cuối'
                        : selectedSignal.distanceSource === 'GPS'
                        ? 'Khoảng cách theo GPS'
                        : selectedSignal.distanceSource === 'RSSI'
                          ? 'Ước tính theo cường độ sóng'
                          : 'Chưa xác định cự ly'}
                    </Text>
                    <Text style={styles.distBigValue}>
                      {selectedSignal.distanceM == null ? 'Chưa rõ' : `Khoảng ${formatDistance(selectedSignal.distanceM).replace(' ', '\u00A0')}`}
                    </Text>
                    {trend && (
                      <Text style={[styles.trendText, { color: trend === 'closer' ? P.green400 : P.amber400 }]}>
                        <Ico name={trend === 'closer' ? 'arrow-down' : 'arrow-up'} />{' '}
                        {trend === 'closer' ? 'Đang gần hơn' : 'Đang xa dần, thử đổi hướng'}
                      </Text>
                    )}
                  </View>

                  <View style={styles.proximityStatus}>
                    <Text style={[styles.proximityStatusText, selectedSignal.isStale && { color: P.amber400 }]}>
                      {isPaused
                        ? 'Đang tạm dừng'
                        : selectedSignal.isLost
                        ? `Mất sóng từ ${new Date(selectedSignal.lastSeen).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                        : selectedSignal.isStale
                        ? 'Mất sóng tạm thời'
                        : selectedSignal.distanceM == null
                          ? 'Đang bắt sóng'
                          : selectedSignal.distanceM <= 5
                            ? 'Đã đến sát'
                            : selectedSignal.distanceM <= 15
                              ? 'Rất gần'
                              : 'Trong tầm'}
                    </Text>
                  </View>
                </View>

                {/* Ai cần cứu, ở hướng nào */}
                <View style={styles.factList}>
                  {!!selectedSignal.contactName && <Text style={styles.factMain}>{selectedSignal.contactName}</Text>}
                  {!!EMERGENCY_TYPE[selectedSignal.need] && (
                    <Text style={styles.factMain}>Cần: {EMERGENCY_TYPE[selectedSignal.need].label}</Text>
                  )}
                  <Text style={styles.factMain}>
                    {[
                      `${selectedSignal.peopleCount} người`,
                      selectedSignal.hasElderly && 'có người cao tuổi',
                      selectedSignal.hasChildren && 'có trẻ nhỏ',
                    ].filter(Boolean).join(', ')}
                  </Text>
                  {selectedSignal.hasInjury && (
                    <Text style={[styles.factMain, { color: P.red300 }]}>Có người bị thương</Text>
                  )}
                  {!!selectedSignal.description && <Text style={styles.factMain}>{selectedSignal.description}</Text>}
                  <Text style={styles.factSub}>
                    {selectedSignal.bearing != null
                      ? `Hướng ${compassLabel(selectedSignal.bearing)}`
                      : 'Chưa xác định hướng'}
                    {' · '}Đã phát {selectedSignal.minutesActive} phút
                  </Text>
                </View>

                {!selectedSignal.hasLocation && (
                  <Text style={styles.noGpsText}>
                    Máy nạn nhân chưa có vị trí GPS. Hãy dò theo khoảng cách và gọi còi để nghe tiếng.
                  </Text>
                )}

                {pingResult && (
                  <View style={styles.pingResultRow} accessibilityLiveRegion="polite">
                    <MaterialCommunityIcons name={pingResult.icon} size={20} color={pingResult.color} />
                    <Text style={[styles.pingResultText, { color: pingResult.color }]}>{pingResult.text}</Text>
                  </View>
                )}

                {/* Nút hành động */}
                <View style={styles.actionColumn}>
                  <TouchableOpacity style={styles.pingActionBtn} onPress={handlePingTarget} activeOpacity={0.85}>
                    <MaterialCommunityIcons name="bullhorn-outline" size={18} color={P.white} />
                    <Text style={styles.actionBtnText}>Gọi còi và đèn</Text>
                  </TouchableOpacity>
                  {(!!selectedSignal.contactPhone || selectedSignal.hasLocation) && (
                    <View style={styles.actionRow}>
                      {!!selectedSignal.contactPhone && (
                        <TouchableOpacity style={styles.secondaryActionBtn} onPress={handleCall} accessibilityRole="button">
                          <MaterialCommunityIcons name="phone" size={18} color={P.white} />
                          <Text style={styles.actionBtnText}>Gọi điện</Text>
                        </TouchableOpacity>
                      )}
                      {selectedSignal.hasLocation && (
                        <TouchableOpacity style={styles.secondaryActionBtn} onPress={handleOpenMap} accessibilityRole="button">
                          <MaterialCommunityIcons name="map-marker-path" size={18} color={P.white} />
                          <Text style={styles.actionBtnText}>Mở bản đồ</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                  <View style={styles.actionDivider} />
                  <TouchableOpacity style={styles.resolvedActionBtn} onPress={handleMarkResolved} activeOpacity={0.85}>
                    <MaterialCommunityIcons name="check-decagram" size={18} color={P.green400} />
                    <Text style={[styles.actionBtnText, { color: P.green400 }]}>Đã cứu an toàn</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.noTargetCard}>
                <MaterialCommunityIcons name="radar" size={34} color={P.slate600} />
                <Text style={styles.noTargetTitle}>
                  {isScanning ? 'Đang tìm phao quanh đây...' : 'Đã tạm dừng quét'}
                </Text>
                <Text style={styles.noTargetSub}>
                  {transport.isSimulated
                    ? 'Chế độ thử nghiệm: cần có mạng và một máy khác đang bật phao.'
                    : 'Giữ thiết bị ở nơi thoáng, bật Bluetooth và GPS để bắt tín hiệu.'}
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
                <Text
                  style={[styles.chatChannelText, !isBroadcastChat && styles.chatChannelTextActive]}
                >
                  {selectedSignal ? beaconName(selectedSignal.sosId) : 'Chưa chọn phao'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.chatChannelBtn, isBroadcastChat && styles.chatChannelBtnActive]}
                onPress={() => setChatChannel('broadcast')}
                activeOpacity={0.8}
              >
                <Text style={[styles.chatChannelText, isBroadcastChat && styles.chatChannelTextActive]}>
                  Tất cả phao ở gần
                </Text>
              </TouchableOpacity>
            </View>

            {otherUnread && (
              <TouchableOpacity
                style={styles.otherUnreadBar}
                onPress={() => { setSelectedId(otherUnread.sosId); setChatChannel('target'); }}
                accessibilityRole="button"
              >
                <MaterialCommunityIcons name="message-badge-outline" size={20} color={P.white} />
                <Text style={styles.otherUnreadText}>
                  {beaconName(otherUnread.sosId)} có tin mới. Chạm để xem
                </Text>
              </TouchableOpacity>
            )}

            <BleQuickChatPanel
              role="RESCUER"
              presets={RESCUER_MESSAGES}
              messages={visibleChatMessages}
              onSend={handleSendRescuerChat}
              onSendText={handleSendFreeText}
              targetLabel={
                isBroadcastChat
                  ? 'Tất cả phao ở gần'
                  : beaconName(selectedSignal.sosId)
              }
            />
          </View>
        )}

        {/* ─── TAB 3: BỒ CÂU ĐƯA THƯ SỐ (ĐỒNG BỘ OFFLINE) ─── */}
        {activeTab === 'sync' && (
          <View style={styles.mulingCard}>
            <View>
              <Text style={styles.mulingTitle}>Lưu trên máy, tự gửi khi có mạng</Text>
              <Text style={styles.mulingDesc}>
                Phao dò được và người đã cứu được giữ trên máy này, tự gửi lên máy chủ khi có mạng.
              </Text>
            </View>

            <View style={styles.queueStatRow}>
              <Text style={styles.queueStatLabel}>Đang chờ gửi:</Text>
              <Text style={styles.queueStatValue}>{offlineQueueCount} hồ sơ</Text>
            </View>

            {offlineQueueItems.length > 0 && (
              <View style={styles.queueList}>
                {offlineQueueItems.slice(0, 10).map((item) => (
                  <View key={item.sosId} style={styles.queueItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.queueItemTitle}>{beaconName(item.sosId)}</Text>
                      <Text style={styles.queueItemSub}>
                        {item.heardAt ? new Date(item.heardAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : ''}
                        {item.rssi != null ? ` · Sóng ${item.rssi >= -65 ? 'mạnh' : item.rssi >= -80 ? 'vừa' : 'yếu'}` : ''}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.queueStatusText,
                        item.status === 'RESOLVED' && { color: P.green400 },
                        item.status === 'CANCELLED' && { color: P.slate300 },
                      ]}
                    >
                      {item.status === 'RESOLVED' ? 'Đã cứu' : item.status === 'CANCELLED' ? 'Đã hủy' : 'Chờ cứu'}
                    </Text>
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
              <MaterialCommunityIcons name={syncing ? 'loading' : 'cloud-upload'} size={18} color={P.white} />
              <Text style={styles.syncBtnText}>
                {syncing ? 'Đang gửi...' : 'Gửi ngay'}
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
        confirmText={modalConfig.confirmText}
        cancelText={modalConfig.cancelText}
        onConfirm={() => {
          setModalConfig((prev) => ({ ...prev, visible: false }));
          modalConfig.onConfirm?.();
        }}
        onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />

      <PermissionPromptModal
        visible={permModal.visible}
        theme="dark"
        title="Cấp quyền cho Radar Bluetooth"
        subtitle="Radar cần quyền Vị trí và Bluetooth (Thiết bị ở gần) để dò tìm phao của người cần cứu:"
        permissions={permModal.list}
        onUpdatePermissions={(list) => {
          setPermModal((p) => ({ ...p, list }));
          if (!hasPosition && list.some((p) => p.key === 'location' && p.granted)) setGpsAttempt((n) => n + 1);
        }}
        onClose={() => setPermModal((p) => ({ ...p, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: P.night },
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
    color: P.slate50,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 16,
    textAlign: 'center',
  },
  lockedSub: {
    color: P.slate400,
    fontSize: 14,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },
  lockedBackBtn: {
    marginTop: 20,
    backgroundColor: P.slate800,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  lockedBackText: { fontSize: 15, color: P.white, fontWeight: '700' },

  // Header Banner
  headerBanner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  headerLeft: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 150,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  livePulseDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: P.green600,
  },
  bannerTitle: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '700', color: P.white },
  bannerSub: { fontSize: 13, lineHeight: 18, color: P.slate300 },
  scanToggleBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: P.slate800,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  scanToggleBtnOff: { backgroundColor: P.blue700 },
  scanToggleText: { fontSize: 14, fontWeight: '700', color: P.white },
  errorNotice: { fontSize: 14, lineHeight: 20, color: P.amber400 },

  // Radar Card
  radarCard: { backgroundColor: P.slate900, borderRadius: 14, padding: 12 },

  // Segmented Tabs
  tabBar: { flexDirection: 'row', backgroundColor: P.slate900, borderRadius: 12, padding: 4, gap: 4 },
  tabItem: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderRadius: 10,
  },
  tabItemActive: {
    backgroundColor: P.blue700,
  },
  tabText: { fontSize: 14, fontWeight: '600', color: P.slate300, textAlign: 'center' },
  tabTextActive: { color: P.white, fontWeight: '700' },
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
    gap: 10,
    backgroundColor: P.slate900,
    borderWidth: 2,
    borderColor: 'transparent',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  pillDot: { width: 10, height: 10, borderRadius: 5 },
  pillId: { fontSize: 15, fontWeight: '700', color: P.white },
  pillMeta: { fontSize: 13, lineHeight: 18, color: P.slate300 },

  // Target Card
  targetCard: { backgroundColor: P.slate900, borderRadius: 14, padding: 16, gap: 14 },
  targetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rssiText: { fontSize: 14, color: P.slate300 },
  distMeterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  distSubLabel: { fontSize: 13, lineHeight: 18, color: P.slate300 },
  distBigValue: { fontSize: 28, fontWeight: '800', color: P.white, marginTop: 2 },
  proximityStatus: { flexShrink: 1, maxWidth: '40%' },
  proximityStatusText: { fontSize: 15, fontWeight: '700', color: P.sky300, textAlign: 'right' },
  noGpsText: { fontSize: 14, lineHeight: 20, color: P.amber400 },
  trendText: { fontSize: 14, fontWeight: '700', marginTop: 4 },
  beepBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: P.slate800,
  },
  actionColumn: { gap: 10, marginTop: 2 },
  secondaryActionBtn: {
    flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, borderRadius: 12, backgroundColor: P.slate700,
  },
  actionDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.12)', marginVertical: 4 },
  pingResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pingResultText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  otherUnreadBar: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: P.blue700,
  },
  otherUnreadText: { flex: 1, fontSize: 14, fontWeight: '600', color: P.white },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  pingActionBtn: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: P.blue700,
    borderRadius: 12,
  },
  resolvedActionBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    backgroundColor: P.slate800,
  },
  actionBtnText: { fontSize: 15, fontWeight: '700', color: P.white },

  noTargetCard: { backgroundColor: P.slate900, borderRadius: 14, padding: 24, alignItems: 'center', gap: 8 },
  noTargetTitle: { fontSize: 16, fontWeight: '700', color: P.white, textAlign: 'center' },
  noTargetSub: { fontSize: 14, color: P.slate300, textAlign: 'center', lineHeight: 20 },

  // Muling Sync Card
  mulingCard: { backgroundColor: P.slate900, borderRadius: 14, padding: 16, gap: 14 },
  mulingTitle: { fontSize: 16, fontWeight: '700', color: P.white },
  mulingDesc: { fontSize: 14, color: P.slate300, lineHeight: 20, marginTop: 3 },
  queueStatRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  queueStatLabel: { fontSize: 15, color: P.slate200 },
  queueStatValue: { fontSize: 16, fontWeight: '700', color: P.white },
  syncBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: P.blue700,
    borderRadius: 12,
  },
  syncBtnText: { fontSize: 15, fontWeight: '700', color: P.white },
  chatChannelRow: { flexDirection: 'row', gap: 8 },
  chatChannelBtn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: P.slate900,
  },
  chatChannelBtnActive: { backgroundColor: P.blue700 },
  chatChannelBtnDisabled: {
    opacity: 0.45,
  },
  chatChannelText: { fontSize: 14, fontWeight: '600', color: P.slate300, textAlign: 'center' },
  chatChannelTextActive: {
    color: P.white,
  },
  queueList: { gap: 2 },
  queueItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: P.slate700,
  },
  queueItemTitle: { fontSize: 15, fontWeight: '600', color: P.white },
  queueItemSub: { fontSize: 13, color: P.slate300, marginTop: 2 },
  queueStatusText: { fontSize: 14, fontWeight: '600', color: P.amber400 },
  queueMoreText: { fontSize: 13, color: P.slate300, textAlign: 'center', marginTop: 4 },
  tabTextUnread: { color: P.amber400 },
  targetPillSelected: { borderColor: P.sky400 },
  targetTitle: { flex: 1, fontSize: 16, fontWeight: '700', color: P.white },
  factList: { gap: 3 },
  factMain: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: P.white },
  factSub: { fontSize: 14, lineHeight: 20, color: P.slate300 },
});

export default RescuerOfflineScreen;
