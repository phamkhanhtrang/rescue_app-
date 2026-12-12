/**
 * src/screens/citizen/alerts/OfflineModeScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Phao Cứu Sinh Ngoại Tuyến Bluetooth (giao thức 0xGP v2).
 *
 * Chức năng:
 * 1. Thanh trạng thái GPS / Kênh truyền BLE / Đèn Flash gọn nhẹ.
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
  Animated,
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
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS, LAYOUT } from '../../../constants/citizen/theme';
import { useAuth } from '../../../context/AuthContext';
import { CITIZEN_MESSAGES } from '../../../services/bleProtocol';
import { checkPermissionsBatch } from '../../../services/permissionService';
import {
  startCitizenBeacon,
  stopCitizenBeacon,
  restoreCitizenBeacon,
  updateCitizenLocation,
  getTransportInfo,
  subscribeToPulse,
  subscribeToPing,
  subscribeToResolved,
  sendQuickChatMessage,
  sendFreeTextChatMessage,
  getQuickChatHistory,
  subscribeToChatMessage,
  stopAlarmSiren,
  setCitizenPingMuted,
  isCitizenPingMuted,
  setCitizenContactPhone,
  getCitizenContactPhone,
  triggerHaptic,
} from '../../../services/bleGridService';

const PING_ALARM_MS = 15000;

const formatElapsed = (totalSec) => {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const OfflineModeScreen = ({ navigation }) => {
  const { userInfo } = useAuth();
  const transport = getTransportInfo();

  // Trạng thái GPS
  const [gps, setGps] = useState({ lat: 0, lng: 0, accuracy: null, ready: false, denied: false });

  // Cấu hình phao cứu sinh
  const [peopleCount, setPeopleCount] = useState(1);
  const [hasElderly, setHasElderly] = useState(false);
  const [hasChildren, setHasChildren] = useState(false);
  const [hasInjury, setHasInjury] = useState(false);
  const [severity, setSeverity] = useState(2);
  const [guestPhone, setGuestPhone] = useState('');

  // Trạng thái phát sóng
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [beaconId, setBeaconId] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [packetHex, setPacketHex] = useState('');
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [pingAlert, setPingAlert] = useState(null);
  const [pingMuted, setPingMuted] = useState(isCitizenPingMuted());

  // Đèn flash chớp khi nhận PING
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [strobeOn, setStrobeOn] = useState(false);
  const canStrobe = Platform.OS !== 'web' && !!cameraPermission?.granted;

  // Tin nhắn soạn sẵn
  const [chatMessages, setChatMessages] = useState([]);
  const [chatFilter, setChatFilter] = useState('private'); // 'private' | 'broadcast'

  // Animation nhịp thở cho nút chính
  const pulseAnim = useRef(new Animated.Value(1)).current;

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
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const keys = transport.isSimulated
        ? (Platform.OS !== 'web' ? ['location', 'camera'] : ['location'])
        : ['location', 'bluetooth', 'camera'];
      const { results, missing } = await checkPermissionsBatch(keys);
      if (!cancelled && missing.length > 0) {
        setPermModal({ visible: true, list: results });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 1. Theo dõi vị trí GPS
  useEffect(() => {
    let subscription = null;
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setGps((g) => ({ ...g, denied: true }));
          return;
        }
        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 15000, distanceInterval: 10 },
          (loc) => {
            const lat = Math.round(loc.coords.latitude * 1000000) / 1000000;
            const lng = Math.round(loc.coords.longitude * 1000000) / 1000000;
            setGps({ lat, lng, accuracy: loc.coords.accuracy ?? null, ready: true, denied: false });
            updateCitizenLocation(lat, lng);
          }
        );
        if (cancelled) subscription.remove();
      } catch (e) {
        setGps((g) => ({ ...g, denied: true }));
      }
    })();
    return () => {
      cancelled = true;
      if (subscription) subscription.remove();
    };
  }, []);

  // 2. Khôi phục phao đang bật & lịch sử chat
  useEffect(() => {
    (async () => {
      const state = await restoreCitizenBeacon();
      if (state.isActive) {
        setIsBroadcasting(true);
        setBeaconId(state.sosId);
        setPacketHex(state.packetHex || '');
        setElapsedSec(state.elapsedSec || 0);
        if (state.config) {
          setPeopleCount(state.config.peopleCount);
          setHasElderly(state.config.hasElderly);
          setHasChildren(state.config.hasChildren);
          setHasInjury(state.config.hasInjury);
          setSeverity(state.config.severity);
        }
      }
      setChatMessages(await getQuickChatHistory());
      const savedPhone = await getCitizenContactPhone();
      if (savedPhone) setGuestPhone(savedPhone);
    })();
  }, []);

  // 3. Animation nhẹ khi đang phát sóng
  useEffect(() => {
    if (!isBroadcasting) {
      pulseAnim.setValue(1);
      return undefined;
    }
    const loopAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.08, duration: 700, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    );
    loopAnim.start();
    return () => loopAnim.stop();
  }, [isBroadcasting]);

  // 4. Lắng nghe nhịp phát, lệnh PING và tin nhắn
  useEffect(() => {
    const unsubPulse = subscribeToPulse((info) => {
      setElapsedSec(info.elapsedSec);
      setPacketHex(info.hex);
    });

    const unsubPing = subscribeToPing((pingData) => {
      setPingAlert({
        receivedAt: new Date().toLocaleTimeString('vi-VN'),
        rescuerDistanceM: pingData.rescuerDistanceM,
        key: pingData.timestamp,
      });
    });

    const unsubChat = subscribeToChatMessage((msg) => {
      setChatMessages((prev) => [msg, ...prev.filter((m) => m.id !== msg.id)].slice(0, 100));
    });

    const unsubResolved = subscribeToResolved(() => {
      setIsBroadcasting(false);
      setPingAlert(null);
      setShowTechDetails(false);
      showModal(
        'success',
        'Đã được xác nhận cứu an toàn',
        'Đội cứu hộ đã xác nhận cứu bạn an toàn. Phao cứu sinh Bluetooth đã tự động tắt.'
      );
    });

    return () => {
      unsubPulse();
      unsubPing();
      unsubChat();
      unsubResolved();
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
  }, [pingAlert?.key]);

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
        }
        const beacon = await startCitizenBeacon({
          peopleCount,
          hasElderly,
          hasChildren,
          hasInjury,
          severity,
          lat: gps.lat,
          lng: gps.lng,
        });
        setIsBroadcasting(true);
        setBeaconId(beacon.sosId);
        setPacketHex(beacon.packetHex);
        setElapsedSec(0);
        setPingAlert(null);
      } catch (e) {
        showModal('warning', 'Chưa phát được phao cứu sinh', e?.message || 'Không phát được tín hiệu.');
      } finally {
        setStarting(false);
      }
    } else {
      triggerHaptic('warning');
      await stopCitizenBeacon();
      setIsBroadcasting(false);
      setPingAlert(null);
      setShowTechDetails(false);
    }
  };

  const dismissPingAlert = () => {
    stopAlarmSiren();
    setPingAlert(null);
  };

  const handleToggleMute = () => {
    const next = !pingMuted;
    setCitizenPingMuted(next);
    setPingMuted(next);
    if (next) stopAlarmSiren();
  };

  const handleSendQuickChat = async (code, txCallbacks) => {
    try {
      await sendQuickChatMessage('CITIZEN', code, null, txCallbacks);
    } catch (e) {
      showModal('warning', 'Chưa gửi được tin nhắn', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const handleSendFreeText = async (text, txCallbacks) => {
    try {
      await sendFreeTextChatMessage('CITIZEN', text, null, txCallbacks);
    } catch (e) {
      showModal('warning', 'Chưa gửi được tin nhắn', e?.message || 'Không phát được tín hiệu.');
    }
  };

  const statusPills = [
    {
      key: 'gps',
      icon: 'satellite-variant',
      tone: gps.ready ? 'ok' : gps.denied ? 'error' : 'warn',
      label: gps.ready ? 'GPS Đã khóa' : gps.denied ? 'Thiếu quyền GPS' : 'Đang dò GPS…',
      sub: gps.ready
        ? gps.accuracy ? `Sai số ±${Math.round(gps.accuracy)}m` : `${gps.lat.toFixed(3)}°, ${gps.lng.toFixed(3)}°`
        : 'Vẫn phát sóng BLE',
      onPress: gps.denied
        ? () => showModal('info', 'Quyền vị trí GPS', 'Bật quyền Vị trí để gửi kèm toạ độ chính xác cho đội cứu hộ.')
        : undefined,
    },
    {
      key: 'ble',
      icon: transport.isSimulated ? 'lan-connect' : 'bluetooth',
      tone: transport.isSimulated ? 'warn' : 'ok',
      label: transport.isSimulated ? 'Chế độ Mô phỏng' : 'Bluetooth BLE',
      sub: transport.isSimulated ? 'Chạm xem chi tiết' : 'Sẵn sàng phát 0xGP',
      onPress: transport.isSimulated
        ? () =>
            showModal(
              'info',
              'Chế độ Mô phỏng qua mạng',
              'Thiết bị đang chạy trên Expo Go, web hoặc iOS nên không phát sóng BLE phần cứng. Tín hiệu được giả lập qua máy chủ để thử nghiệm với máy cứu hộ.'
            )
        : undefined,
    },
    {
      key: 'flash',
      icon: canStrobe ? 'flashlight' : 'flashlight-off',
      tone: canStrobe ? 'info' : 'warn',
      label: canStrobe ? 'Flash sẵn sàng' : 'Chưa bật Flash',
      sub: canStrobe ? 'Chớp khi có Ping' : 'Chạm để cấp quyền',
      onPress: !canStrobe && Platform.OS !== 'web' ? () => requestCameraPermission().catch(() => {}) : undefined,
    },
  ];

  return (
    <ScreenSafeArea style={[styles.safe, { backgroundColor: isBroadcasting ? '#070C18' : COLORS.bgDark }]}>
      <SentinelHeader
        dark
        showBack
        onBack={() => navigation.goBack()}
        title={isBroadcasting ? 'PHAO CỨU SINH (ĐANG PHÁT)' : 'PHAO CỨU SINH OFFLINE'}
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
              <View style={styles.pingIconCircle}>
                <MaterialCommunityIcons name="bullhorn" size={26} color="#FFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.pingAlertTitle}>CỨU HỘ ĐANG Ở RẤT GẦN BẠN!</Text>
                <Text style={styles.pingAlertSub}>
                  Nhận lệnh Ping lúc {pingAlert.receivedAt}
                  {pingAlert.rescuerDistanceM != null ? ` (cách khoảng ${pingAlert.rescuerDistanceM}m)` : ''}.
                  {' '}Máy đang phát còi{canStrobe ? ' và chớp đèn flash' : ''} để chỉ vị trí.
                </Text>
              </View>
            </View>
            <TouchableOpacity style={styles.pingDismissBtn} onPress={dismissPingAlert} activeOpacity={0.85}>
              <MaterialCommunityIcons name="bell-off-outline" size={16} color="#FEF08A" />
              <Text style={styles.pingDismissText}>ĐÃ NHẬN BIẾT · TẮT BÁO ĐỘNG</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* 2. Thanh trạng thái hệ thống gọn */}
        <StatusPillBar items={statusPills} />

        {/* 3. Thiết lập (trước khi phát) HOẶC Trực quan hoá Sóng Sonar (đang phát) */}
        {!isBroadcasting ? (
          <View style={styles.configCard}>
            <View style={styles.sectionHeaderRow}>
              <MaterialCommunityIcons name="tune-variant" size={16} color="#38BDF8" />
              <Text style={styles.cardHeaderTitle}>THIẾT LẬP THÔNG TIN CẦN CỨU</Text>
            </View>

            {/* Bộ chọn số người */}
            <View style={styles.peopleBox}>
              <View>
                <Text style={styles.configLabel}>Số người đang mắc kẹt</Text>
                <Text style={styles.configHint}>Gửi kèm trong gói tín hiệu cứu nạn</Text>
              </View>
              <View style={styles.counterRow}>
                <TouchableOpacity
                  style={styles.counterBtn}
                  onPress={() => setPeopleCount((p) => Math.max(1, p - 1))}
                  activeOpacity={0.7}
                >
                  <MaterialCommunityIcons name="minus" size={20} color="#FFF" />
                </TouchableOpacity>
                <Text style={styles.counterValue}>{peopleCount}</Text>
                <TouchableOpacity
                  style={styles.counterBtn}
                  onPress={() => setPeopleCount((p) => Math.min(31, p + 1))}
                  activeOpacity={0.7}
                >
                  <MaterialCommunityIcons name="plus" size={20} color="#FFF" />
                </TouchableOpacity>
              </View>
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
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons
                    name={item.icon}
                    size={20}
                    color={item.active ? '#38BDF8' : '#94A3B8'}
                  />
                  <Text style={[styles.tagText, item.active && styles.tagTextActive]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Mức độ khẩn cấp */}
            <Text style={[styles.configLabel, { marginTop: 4 }]}>Mức độ khẩn cấp</Text>
            <View style={styles.severityRow}>
              {[
                { level: 1, label: 'Cần hỗ trợ', sub: 'An toàn tạm thời', color: '#38BDF8' },
                { level: 2, label: 'Ngập sâu', sub: 'Thiếu nước / đồ ăn', color: '#F59E0B' },
                { level: 3, label: 'Nguy kịch', sub: 'Cần cứu ngay', color: '#EF4444' },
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
                    activeOpacity={0.8}
                  >
                    <View style={[styles.severityDot, { backgroundColor: s.color }]} />
                    <Text style={[styles.severityBtnText, selected && { color: '#FFF' }]}>
                      {s.label}
                    </Text>
                    <Text style={styles.severitySubText} numberOfLines={1}>
                      {s.sub}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* SĐT liên hệ cho khách chưa đăng nhập */}
            {!userInfo?.id && (
              <View style={styles.guestPhoneBox}>
                <Text style={styles.configLabel}>SĐT liên hệ (tùy chọn)</Text>
                <TextInput
                  style={styles.guestPhoneInput}
                  value={guestPhone}
                  onChangeText={(t) => setGuestPhone(t.replace(/[^0-9]/g, '').slice(0, 11))}
                  placeholder="Nhập SĐT để đội cứu hộ / Admin liên hệ"
                  placeholderTextColor="#64748B"
                  keyboardType="phone-pad"
                  maxLength={11}
                />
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
              isSimulated={transport.isSimulated}
              isMuted={pingMuted}
              onToggleMute={handleToggleMute}
            />

            {/* Chi tiết kỹ thuật thu gọn */}
            <TouchableOpacity
              style={styles.techToggleBtn}
              onPress={() => setShowTechDetails((v) => !v)}
              activeOpacity={0.75}
            >
              <Text style={styles.techToggleText}>
                {showTechDetails ? 'Ẩn thông số kỹ thuật' : 'Xem thông số gói tin BLE (0xGP)'}
              </Text>
              <MaterialCommunityIcons
                name={showTechDetails ? 'chevron-up' : 'chevron-down'}
                size={16}
                color="#64748B"
              />
            </TouchableOpacity>

            {showTechDetails && (
              <View style={styles.packetHexBox}>
                <Text style={styles.packetHexLabel}>GÓI TIN ĐANG PHÁT (20 BYTES 0xGP):</Text>
                <Text style={styles.packetHexValue}>{packetHex || '4750...'}</Text>
                <Text style={styles.packetMetaText}>
                  GPS: {gps.ready ? `${gps.lat.toFixed(5)}°, ${gps.lng.toFixed(5)}°` : 'Chưa có toạ độ'}
                </Text>
              </View>
            )}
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
          <Animated.View style={{ transform: [{ scale: isBroadcasting ? pulseAnim : 1 }] }}>
            <MaterialCommunityIcons
              name={isBroadcasting ? 'stop-circle-outline' : 'broadcast'}
              size={32}
              color="#FFF"
            />
          </Animated.View>
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={styles.mainActionTitle}>
              {isBroadcasting
                ? 'DỪNG PHÁT PHAO CỨU SINH'
                : starting
                ? 'ĐANG KHỞI ĐỘNG...'
                : 'KÍCH HOẠT PHAO CỨU SINH'}
            </Text>
            <Text style={styles.mainActionSub}>
              {isBroadcasting
                ? 'Nhấn để tắt tín hiệu khi đã an toàn'
                : transport.isSimulated
                ? 'Chế độ mô phỏng: phát qua máy chủ'
                : 'Phát sóng Bluetooth tầm gần, không cần Internet'}
            </Text>
          </View>
        </TouchableOpacity>

        {/* 5. Khung nhắn tin nhanh 2 chiều */}
        {(() => {
          const privateMsgs = beaconId ? chatMessages.filter((m) => m.sosId === beaconId) : [];
          const broadcastMsgs = chatMessages.filter((m) => m.sosId == null);
          const displayedMsgs = chatFilter === 'broadcast' ? broadcastMsgs : privateMsgs;
          return (
            <View style={{ gap: 8 }}>
              <View style={styles.chatFilterRow}>
                <TouchableOpacity
                  style={[styles.chatFilterBtn, chatFilter === 'private' && styles.chatFilterBtnActive]}
                  onPress={() => setChatFilter('private')}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.chatFilterText, chatFilter === 'private' && styles.chatFilterTextActive]}>
                    Riêng phao này ({privateMsgs.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chatFilterBtn, chatFilter === 'broadcast' && styles.chatFilterBtnActive]}
                  onPress={() => setChatFilter('broadcast')}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.chatFilterText, chatFilter === 'broadcast' && styles.chatFilterTextActive]}>
                    Thông báo chung ({broadcastMsgs.length})
                  </Text>
                </TouchableOpacity>
              </View>
              <BleQuickChatPanel
                role="CITIZEN"
                presets={CITIZEN_MESSAGES}
                messages={displayedMsgs}
                onSend={handleSendQuickChat}
                onSendText={handleSendFreeText}
                disabled={!isBroadcasting}
                disabledHint="Kích hoạt phao trước để mở kênh nhắn tin với ca-nô cứu hộ:"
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
        onConfirm={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
        onCancel={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />

      <PermissionPromptModal
        visible={permModal.visible}
        theme="dark"
        title="Cấp quyền Phao Cứu Sinh"
        subtitle="Để phát tín hiệu cầu cứu chính xác và chớp đèn Flash khi có cứu hộ ở gần, vui lòng cấp các quyền còn thiếu:"
        permissions={permModal.list}
        onUpdatePermissions={(list) => setPermModal((p) => ({ ...p, list }))}
        onClose={() => setPermModal((p) => ({ ...p, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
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
  pingAlertCard: {
    backgroundColor: '#DC2626',
    borderRadius: 16,
    padding: 14,
    borderWidth: 2,
    borderColor: '#FEF08A',
    gap: 10,
  },
  pingAlertHeader: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  pingIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pingAlertTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FFF',
    letterSpacing: 0.4,
  },
  pingAlertSub: {
    fontSize: 12,
    color: '#FEF2F2',
    lineHeight: 17,
    marginTop: 3,
  },
  pingDismissBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#991B1B',
    paddingVertical: 10,
    borderRadius: 10,
  },
  pingDismissText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FEF08A',
  },

  // Config Card
  configCard: {
    backgroundColor: 'rgba(17, 24, 39, 0.92)',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    gap: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  cardHeaderTitle: {
    fontSize: 11,
    fontWeight: '900',
    color: '#38BDF8',
    letterSpacing: 0.9,
  },
  peopleBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  configLabel: {
    fontSize: 13,
    color: '#E2E8F0',
    fontWeight: '700',
  },
  configHint: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  counterBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterValue: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FFF',
    minWidth: 32,
    textAlign: 'center',
  },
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
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  tagActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderColor: '#38BDF8',
  },
  tagText: {
    fontSize: 11,
    color: '#94A3B8',
    fontWeight: '600',
    textAlign: 'center',
  },
  tagTextActive: {
    color: '#E0F2FE',
    fontWeight: '800',
  },
  severityRow: {
    flexDirection: 'row',
    gap: 8,
  },
  severityBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  severityDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  severityBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#CBD5E1',
  },
  severitySubText: {
    fontSize: 9,
    color: '#64748B',
    textAlign: 'center',
  },

  // Tech details
  techToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  techToggleText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  packetHexBox: {
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 4,
  },
  packetHexLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
  },
  packetHexValue: {
    fontSize: 12,
    fontWeight: 'bold',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    color: '#38BDF8',
  },
  packetMetaText: {
    fontSize: 11,
    color: '#94A3B8',
  },

  // Main button
  mainActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 18,
  },
  startButton: {
    backgroundColor: '#DC2626',
    ...SHADOWS.primary,
  },
  stopButton: {
    backgroundColor: '#1E293B',
    borderWidth: 1.5,
    borderColor: '#64748B',
  },
  mainActionTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FFF',
    letterSpacing: 0.4,
  },
  mainActionSub: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.8)',
    marginTop: 2,
  },
  chatFilterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  chatFilterBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  chatFilterBtnActive: {
    backgroundColor: '#0284C7',
    borderColor: '#38BDF8',
  },
  chatFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
  },
  chatFilterTextActive: {
    color: '#FFFFFF',
  },
  guestPhoneBox: {
    marginTop: 8,
    gap: 6,
  },
  guestPhoneInput: {
    backgroundColor: '#070C18',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.25)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});

export default OfflineModeScreen;
