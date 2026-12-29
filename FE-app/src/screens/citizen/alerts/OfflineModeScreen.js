/**
 * src/screens/citizen/alerts/OfflineModeScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Phao Cứu Sinh Ngoại Tuyến Bluetooth (giao thức 0xGP v2).
 *
 * Chức năng:
 * 1. Trạng thái GPS / Bluetooth / đèn flash: một dòng khi ổn, mục nào lỗi mới hiện riêng.
 * 2. Thiết lập nhân khẩu & mức độ nguy cấp dễ bấm bằng 1 tay.
 * 3. Phát gói SOS 20 bytes bằng BLE Advertising với hiệu ứng sóng sonar trực quan.
 * 4. Nghe lệnh PING của cứu hộ: hú còi và chớp đèn flash (có nút tắt/bật âm còi).
 * 5. Nhắn tin nhanh 2 chiều chuẩn chat app với đội cứu hộ ở tầm gần.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  AppState,
  Platform,
  TextInput,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import * as Location from 'expo-location';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import CustomModal from '../../../components/common/CustomModal';
import PermissionPromptModal from '../../../components/common/PermissionPromptModal';
import StatusPillBar from '../../../components/ble/StatusPillBar';
import BleQuickChatPanel from '../../../components/ble/BleQuickChatPanel';
import BeaconPulseVisualizer from '../../../components/citizen/ble/BeaconPulseVisualizer';
import { COLORS, SPACING, LAYOUT } from '../../../constants/citizen/theme';
import { useAuth } from '../../../context/AuthContext';
import { CITIZEN_MESSAGES, INFO_DESCRIPTION_MAX_BYTES, INFO_NAME_MAX_BYTES, utf8ToBytes } from '../../../services/bleProtocol';
import { EMERGENCY_TYPE } from '../../../constants/symbols';
import { checkPermissionStatus, checkPermissionsBatch, openAppSettings, requestSinglePermission } from '../../../services/permissionService';
import {
  startCitizenBeacon,
  stopCitizenBeacon,
  restoreCitizenBeacon,
  updateCitizenConfig,
  ensureCitizenLocationWatch,
  dismissCitizenPing,
  getCitizenBeaconState,
  getTransportInfo,
  getTransportStatus,
  refreshBeaconNotification,
  subscribeToPulse,
  subscribeToBeaconChange,
  sendQuickChatMessage,
  sendFreeTextChatMessage,
  getQuickChatHistory,
  subscribeToChatMessage,
  stopAlarmSiren,
  setCitizenPingMuted,
  isCitizenPingMuted,
  setCitizenContactPhone,
  getCitizenContactPhone,
  setCitizenContactName,
  getCitizenContactName,
  triggerHaptic,
} from '../../../services/bleGridService';
import { P } from '../../../constants/palette';
import { safeRemove } from '../../../utils/safeRemove';

const PING_ALARM_MS = 15000;
const NEEDS = [
  { id: 'RESCUE', icon: 'lifebuoy' },
  { id: 'MEDICAL', icon: 'medical-bag' },
  { id: 'FOOD', icon: 'food-apple-outline' },
  { id: 'OTHER', icon: 'dots-horizontal' },
];
const fits = (text, maxBytes) => utf8ToBytes(text).length <= maxBytes; // sóng Bluetooth chỉ chở được ít chữ

const formatElapsed = (totalSec) => {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const OfflineModeScreen = ({ navigation }) => {
  const { userInfo } = useAuth();
  const transport = getTransportInfo();

  // Trạng thái GPS
  // problem: null | 'permission' (chưa cấp quyền) | 'off' (máy đang tắt định vị)
  const [gps, setGps] = useState({ lat: 0, lng: 0, accuracy: null, ready: false, problem: null });
  const [gpsAttempt, setGpsAttempt] = useState(0);

  // Cấu hình phao cứu sinh
  const [peopleCount, setPeopleCount] = useState(1);
  const [hasElderly, setHasElderly] = useState(false);
  const [hasChildren, setHasChildren] = useState(false);
  const [hasInjury, setHasInjury] = useState(false);
  const [severity, setSeverity] = useState(2);
  const [need, setNeed] = useState('RESCUE');
  const [description, setDescription] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestName, setGuestName] = useState('');

  // Trạng thái phát sóng
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [beaconId, setBeaconId] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [pingAlert, setPingAlert] = useState(() => getCitizenBeaconState().ping);
  const [fault, setFault] = useState(null); // lý do phao không phát được dù đang bật
  const [scanFault, setScanFault] = useState(null);
  const [runsInBackground, setRunsInBackground] = useState(() => getCitizenBeaconState().background);
  const [bleStatus, setBleStatus] = useState(getTransportStatus);
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [pingMuted, setPingMuted] = useState(isCitizenPingMuted());

  // Đèn flash chớp khi nhận PING
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [strobeOn, setStrobeOn] = useState(false);
  const canStrobe = Platform.OS !== 'web' && !!cameraPermission?.granted;

  // Tin nhắn soạn sẵn
  const [chatMessages, setChatMessages] = useState([]);
  const [chatFilter, setChatFilter] = useState('private'); // 'private' | 'broadcast'
  const [unreadChat, setUnreadChat] = useState({ private: 0, broadcast: 0 });
  const chatFilterRef = useRef(chatFilter);
  chatFilterRef.current = chatFilter;

  // Modal thông báo & xin quyền
  const [permModal, setPermModal] = useState({ visible: false, list: [] });
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });
  const showModal = (type, title, message) => setModalConfig({ visible: true, type, title, message });

  // 0. Tự động kiểm tra quyền cần thiết khi mở màn hình Phao BLE
  const askMissingPermissions = async (isCancelled = () => false) => {
    const keys = transport.isSimulated
      ? (Platform.OS !== 'web' ? ['location', 'camera'] : ['location'])
      : ['location', 'bluetooth', 'camera'];
    const { results, missing } = await checkPermissionsBatch(keys);
    if (!isCancelled() && missing.length > 0) {
      setPermModal({ visible: true, list: results });
    }
  };

  useEffect(() => {
    let cancelled = false;
    askMissingPermissions(() => cancelled);
    return () => { cancelled = true; };
  }, []);

  // Android 13+ chỉ hiện thông báo của phao khi được cấp quyền. Chưa cho phép thì phao vẫn phát.
  const [notifyAllowed, setNotifyAllowed] = useState(true);
  const refreshNotifyAllowed = async () => setNotifyAllowed((await checkPermissionStatus('notifications')).granted);
  const askNotifications = async () => {
    const current = await checkPermissionStatus('notifications');
    const result = current.granted ? current : await requestSinglePermission('notifications');
    setNotifyAllowed(result.granted);
    if (result.granted) refreshBeaconNotification();
    return result;
  };
  useEffect(() => {
    refreshNotifyAllowed();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refreshNotifyAllowed();
      refreshBeaconNotification();
    });
    return () => sub.remove();
  }, []);

  // Bluetooth có thể bị bật / tắt bất cứ lúc nào nên phải hỏi lại máy, không ghi cứng "sẵn sàng".
  useEffect(() => {
    const timer = setInterval(() => {
      const next = getTransportStatus();
      setBleStatus((prev) => (prev.ok === next.ok && prev.reason === next.reason ? prev : next));
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  // Vừa bật GPS / cấp quyền trong Cài đặt rồi quay lại app: thử lấy vị trí lại.
  const gpsReadyRef = useRef(false);
  gpsReadyRef.current = gps.ready;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !gpsReadyRef.current) setGpsAttempt((n) => n + 1);
    });
    return () => sub.remove();
  }, []);

  // 1. Theo dõi vị trí GPS. Chỉ đọc trạng thái quyền; việc xin quyền do hộp thoại ở bước 0 lo.
  useEffect(() => {
    let subscription = null;
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (cancelled) return;
        if (status !== 'granted') {
          setGps((g) => ({ ...g, problem: 'permission' }));
          return;
        }
        if (Platform.OS !== 'web' && !(await Location.hasServicesEnabledAsync())) {
          if (!cancelled) setGps((g) => ({ ...g, problem: 'off' }));
          return;
        }
        if (cancelled) return;
        setGps((g) => ({ ...g, problem: null }));
        ensureCitizenLocationWatch();
        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 15000, distanceInterval: 10 },
          (loc) => {
            const lat = Math.round(loc.coords.latitude * 1000000) / 1000000;
            const lng = Math.round(loc.coords.longitude * 1000000) / 1000000;
            setGps({ lat, lng, accuracy: loc.coords.accuracy ?? null, ready: true, problem: null });
          }
        );
        if (cancelled) safeRemove(subscription);
      } catch (e) {
        if (!cancelled) setGps((g) => ({ ...g, problem: 'off' }));
      }
    })();
    return () => {
      cancelled = true;
      safeRemove(subscription);
    };
  }, [gpsAttempt]);

  const fillForm = (config) => {
    if (!config) return;
    setPeopleCount(config.peopleCount);
    setHasElderly(config.hasElderly);
    setHasChildren(config.hasChildren);
    setHasInjury(config.hasInjury);
    setSeverity(config.severity);
    setNeed(config.need || 'RESCUE');
    setDescription(config.description || '');
  };

  // 2. Khôi phục phao đang bật & lịch sử chat
  useEffect(() => {
    (async () => {
      const state = await restoreCitizenBeacon();
      if (state.isActive) {
        setIsBroadcasting(true);
        setBeaconId(state.sosId);
        setElapsedSec(state.elapsedSec || 0);
        setFault(state.fault);
        setPingAlert(state.ping);
        fillForm(state.config);
      }
      setChatMessages(await getQuickChatHistory());
      const savedPhone = await getCitizenContactPhone();
      if (savedPhone) setGuestPhone(savedPhone);
      const savedName = await getCitizenContactName();
      if (savedName) setGuestName(savedName);
    })();
  }, []);

  // 4. Lắng nghe nhịp phát, trạng thái phao và tin nhắn
  useEffect(() => {
    const unsubPulse = subscribeToPulse((info) => {
      setElapsedSec(info.elapsedSec);
      setFault(info.fault);
      setScanFault(info.scanFault);
    });

    // Phao có thể bị tắt từ xa (đội báo đã cứu) hoặc còi bị tắt từ thanh báo toàn app.
    const unsubBeacon = subscribeToBeaconChange((state) => {
      setIsBroadcasting(state.isActive);
      if (state.isActive) setBeaconId(state.sosId);
      setPingAlert(state.ping);
      setFault(state.fault);
      setRunsInBackground(state.background);
      if (!state.isActive) setEditing(false);
    });

    const unsubChat = subscribeToChatMessage((msg) => {
      setChatMessages((prev) => [msg, ...prev.filter((m) => m.id !== msg.id)].slice(0, 100));
      const channel = msg.sosId == null ? 'broadcast' : 'private';
      if (!msg.mine && channel !== chatFilterRef.current) {
        setUnreadChat((prev) => ({ ...prev, [channel]: prev[channel] + 1 }));
      }
    });

    return () => {
      unsubPulse();
      unsubBeacon();
      unsubChat();
    };
  }, []);

  // 5. Chớp đèn flash trong lúc báo động PING
  useEffect(() => {
    if (!pingAlert) {
      setStrobeOn(false);
      return undefined;
    }
    const blink = setInterval(() => setStrobeOn((on) => !on), 350);
    const stop = setTimeout(() => {
      clearInterval(blink);
      setStrobeOn(false);
    }, PING_ALARM_MS);
    return () => {
      clearInterval(blink);
      clearTimeout(stop);
    };
  }, [pingAlert?.timestamp]);

  const toggleBroadcast = async () => {
    if (starting) return;
    if (!isBroadcasting) {
      triggerHaptic('impact');
      setStarting(true);
      try {
        if (Platform.OS !== 'web' && !cameraPermission?.granted) {
          await requestCameraPermission().catch(() => {});
        }
        if (!userInfo?.id) {
          await setCitizenContactPhone(guestPhone);
          await setCitizenContactName(guestName);
        }
        const beacon = await startCitizenBeacon({
          peopleCount,
          hasElderly,
          hasChildren,
          hasInjury,
          severity,
          need,
          description,
          lat: gps.lat,
          lng: gps.lng,
        });
        setIsBroadcasting(true);
        setBeaconId(beacon.sosId);
        setElapsedSec(0);
        setPingAlert(null);
        // Hỏi sau khi phao đã phát để không làm chậm việc cầu cứu.
        if (!transport.isSimulated) askNotifications();
      } catch (e) {
        showModal('warning', 'Chưa phát được phao', e?.message || 'Không phát được tín hiệu.');
      } finally {
        setStarting(false);
      }
    } else {
      setModalConfig({
        visible: true,
        type: 'danger',
        title: 'Bạn đã an toàn chưa?',
        message:
          'Tôi đã an toàn: tắt phao và hủy yêu cầu cứu. Nếu đang mất mạng, yêu cầu sẽ được hủy trên máy chủ khi có mạng lại.\n\n'
          + 'Chỉ tắt phát sóng: đội ở gần không dò thấy bạn nữa, nhưng yêu cầu cứu vẫn còn và đội vẫn có thể tới.',
        confirmText: 'Tôi đã an toàn',
        secondaryText: 'Chỉ tắt phát sóng, vẫn cần cứu',
        cancelText: 'Tiếp tục phát',
        onConfirm: () => stopBroadcast(true),
        onSecondary: () => stopBroadcast(false),
      });
    }
  };

  const stopBroadcast = async (cancelSos) => {
    triggerHaptic('warning');
    await stopCitizenBeacon({ cancelSos });
  };

  const cancelEdit = () => {
    fillForm(getCitizenBeaconState().config);
    setEditing(false);
  };

  const saveEdit = async () => {
    setSavingEdit(true);
    try {
      await updateCitizenConfig({ peopleCount, hasElderly, hasChildren, hasInjury, severity, need, description: description.trim() });
      setEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const openChat = (channel) => {
    setChatFilter(channel);
    setUnreadChat((prev) => ({ ...prev, [channel]: 0 }));
  };

  const handleToggleMute = () => {
    const next = !pingMuted;
    setCitizenPingMuted(next);
    setPingMuted(next);
    if (next) stopAlarmSiren();
  };

  // Người dân luôn gửi trong kênh riêng của phao, nên chuyển về đó để thấy tin vừa gửi.
  const handleSendQuickChat = async (code, txCallbacks) => {
    openChat('private');
    try {
      await sendQuickChatMessage('CITIZEN', code, null, txCallbacks);
    } catch (e) {
      showModal('warning', 'Chưa gửi được tin nhắn', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const handleSendFreeText = async (text, txCallbacks) => {
    openChat('private');
    try {
      await sendFreeTextChatMessage('CITIZEN', text, null, txCallbacks);
    } catch (e) {
      showModal('warning', 'Chưa gửi được tin nhắn', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const statusItems = [
    {
      key: 'gps',
      icon: 'satellite-variant',
      tone: gps.ready ? 'ok' : gps.problem ? 'error' : 'info',
      label: gps.ready
        ? `Đã có vị trí${gps.accuracy ? ` (±${Math.round(gps.accuracy)}m)` : ''}`
        : gps.problem === 'permission'
          ? 'Chưa cấp quyền vị trí'
          : gps.problem === 'off'
            ? 'Máy đang tắt định vị'
            : 'Đang tìm vị trí, phao vẫn phát được',
      sub: gps.problem === 'permission' ? 'Chạm để cấp quyền' : 'Phao vẫn phát được',
      onPress: gps.problem === 'permission'
        ? () => askMissingPermissions()
        : gps.problem === 'off'
          ? () => showModal('info', 'Hãy bật định vị', 'Kéo thanh cài đặt nhanh xuống và bật Vị trí (GPS), rồi quay lại đây. Đội cứu hộ sẽ biết bạn ở đâu chính xác hơn.')
          : undefined,
    },
    {
      key: 'ble',
      icon: transport.isSimulated ? 'lan-connect' : 'bluetooth',
      tone: transport.isSimulated ? 'warn' : bleStatus.ok ? 'ok' : 'error',
      label: transport.isSimulated ? 'Chế độ mô phỏng' : bleStatus.ok ? 'Bluetooth đang bật' : 'Bluetooth chưa dùng được',
      sub: transport.isSimulated ? 'Chạm xem chi tiết' : bleStatus.ok ? null : 'Chạm để xem',
      onPress: transport.isSimulated
        ? () =>
            showModal(
              'info',
              'Chế độ Mô phỏng qua mạng',
              'Máy này chưa phát được sóng Bluetooth thật. Tín hiệu đang được giả lập qua máy chủ, chỉ dùng để thử nghiệm và cần có mạng.'
            )
        : bleStatus.ok ? undefined : () => showModal('warning', 'Bluetooth chưa dùng được', bleStatus.reason),
    },
    {
      key: 'flash',
      icon: canStrobe ? 'flashlight' : 'flashlight-off',
      // Bản web không có đèn flash để cấp quyền nên không coi là lỗi cần xử lý.
      tone: canStrobe ? 'ok' : Platform.OS === 'web' ? 'info' : 'warn',
      label: canStrobe ? 'Đèn flash sẵn sàng' : 'Chưa có đèn flash',
      sub: canStrobe ? 'Chớp khi đội gọi' : 'Chạm để cấp quyền',
      onPress: !canStrobe && Platform.OS !== 'web' ? () => requestCameraPermission().catch(() => {}) : undefined,
    },
  ];

  return (
    <ScreenSafeArea style={[styles.safe, { backgroundColor: isBroadcasting ? P.night : COLORS.bgDark }]}>
      <SentinelHeader
        dark
        showBack
        onBack={() => navigation.goBack()}
        title={isBroadcasting ? (fault ? 'Phao Bluetooth: chưa phát được' : 'Phao Bluetooth: đang phát') : 'Phao Bluetooth'}
      />

      {pingAlert && canStrobe && (
        <CameraView style={styles.hiddenCamera} facing="back" enableTorch={strobeOn} />
      )}

      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Báo động khẩn khi Ca-nô PING */}
        {pingAlert && (
          <View style={styles.pingAlertCard}>
            <View style={styles.pingAlertHeader}>
              <MaterialCommunityIcons name="bullhorn" size={28} color={P.white} />
              <View style={{ flex: 1 }}>
                <Text style={styles.pingAlertTitle}>Cứu hộ đang ở rất gần bạn!</Text>
                <Text style={styles.pingAlertSub}>
                  Đội vừa gọi lúc {new Date(pingAlert.timestamp).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                  {pingAlert.rescuerDistanceM != null ? ` (cách khoảng ${pingAlert.rescuerDistanceM}m)` : ''}.
                  {' '}{pingAlert.muted
                    ? 'Âm còi đang tắt: hãy gọi to, gõ hoặc vẫy đèn để đội thấy bạn.'
                    : `Máy hú còi${canStrobe ? ' và chớp đèn' : ''} trong 15 giây để chỉ vị trí.`}
                </Text>
              </View>
            </View>
            <TouchableOpacity style={styles.pingDismissBtn} onPress={dismissCitizenPing} activeOpacity={0.85}>
              <MaterialCommunityIcons name="bell-off-outline" size={18} color={P.white} />
              <Text style={styles.pingDismissText}>Đã biết, tắt báo động</Text>
            </TouchableOpacity>
          </View>
        )}

        {isBroadcasting && !transport.isSimulated && !runsInBackground && (
          <Text style={styles.keepOpenNote}>
            Máy này chưa cho phao chạy nền. Hãy để app mở và màn hình sáng để đội vẫn dò thấy bạn.
          </Text>
        )}

        {isBroadcasting && !transport.isSimulated && !notifyAllowed && (
          <TouchableOpacity
            style={styles.notifyNote}
            accessibilityRole="button"
            onPress={async () => {
              const result = await askNotifications();
              if (!result.granted && !result.canAskAgain) openAppSettings();
            }}
          >
            <Text style={styles.keepOpenNote}>
              Thông báo đang tắt: khi khóa màn hình bạn sẽ không thấy đội gọi hay phao ngừng phát. Chạm để bật.
            </Text>
          </TouchableOpacity>
        )}

        {isBroadcasting && (fault || scanFault) && (
          <View style={styles.faultCard} accessibilityLiveRegion="assertive">
            <MaterialCommunityIcons name="alert-outline" size={24} color={P.white} />
            <View style={{ flex: 1 }}>
              <Text style={styles.faultTitle}>
                {fault ? 'Phao chưa phát được tín hiệu' : 'Phao vẫn phát nhưng chưa nghe được cứu hộ'}
              </Text>
              <Text style={styles.faultText}>
                {fault || scanFault} Phao sẽ tự hoạt động lại khi hết lỗi.
              </Text>
            </View>
          </View>
        )}

        {/* 2. Trạng thái máy */}
        <StatusPillBar items={statusItems} />

        {/* 3. Thiết lập (trước khi phát) HOẶC Trực quan hoá Sóng Sonar (đang phát) */}
        {!isBroadcasting || editing ? (
          <View style={styles.configCard}>
            <Text style={styles.cardHeaderTitle}>{editing ? 'Sửa thông tin' : 'Thông tin gửi cho đội cứu hộ'}</Text>

            {/* Bộ chọn số người */}
            <View style={styles.peopleBox}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.configLabel}>Số người đang mắc kẹt</Text>
              </View>
              <View style={styles.counterRow}>
                <TouchableOpacity
                  style={styles.counterBtn}
                  onPress={() => setPeopleCount((p) => Math.max(1, p - 1))}
                  accessibilityRole="button"
                  accessibilityLabel="Bớt một người"
                  activeOpacity={0.7}
                >
                  <MaterialCommunityIcons name="minus" size={20} color={P.white} />
                </TouchableOpacity>
                <Text style={styles.counterValue}>{peopleCount}</Text>
                <TouchableOpacity
                  style={styles.counterBtn}
                  onPress={() => setPeopleCount((p) => Math.min(31, p + 1))}
                  accessibilityRole="button"
                  accessibilityLabel="Thêm một người"
                  activeOpacity={0.7}
                >
                  <MaterialCommunityIcons name="plus" size={20} color={P.white} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Loại nhu cầu: cùng lựa chọn với form SOS gửi qua mạng */}
            <Text style={styles.configLabel}>Bạn cần gì nhất</Text>
            <View style={[styles.tagsGrid, { flexWrap: 'wrap' }]}>
              {NEEDS.map((item) => {
                const selected = need === item.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.tagItem, { flexBasis: '46%' }, selected && styles.tagActive]}
                    onPress={() => setNeed(item.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    activeOpacity={0.8}
                  >
                    <MaterialCommunityIcons name={item.icon} size={20} color={selected ? P.sky300 : P.slate300} />
                    <Text style={[styles.tagText, selected && styles.tagTextActive]}>{EMERGENCY_TYPE[item.id].label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Đối tượng ưu tiên */}
            <Text style={styles.configLabel}>Trường hợp cần ưu tiên</Text>
            <View style={styles.tagsGrid}>
              {[
                { key: 'elderly', label: 'Người cao tuổi', icon: 'human-cane', active: hasElderly, toggle: () => setHasElderly(!hasElderly) },
                { key: 'child', label: 'Trẻ em / Sơ sinh', icon: 'baby-face-outline', active: hasChildren, toggle: () => setHasChildren(!hasChildren) },
                { key: 'injury', label: 'Chấn thương', icon: 'medical-bag', active: hasInjury, toggle: () => setHasInjury(!hasInjury) },
              ].map((item) => (
                <TouchableOpacity
                  key={item.key}
                  style={[styles.tagItem, item.active && styles.tagActive]}
                  onPress={item.toggle}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: item.active }}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons
                    name={item.icon}
                    size={20}
                    color={item.active ? P.sky300 : P.slate300}
                  />
                  <Text style={[styles.tagText, item.active && styles.tagTextActive]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Mức độ khẩn cấp */}
            <Text style={styles.configLabel}>Mức độ khẩn cấp</Text>
            <View style={styles.severityRow}>
              {[
                { level: 1, label: 'Cần hỗ trợ', sub: 'Tạm an toàn', color: P.sky400 },
                { level: 2, label: 'Khẩn cấp', sub: 'Cần tới sớm', color: P.amber600 },
                { level: 3, label: 'Nguy kịch', sub: 'Cứu ngay', color: P.red600 },
              ].map((s) => {
                const selected = severity === s.level;
                return (
                  <TouchableOpacity
                    key={s.level}
                    style={[
                      styles.severityBtn,
                      selected && { borderColor: s.color, backgroundColor: `${s.color}20` },
                    ]}
                    onPress={() => setSeverity(s.level)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    activeOpacity={0.8}
                  >
                    <View style={[styles.severityDot, { backgroundColor: s.color }]} />
                    <Text style={[styles.severityBtnText, selected && { color: P.white }]}>
                      {s.label}
                    </Text>
                    <Text style={[styles.severitySubText, selected && { color: P.slate200 }]}>
                      {s.sub}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.guestPhoneBox}>
              <Text style={styles.configLabel}>Mô tả ngắn (tùy chọn)</Text>
              <TextInput
                style={styles.guestPhoneInput}
                value={description}
                onChangeText={(t) => { if (fits(t, INFO_DESCRIPTION_MAX_BYTES)) setDescription(t.replace(/\n/g, ' ')); }}
                placeholder="Ví dụ: kẹt trên gác, nước lên nhanh"
                placeholderTextColor={P.slate500}
              />
              <Text style={styles.shareNote}>Tối đa khoảng 50 chữ cái. Máy khác ở gần cũng có thể đọc được.</Text>
            </View>

            {/* Liên hệ của khách chưa đăng nhập */}
            {!userInfo?.id && !editing && (
              <View style={styles.guestPhoneBox}>
                <Text style={styles.configLabel}>Tên của bạn (tùy chọn)</Text>
                <TextInput
                  style={styles.guestPhoneInput}
                  value={guestName}
                  onChangeText={(t) => { if (fits(t, INFO_NAME_MAX_BYTES)) setGuestName(t); }}
                  placeholder="Để đội biết đang tìm ai"
                  placeholderTextColor={P.slate500}
                />
                <Text style={styles.configLabel}>SĐT liên hệ (tùy chọn)</Text>
                <TextInput
                  style={styles.guestPhoneInput}
                  value={guestPhone}
                  onChangeText={(t) => setGuestPhone(t.replace(/[^0-9]/g, '').slice(0, 11))}
                  placeholder="Để đội cứu hộ gọi cho bạn"
                  placeholderTextColor={P.slate500}
                  keyboardType="phone-pad"
                  maxLength={11}
                />
              </View>
            )}

            {!!userInfo?.id && !!userInfo?.phone && (
              <Text style={styles.shareNote}>
                Số {userInfo.phone} sẽ phát kèm để đội gọi được cho bạn. Máy khác ở gần cũng có thể đọc được.
              </Text>
            )}

            {editing && (
              <View style={styles.editRow}>
                <TouchableOpacity style={styles.editCancelBtn} onPress={cancelEdit} disabled={savingEdit}>
                  <Text style={styles.editBtnText}>Bỏ thay đổi</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.editSaveBtn} onPress={saveEdit} disabled={savingEdit}>
                  <Text style={styles.editBtnText}>{savingEdit ? 'Đang cập nhật…' : 'Cập nhật cho đội'}</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            <BeaconPulseVisualizer
              beaconId={beaconId}
              elapsedText={formatElapsed(elapsedSec)}
              peopleCount={peopleCount}
              hasElderly={hasElderly}
              hasChildren={hasChildren}
              hasInjury={hasInjury}
              severity={severity}
              need={need}
              description={description}
              isSimulated={transport.isSimulated}
              sharedPhone={userInfo?.id ? userInfo.phone : guestPhone}
              hasFault={!!fault}
              isMuted={pingMuted}
              onToggleMute={handleToggleMute}
            />

            <TouchableOpacity style={styles.editOpenBtn} onPress={() => setEditing(true)} activeOpacity={0.8}>
              <MaterialCommunityIcons name="pencil-outline" size={18} color={P.white} />
              <Text style={styles.editBtnText}>Sửa thông tin đang phát</Text>
            </TouchableOpacity>

          </View>
        )}

        {/* 4. Nút bấm chính Kích hoạt / Tắt Phao */}
        <TouchableOpacity
          style={[
            styles.mainActionButton,
            isBroadcasting ? styles.stopButton : styles.startButton,
            starting && { opacity: 0.6 },
          ]}
          onPress={toggleBroadcast}
          disabled={starting}
          activeOpacity={0.88}
        >
          <MaterialCommunityIcons
            name={isBroadcasting ? 'stop-circle-outline' : 'broadcast'}
            size={28}
            color={P.white}
          />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={styles.mainActionTitle}>
              {isBroadcasting
                ? 'Tắt phao'
                : starting
                ? 'Đang khởi động...'
                : 'Bật phao'}
            </Text>
            <Text style={styles.mainActionSub}>
              {isBroadcasting
                ? 'Bạn sẽ được hỏi có hủy yêu cầu cứu không'
                : transport.isSimulated
                ? 'Chế độ mô phỏng: phát qua máy chủ'
                : 'Đội cứu hộ ở gần sẽ dò thấy bạn, không cần mạng'}
            </Text>
          </View>
        </TouchableOpacity>

        {/* 5. Nhắn tin với đội: chỉ dùng được khi phao đang phát nên lúc khác không hiện */}
        {isBroadcasting && (() => {
          const privateMsgs = beaconId ? chatMessages.filter((m) => m.sosId === beaconId) : [];
          const broadcastMsgs = chatMessages.filter((m) => m.sosId == null);
          const displayedMsgs = chatFilter === 'broadcast' ? broadcastMsgs : privateMsgs;
          return (
            <View style={{ gap: 8 }}>
              <View style={styles.chatFilterRow}>
                <TouchableOpacity
                  style={[styles.chatFilterBtn, chatFilter === 'private' && styles.chatFilterBtnActive]}
                  onPress={() => openChat('private')}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.chatFilterText, chatFilter === 'private' && styles.chatFilterTextActive]}>
                    Với đội cứu hộ{unreadChat.private > 0 ? ` (${unreadChat.private} mới)` : ''}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chatFilterBtn, chatFilter === 'broadcast' && styles.chatFilterBtnActive]}
                  onPress={() => openChat('broadcast')}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.chatFilterText, chatFilter === 'broadcast' && styles.chatFilterTextActive]}>
                    Thông báo chung{unreadChat.broadcast > 0 ? ` (${unreadChat.broadcast} mới)` : ''}
                  </Text>
                </TouchableOpacity>
              </View>
              <BleQuickChatPanel
                role="CITIZEN"
                presets={CITIZEN_MESSAGES}
                messages={displayedMsgs}
                onSend={handleSendQuickChat}
                onSendText={handleSendFreeText}
              />
            </View>
          );
        })()}
      </ScrollView>

      <CustomModal
        visible={modalConfig.visible}
        theme="dark"
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmText={modalConfig.confirmText}
        cancelText={modalConfig.cancelText}
        secondaryText={modalConfig.secondaryText}
        onSecondary={() => {
          setModalConfig((prev) => ({ ...prev, visible: false }));
          modalConfig.onSecondary?.();
        }}
        onConfirm={() => {
          setModalConfig((prev) => ({ ...prev, visible: false }));
          modalConfig.onConfirm?.();
        }}
        onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />

      <PermissionPromptModal
        visible={permModal.visible}
        theme="dark"
        title="Cấp quyền cho Phao Bluetooth"
        subtitle="Phao cần các quyền dưới đây để báo đúng vị trí và chớp đèn khi đội cứu hộ tới gần:"
        permissions={permModal.list}
        onUpdatePermissions={(list) => {
          setPermModal((p) => ({ ...p, list }));
          if (!gps.ready && list.some((p) => p.key === 'location' && p.granted)) setGpsAttempt((n) => n + 1);
        }}
        onClose={() => setPermModal((p) => ({ ...p, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  notifyNote: { minHeight: 44, justifyContent: 'center' },
  keepOpenNote: { color: P.amber400, fontSize: 14, lineHeight: 20 },
  safe: { flex: 1 },
  hiddenCamera: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0.01,
  },
  content: {
    padding: LAYOUT.screenPadding,
    paddingBottom: 40,
    gap: SPACING.md,
  },

  // Ping Alert
  pingAlertCard: { backgroundColor: P.red700, borderRadius: 14, padding: 14, gap: 12 },
  pingAlertHeader: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  pingAlertTitle: { fontSize: 17, fontWeight: '700', color: P.white },
  pingAlertSub: { fontSize: 14, color: P.white, lineHeight: 20, marginTop: 3 },
  pingDismissBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: P.red900,
    borderRadius: 10,
  },
  pingDismissText: { fontSize: 15, fontWeight: '700', color: P.white },

  faultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: P.amber700,
    borderRadius: 14,
    padding: 14,
  },
  faultTitle: { fontSize: 15, fontWeight: '700', color: P.white },
  faultText: { fontSize: 14, lineHeight: 20, color: P.white, marginTop: 2 },
  editRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  editCancelBtn: {
    flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderRadius: 12, backgroundColor: P.slate700,
  },
  editSaveBtn: {
    flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderRadius: 12, backgroundColor: P.blue700,
  },
  editOpenBtn: {
    minHeight: 48,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: P.slate800,
  },
  editBtnText: { fontSize: 15, fontWeight: '700', color: P.white },

  // Config Card
  configCard: { backgroundColor: P.slate800, borderRadius: 14, padding: 16, gap: 12 },
  cardHeaderTitle: { fontSize: 16, fontWeight: '700', color: P.white },
  peopleBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  configLabel: { fontSize: 14, fontWeight: '600', color: P.slate200 },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  counterBtn: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: P.slate700,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterValue: { fontSize: 22, fontWeight: '700', color: P.white, minWidth: 36, textAlign: 'center' },
  tagsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  tagItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: P.slate700,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  tagActive: { borderColor: P.sky400 },
  tagText: { fontSize: 14, color: P.slate200, fontWeight: '600', textAlign: 'center' },
  tagTextActive: { color: P.white },
  severityRow: {
    flexDirection: 'row',
    gap: 8,
  },
  severityBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 12,
    backgroundColor: P.slate700,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  severityDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  severityBtnText: { fontSize: 14, fontWeight: '700', color: P.slate200, textAlign: 'center' },
  severitySubText: { fontSize: 13, color: P.slate300, textAlign: 'center' },

  // Main button
  mainActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
  },
  startButton: { backgroundColor: P.red600 },
  stopButton: { backgroundColor: P.slate700 },
  mainActionTitle: { fontSize: 17, fontWeight: '700', color: P.white },
  mainActionSub: { fontSize: 14, lineHeight: 19, color: P.white, marginTop: 2 },
  chatFilterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  chatFilterBtn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: P.slate800,
  },
  chatFilterBtnActive: { backgroundColor: P.blue700 },
  chatFilterText: { fontSize: 14, fontWeight: '600', color: P.slate300, textAlign: 'center' },
  chatFilterTextActive: {
    color: P.white,
  },
  guestPhoneBox: { gap: 6 },
  guestPhoneInput: {
    minHeight: 48,
    backgroundColor: P.slate900,
    borderWidth: 1,
    borderColor: P.slate500,
    borderRadius: 12,
    paddingHorizontal: 12,
    color: P.white,
    fontSize: 16,
  },
  shareNote: { fontSize: 13, lineHeight: 18, color: P.slate300, marginTop: 2 },
});

export default OfflineModeScreen;
