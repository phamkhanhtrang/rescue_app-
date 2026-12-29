/**
 * src/services/bleGridService.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Điều phối cứu nạn ngoại tuyến BLE (Guardian Pulse Offline Grid).
 *
 * Mọi trao đổi đều là gói tin 0xGP 20 bytes phát bằng BLE Advertising (không kết nối):
 *  - Người dân phát gói SOS liên tục, đồng thời quét để nghe PING / tin nhắn của cứu hộ.
 *  - Cứu hộ quét gói SOS; phát gói PING / MSG trong vài giây khi cần.
 *  - Máy nào nghe được gói SOS cũng lưu lại và tự đẩy lên máy chủ khi có mạng ("bồ câu").
 *
 * Tầng truyền tải (BLE thật hay mô phỏng) được chọn trong bleTransport.js.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Audio } from 'expo-av';
import * as Location from 'expo-location';
import { apiClient } from './apiClient';
import { getTransport, getDeviceId } from './bleTransport';
import { safeRemove } from '../utils/safeRemove';
import {
  PACKET_TYPE,
  META_KIND,
  SENDER_ROLE,
  BROADCAST_ID,
  PING_ACK,
  encodeSOSPacket,
  encodePingPacket,
  encodeMessagePacket,
  encodeResolvedPacket,
  encodeMetaPackets,
  encodeInfoPackets,
  joinInfoParts,
  encodeTextChunks,
  bytesToUtf8,
  bytesToUuid,
  decodePacket,
  isAddressedTo,
  generateBeaconIdentity,
  messageTextForCode,
  calculateDistance,
  smoothRSSI,
  haversineMeters,
  bearingDegrees,
  resolveDistance,
} from './bleProtocol';

const STORAGE_KEYS = {
  MY_BEACON: 'gp_ble_my_beacon_v2',
  RELAY_QUEUE: 'gp_ble_relay_queue_v2',
  CHAT_MESSAGES: 'gp_ble_quick_chat_v2',
  CITIZEN_META: 'gp_ble_citizen_meta_v1',
};

const TX_DURATION_MS = 6000; // thời gian phát một lệnh PING / tin nhắn
const META_TX_DURATION_MS = 2000;
const INFO_TX_DURATION_MS = 1500;
const INFO_CHUNKS_PER_ROUND = 3; // chia nhiều lượt để còn chỗ phát SOS, trả lời còi và tin nhắn
const INFO_ROUND_MS = 15000;
const META_INTERVAL_MS = 20000; // nhắc lại SĐT / tài khoản để đội vừa mở radar cũng nhận được
const CHUNK_TX_DURATION_MS = 1200; // thời gian phát mỗi mảnh (phát 2 vòng nếu >1 mảnh)
const SINGLE_CHUNK_TX_DURATION_MS = 2000;
const TEXT_ASSEMBLY_TTL_MS = 30000;
const SIGNAL_STALE_MS = 8000; // quá lâu không nghe thấy → đánh dấu mất sóng
const SIGNAL_DROP_MS = 30000; // quá lâu nữa → bỏ khỏi radar
const QUEUE_MAX_AGE_MS = 48 * 3600 * 1000;
const AUTO_SYNC_INTERVAL_MS = 60000;
const SYNC_BATCH_SIZE = 200;
const PING_COOLDOWN_MS = 45000; // chống spam hú còi máy nạn nhân
const PING_ACK_TX_MS = 3000;
const BEACON_RETRY_MS = 5000; // phao mất sóng (vd. tắt Bluetooth): thử phát lại sau mỗi 5 giây
const SCAN_RETRY_MS = 10000;
const BEACON_RESUME_MAX_MS = 24 * 3600 * 1000;
const SCAN_RESTART_MS = 20 * 60 * 1000; // Android tự hạ mức các lượt quét kéo dài: định kỳ quét lại từ đầu
const RESCUE_CLAIM_MUTE_MS = 10 * 60 * 1000; // nạn nhân đã trả lời "chưa được cứu": tạm bỏ qua lệnh báo đã cứu
const RELAY_LOCATION_UPDATE_METERS = 15; // ngưỡng dịch chuyển GPS để sync lại SOS đã PENDING
const CHAT_MAX_TOTAL = 100;

let bleAuthContext = {
  enforced: false,
  role: null,
  accountStatus: null,
  rescuerStatus: null,
  isOfflineSession: false,
  refreshExp: null,
  signingKey: null,
  verifyKey: null,
  userId: null,
  userPhone: null,
};

let lastPingAt = 0;
let rescueClaimMutedUntil = 0;
let citizenPingMuted = false;
let bleTestBypass = false;
let citizenMetaCache = null; // { phone, name: SĐT và tên khách tự nhập }

export function setBleTestBypass(enabled) {
  bleTestBypass = Boolean(enabled);
}

async function loadCitizenMeta() {
  if (citizenMetaCache) return citizenMetaCache;
  let saved = null;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEYS.CITIZEN_META);
    saved = raw ? JSON.parse(raw) : null;
  } catch (e) {
    // Dữ liệu hỏng: coi như chưa lưu gì.
  }
  citizenMetaCache = citizenMetaCache || { phone: saved?.phone || '', name: saved?.name || '' };
  return citizenMetaCache;
}

async function saveCitizenMeta(changes) {
  await loadCitizenMeta();
  citizenMetaCache = { ...citizenMetaCache, ...changes };
  await AsyncStorage.setItem(STORAGE_KEYS.CITIZEN_META, JSON.stringify(citizenMetaCache)).catch(() => {});
}

export async function setCitizenContactPhone(phone) {
  const clean = String(phone || '').replace(/[^0-9]/g, '').slice(0, 11);
  await saveCitizenMeta({ phone: clean });
  return clean;
}

export async function getCitizenContactPhone() {
  return (await loadCitizenMeta()).phone;
}

export async function setCitizenContactName(name) {
  await saveCitizenMeta({ name: String(name || '').trim() });
}

export async function getCitizenContactName() {
  return (await loadCitizenMeta()).name;
}

/** Tên khách tự nhập; người đã đăng nhập thì máy chủ tự tra theo tài khoản. */
const guestName = () => (bleAuthContext.userId ? '' : citizenMetaCache?.name || '');

/** SĐT tài khoản ở dạng gọi được trong nước (+84 901… → 0901…); rỗng nếu không dùng được. */
function accountPhone() {
  const digits = String(bleAuthContext.userPhone || '').replace(/[^0-9]/g, '').replace(/^84(?=\d{9}$)/, '0');
  return digits.length >= 7 && digits.length <= 11 ? digits : '';
}

/** SĐT phát kèm phao để đội mất mạng vẫn gọi được: số tài khoản, hoặc số khách tự nhập. */
const phoneToBroadcast = () => (bleAuthContext.userId ? accountPhone() : citizenMetaCache?.phone || '');

export function setBleAuthContext(next = {}) {
  bleAuthContext = {
    enforced: next.enforced !== undefined ? Boolean(next.enforced) : true,
    role: next.role || null,
    accountStatus: next.accountStatus || null,
    rescuerStatus: next.rescuerStatus || null,
    isOfflineSession: Boolean(next.isOfflineSession),
    refreshExp: next.refreshExp || null,
    signingKey: next.signingKey || null,
    verifyKey: next.verifyKey || null,
    userId: next.userId || null,
    userPhone: next.userPhone || null,
  };
}

export function setCitizenPingMuted(muted) {
  citizenPingMuted = Boolean(muted);
}

export function isCitizenPingMuted() {
  return citizenPingMuted;
}

function assertRescuerAuthorized() {
  if (!bleAuthContext.enforced || bleTestBypass) return;
  if (bleAuthContext.role !== 'RESCUER') {
    throw new Error('Chỉ tài khoản Đội cứu hộ mới có quyền thực hiện thao tác này.');
  }
  if (bleAuthContext.accountStatus !== 'ACTIVE' || bleAuthContext.rescuerStatus !== 'ACTIVE') {
    throw new Error('Tài khoản cứu hộ chưa được kích hoạt hoặc đang bị khóa.');
  }
  if (bleAuthContext.isOfflineSession && bleAuthContext.refreshExp && bleAuthContext.refreshExp <= Date.now()) {
    throw new Error('Phiên đăng nhập ngoại tuyến đã hết hạn.');
  }
}

const listeners = {
  onPulse: new Set(),
  onDiscovered: new Set(),
  onPing: new Set(),
  onResolved: new Set(),
  onPingAck: new Set(),
  onBeaconChange: new Set(),
  onChatMessage: new Set(),
  onQueueChange: new Set(),
};

/** Báo cho nạn nhân khi app không mở trên màn hình; app đang mở thì tầng truyền tải tự bỏ qua. */
function alertCitizen(tag, title, text) {
  Promise.resolve(getTransport().showAlert?.(tag, title, text)).catch(() => {});
}

const emit = (set, payload) => set.forEach((fn) => { try { fn(payload); } catch (e) {} });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Bluetooth có dùng được ngay lúc này không: { ok, reason }. */
export function getTransportStatus() {
  try {
    return getTransport().getStatus?.() || { ok: true };
  } catch (e) {
    return { ok: false, reason: 'Không đọc được trạng thái Bluetooth.' };
  }
}

export function getTransportInfo() {
  const transport = getTransport();
  return { name: transport.name, isSimulated: transport.isSimulated };
}

// ─────────────────────────────────────────────────────────────────────────────
// ÂM THANH & RUNG (file âm thanh đóng gói sẵn, phát được khi mất mạng)
// ─────────────────────────────────────────────────────────────────────────────

const BEEP_ASSET = require('../../assets/sounds/sonar_beep.wav');
const SIREN_ASSET = require('../../assets/sounds/alarm_siren.wav');

let beepSound = null;
let sirenSound = null;
let sirenStopTimer = null;
let sirenHapticTimer = null;
let sirenSession = 0;

export async function triggerHaptic(type = 'impact') {
  try {
    if (Platform.OS === 'web') return;
    if (type === 'alarm') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else if (type === 'warning') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
  } catch (err) {}
}

async function prepareAudio() {
  await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, staysActiveInBackground: true });
}

/** Tiếng bíp sonar của radar cứu hộ. */
export async function playSonarBeep() {
  try {
    triggerHaptic('impact');
    if (!beepSound) {
      await prepareAudio();
      const { sound } = await Audio.Sound.createAsync(BEEP_ASSET, { volume: 1.0 });
      beepSound = sound;
    }
    await beepSound.replayAsync();
  } catch (err) {}
}

/** Hú còi báo vị trí. Tự tắt sau `durationMs` hoặc khi gọi stopAlarmSiren(). */
export async function playAlarmSiren(durationMs = 15000) {
  await stopAlarmSiren();
  const session = sirenSession;
  triggerHaptic('alarm');
  sirenHapticTimer = setInterval(() => triggerHaptic('alarm'), 700);
  sirenStopTimer = setTimeout(() => { stopAlarmSiren(); }, durationMs);
  try {
    await prepareAudio();
    const { sound } = await Audio.Sound.createAsync(SIREN_ASSET, { shouldPlay: true, isLooping: true, volume: 1.0 });
    // Nếu còi đã bị tắt (hoặc bật lại lần khác) trong lúc đang nạp âm thanh thì bỏ bản này.
    if (session !== sirenSession) {
      await sound.unloadAsync().catch(() => {});
      return;
    }
    sirenSound = sound;
  } catch (err) {}
}

export async function stopAlarmSiren() {
  sirenSession += 1;
  clearInterval(sirenHapticTimer);
  clearTimeout(sirenStopTimer);
  sirenHapticTimer = null;
  sirenStopTimer = null;
  const sound = sirenSound;
  sirenSound = null;
  if (sound) {
    try {
      await sound.stopAsync();
      await sound.unloadAsync();
    } catch (e) {}
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// TRẠNG THÁI DÙNG CHUNG: QUÉT, PHÁT TẠM, CHỐNG TRÙNG
// ─────────────────────────────────────────────────────────────────────────────

const citizen = {
  active: false, sosId: null, secret: null, startedAt: 0, config: null, hex: '', pulseTimer: null,
  session: 0, // tăng mỗi lần dừng phao, để việc bất đồng bộ của phao cũ tự bỏ
  fault: null, // lý do phao đang KHÔNG phát được, null = đang phát bình thường
  retryAt: 0,
  retrying: false,
  ping: null, // lệnh gọi còi chưa được người dùng xác nhận
  rescueClaim: null, // đội báo đã cứu, đang chờ chính nạn nhân xác nhận
  background: false, // phao vẫn chạy khi tắt màn hình / chuyển app
  locationSub: null,
  metaAt: 0,
  infoAt: 0,
  infoKey: '', // nội dung thông tin đang phát, để biết khi nào phải phát lại từ mảnh đầu
  infoCursor: 0,
};
const rescuer = { active: false, position: null, signals: new Map(), emitTimer: null, onUpdate: null };

let scanRunning = false;
let scanFault = null; // lý do không nghe được tín hiệu xung quanh
let scanRetryAt = 0;
let scanStartedAt = 0;
let autoSyncTimer = null;
const seenEvents = new Map(); // khoá sự kiện → thời điểm, để một lệnh PING / tin nhắn chỉ xử lý một lần

function firstTimeSeen(key, ttlMs = 120000) {
  const now = Date.now();
  const existingAt = seenEvents.get(key);
  if (existingAt !== undefined && now - existingAt <= ttlMs) {
    return false;
  }
  if (seenEvents.size > 300) {
    seenEvents.forEach((at, k) => { if (now - at > 120000) seenEvents.delete(k); });
  }
  seenEvents.set(key, now);
  return true;
}

async function refreshScan() {
  const shouldRun = citizen.active || rescuer.active;
  if (shouldRun && !scanRunning) {
    scanRunning = true;
    try {
      scanStartedAt = Date.now();
      await getTransport().startScan(handlePacket, (message) => {
        scanFault = message;
        scanRunning = false;
        scanRetryAt = Date.now() + SCAN_RETRY_MS;
      });
    } catch (e) {
      scanRunning = false;
      throw e;
    }
  } else if (!shouldRun && scanRunning) {
    scanRunning = false;
    await getTransport().stopScan().catch(() => {});
  }
  refreshAutoSync();
}

/** Tự đồng bộ mỗi phút khi đang phát / quét, và cả khi đã tắt mà còn tin chưa gửi được. */
function refreshAutoSync() {
  const shouldRun = citizen.active || rescuer.active || pendingCount() > 0;
  if (shouldRun && !autoSyncTimer) {
    autoSyncTimer = setInterval(() => {
      syncOfflineQueueToBackend().then(refreshAutoSync);
    }, AUTO_SYNC_INTERVAL_MS);
    syncOfflineQueueToBackend();
  } else if (!shouldRun && autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}

/** Gọi mỗi giây: phát hiện Bluetooth bị tắt / quét lỗi và tự quét lại khi dùng được. */
function superviseScan(status) {
  if (!status.ok) {
    scanFault = status.reason;
    scanRetryAt = 0;
    if (scanRunning) {
      scanRunning = false;
      getTransport().stopScan().catch(() => {});
    }
    return;
  }
  const now = Date.now();
  if (!scanRunning) {
    if (now < scanRetryAt) return;
    scanRetryAt = now + SCAN_RETRY_MS;
    refreshScan().catch((e) => { scanFault = e?.message || 'Không quét được Bluetooth.'; });
  } else if (now - scanStartedAt > SCAN_RESTART_MS) {
    scanRunning = false;
    refreshScan().catch((e) => { scanFault = e?.message || 'Không quét được Bluetooth.'; });
  } else if (scanFault && now - scanStartedAt > 2000) {
    scanFault = null;
  }
}

let txChain = Promise.resolve();
let singleAdvertiserMode = false;

function isTooManyAdvertisersError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === 'E_BLE_TOO_MANY_ADVERTISERS' ||
    msg.includes('TOO_MANY_ADVERTISERS') ||
    msg.includes('mã lỗi 3')
  );
}

/**
 * Phát tạm một gói tin trong vài giây. Promise hoàn tất ngay khi bắt đầu phát được
 * (trừ trường hợp dùng callback `onFinish` hoặc cần chờ luân phiên).
 * Tự động fallback tạm dừng slot 'sos' trên máy Android chỉ hỗ trợ 1 BLE advertiser.
 */
function transmit(hex, durationMs = TX_DURATION_MS, callbacks = null, isAllowed = null) {
  return new Promise((resolve, reject) => {
    txChain = txChain.then(async () => {
      if (isAllowed && !isAllowed()) {
        resolve();
        return;
      }
      const transport = getTransport();
      let pausedSos = false;
      const startTx = async () => {
        if (singleAdvertiserMode && citizen.active) {
          pausedSos = true;
          await transport.stopAdvertise('sos').catch(() => {});
        }
        try {
          await transport.advertise('tx', hex, { fast: true });
        } catch (err) {
          if (!pausedSos && citizen.active && isTooManyAdvertisersError(err)) {
            singleAdvertiserMode = true;
            pausedSos = true;
            await transport.stopAdvertise('sos').catch(() => {});
            await transport.advertise('tx', hex, { fast: true });
          } else {
            throw err;
          }
        }
      };

      try {
        await startTx();
        try { callbacks?.onStart?.(durationMs); } catch (_) {}
        resolve();
      } catch (e) {
        if (pausedSos && citizen.active && citizen.hex) {
          await transport.advertise('sos', citizen.hex, { fast: false }).catch(() => {});
        }
        try { callbacks?.onFinish?.(); } catch (_) {}
        reject(e);
        return;
      }

      await sleep(durationMs);
      await transport.stopAdvertise('tx').catch(() => {});
      if (pausedSos && citizen.active && citizen.hex) {
        await transport.advertise('sos', citizen.hex, { fast: false }).catch(() => {});
      }
      try { callbacks?.onFinish?.(); } catch (_) {}
    });
  });
}

function handlePacket({ hex, rssi }) {
  const packet = decodePacket(hex, { verifyKey: bleAuthContext.verifyKey || undefined });
  if (!packet.isValid) return;

  if (packet.type === PACKET_TYPE.SOS) {
    if (citizen.active && packet.sosId === citizen.sosId) return;
    if (rescuer.active) trackSignal(packet, rssi);
    rememberForRelay(packet, rssi);
    return;
  }

  if (packet.type === PACKET_TYPE.PING) {
    if (!citizen.active || packet.senderRole !== SENDER_ROLE.RESCUER) return;
    if (bleAuthContext.verifyKey && (packet.version < 3 || !packet.macValid)) return;
    if (!isAddressedTo(packet, citizen.sosId)) return;
    if (!firstTimeSeen(`ping:${packet.targetId}:${packet.nonce}`)) return;
    const now = Date.now();
    if (now - lastPingAt < PING_COOLDOWN_MS) {
      sendPingAck(PING_ACK.COOLDOWN);
      return;
    }
    lastPingAt = now;
    let rescuerDistanceM = null;
    if (packet.hasLocation && citizen.config) {
      rescuerDistanceM = Math.round(haversineMeters(citizen.config.lat, citizen.config.lng, packet.lat, packet.lng));
    }
    // Tắt âm chỉ tắt tiếng còi: người dùng vẫn phải biết cứu hộ đang ở gần.
    const muted = citizenPingMuted;
    if (muted) triggerHaptic('alarm');
    else playAlarmSiren();
    citizen.ping = { targetId: packet.targetId, timestamp: now, rescuerDistanceM, muted };
    emit(listeners.onPing, citizen.ping);
    alertCitizen('ping', 'Đội cứu hộ đang ở gần bạn', muted
      ? 'Còi của máy đang tắt tiếng. Hãy gọi to hoặc vẫy đèn để đội thấy bạn.'
      : 'Máy đang hú còi để đội tìm ra bạn. Hãy lên tiếng nếu có thể.');
    emitBeaconChange();
    sendPingAck(muted ? PING_ACK.MUTED : PING_ACK.SIREN);
    return;
  }

  if (packet.type === PACKET_TYPE.RESOLVED) {
    if (!citizen.active || packet.senderRole !== SENDER_ROLE.RESCUER) return;
    if (bleAuthContext.verifyKey && (packet.version < 3 || !packet.macValid)) return;
    // Lệnh này phải nhắm đúng một phao: không nhận gói gửi tới "tất cả".
    if (packet.targetId !== citizen.sosId) return;
    if (!firstTimeSeen(`resolved:${packet.targetId}:${packet.nonce}`)) return;
    if (citizen.rescueClaim || Date.now() < rescueClaimMutedUntil) return;
    // Khoá ký dùng chung nên vẫn có thể bị giả: chỉ hỏi nạn nhân, không bao giờ tự tắt phao.
    triggerHaptic('warning');
    citizen.rescueClaim = { targetId: packet.targetId, timestamp: Date.now() };
    emit(listeners.onResolved, citizen.rescueClaim);
    alertCitizen('claim', 'Bạn đã được cứu an toàn chưa?', 'Có tín hiệu báo đội đã cứu bạn. Chạm để trả lời. Phao vẫn đang phát.');
    emitBeaconChange();
    return;
  }

  if (packet.type === PACKET_TYPE.MSG) {
    const fromRescuer = packet.senderRole === SENDER_ROLE.RESCUER;
    if (fromRescuer && bleAuthContext.verifyKey && (packet.version < 3 || !packet.macValid)) return;
    const wanted = fromRescuer
      ? citizen.active && isAddressedTo(packet, citizen.sosId)
      : rescuer.active && packet.senderRole === SENDER_ROLE.CITIZEN;
    if (!wanted) return;
    if (!firstTimeSeen(`msg:${packet.senderRole}:${packet.targetId}:${packet.code}:${packet.nonce}`)) return;
    if (!fromRescuer && Object.values(PING_ACK).includes(packet.code)) {
      emit(listeners.onPingAck, { sosId: packet.targetId, code: packet.code });
      return;
    }
    triggerHaptic('warning');
    storeChatMessage({
      id: `rx-${packet.senderRole}-${packet.targetId}-${packet.code}-${packet.nonce}`,
      senderRole: fromRescuer ? 'RESCUER' : 'CITIZEN',
      code: packet.code,
      text: packet.text,
      sosId: packet.targetId === BROADCAST_ID ? null : packet.targetId,
      mine: false,
    });
    return;
  }

  if (packet.type === PACKET_TYPE.TEXT) {
    const fromRescuer = packet.senderRole === SENDER_ROLE.RESCUER;
    if (fromRescuer && bleAuthContext.verifyKey && (packet.version < 3 || !packet.macValid)) return;
    const wanted = fromRescuer
      ? citizen.active && isAddressedTo(packet, citizen.sosId)
      : rescuer.active && packet.senderRole === SENDER_ROLE.CITIZEN;
    if (!wanted) return;

    const now = Date.now();
    for (const [k, v] of textAssemblies.entries()) {
      if (now - v.createdAt > TEXT_ASSEMBLY_TTL_MS) textAssemblies.delete(k);
    }

    const key = `${packet.senderRole}:${packet.targetId}:${packet.msgId}`;
    let entry = textAssemblies.get(key);
    if (!entry || entry.totalChunks !== packet.totalChunks) {
      entry = {
        totalChunks: packet.totalChunks,
        chunks: new Array(packet.totalChunks).fill(null),
        createdAt: now,
      };
      textAssemblies.set(key, entry);
    }
    entry.chunks[packet.chunkIndex] = packet.chunkBytes;

    if (entry.chunks.every(Boolean)) {
      textAssemblies.delete(key);
      if (!firstTimeSeen(`txt:${key}:${packet.totalChunks}`, TEXT_ASSEMBLY_TTL_MS)) return;
      const totalLen = entry.chunks.reduce((acc, c) => acc + c.length, 0);
      const combined = new Uint8Array(totalLen);
      let offset = 0;
      for (const c of entry.chunks) {
        combined.set(c, offset);
        offset += c.length;
      }
      const text = bytesToUtf8(combined).trim();
      if (!text) return;
      triggerHaptic('warning');
      storeChatMessage({
        id: `rx-txt-${packet.senderRole}-${packet.targetId}-${packet.msgId}`,
        senderRole: fromRescuer ? 'RESCUER' : 'CITIZEN',
        code: null,
        text,
        sosId: packet.targetId === BROADCAST_ID ? null : packet.targetId,
        mine: false,
      });
    }
    return;
  }

  if (packet.type === PACKET_TYPE.META) {
    if (citizen.active && packet.sosId === citizen.sosId) return;
    const prevMeta = relayMetaCache[packet.sosId] || {};
    let changed = false;
    if (packet.metaKind === META_KIND.PHONE && packet.phone && prevMeta.contactPhone !== packet.phone) {
      relayMetaCache[packet.sosId] = { ...prevMeta, contactPhone: packet.phone };
      changed = true;
    } else if (packet.metaKind === META_KIND.USER_UUID) {
      const asm = metaAssemblies.get(packet.sosId) || [null, null];
      asm[packet.partIndex] = packet.uuidPart;
      metaAssemblies.set(packet.sosId, asm);
      if (asm[0] && asm[1]) {
        const full = new Uint8Array(16);
        full.set(asm[0], 0);
        full.set(asm[1], 8);
        const citizenId = bytesToUuid(full);
        metaAssemblies.delete(packet.sosId);
        if (citizenId && prevMeta.citizenId !== citizenId) {
          relayMetaCache[packet.sosId] = { ...prevMeta, citizenId };
          changed = true;
        }
      }
    } else if (packet.metaKind === META_KIND.INFO) {
      const next = { ...prevMeta };
      if (packet.need) next.need = packet.need; // mảnh nào cũng mang loại nhu cầu, không cần chờ đủ
      let asm = infoAssemblies.get(packet.sosId);
      if (asm?.infoId !== packet.infoId || asm.total !== packet.totalParts) {
        asm = { infoId: packet.infoId, total: packet.totalParts, parts: [] };
        infoAssemblies.set(packet.sosId, asm);
      }
      asm.parts[packet.partIndex] = packet.infoPart;
      const info = joinInfoParts(asm.parts, asm.total, asm.infoId);
      if (info) {
        next.contactName = info.name;
        next.description = info.description;
      }
      if (relayInfoKey(next) !== relayInfoKey(prevMeta)) {
        relayMetaCache[packet.sosId] = next;
        changed = true;
      }
    }
    if (changed && relayQueue[packet.sosId]) {
      const cur = relayQueue[packet.sosId];
      const meta = relayMetaCache[packet.sosId];
      cur.contactPhone = meta.contactPhone || cur.contactPhone || '';
      cur.citizenId = meta.citizenId || cur.citizenId || null;
      cur.need = meta.need || cur.need || null;
      cur.contactName = meta.contactName ?? cur.contactName ?? null;
      cur.description = meta.description ?? cur.description ?? null;
      if (cur.syncedStatus === 'PENDING') {
        cur.syncedStatus = null; // cần đẩy bổ sung thông tin người dùng lên server
      }
      ensureQueueLoaded().then(persistQueue);
    }
  }
}

const textAssemblies = new Map();
const metaAssemblies = new Map();
const infoAssemblies = new Map();
/** So hai bộ thông tin người gửi để biết có gì mới cần đẩy lên máy chủ không. */
const relayInfoKey = (e) => JSON.stringify([
  e.contactPhone || '', e.citizenId || '', e.need || '', e.contactName ?? null, e.description ?? null,
]);
const relayMetaCache = {};

// ─────────────────────────────────────────────────────────────────────────────
// PHÂN HỆ 1: PHAO CỨU SINH (NGƯỜI DÂN)
// ─────────────────────────────────────────────────────────────────────────────

function buildCitizenPacket() {
  const minutesActive = Math.floor((Date.now() - citizen.startedAt) / 60000);
  return encodeSOSPacket({ ...citizen.config, sosId: citizen.sosId, minutesActive });
}

async function persistCitizenState() {
  await AsyncStorage.setItem(STORAGE_KEYS.MY_BEACON, JSON.stringify({
    isActive: citizen.active,
    sosId: citizen.sosId,
    secret: citizen.secret,
    startedAt: citizen.startedAt,
    config: citizen.config,
    packetHex: citizen.hex,
  })).catch(() => {});
}

function citizenSnapshot() {
  return {
    isActive: citizen.active,
    sosId: citizen.sosId,
    startedAt: citizen.startedAt,
    packetHex: citizen.hex,
    config: citizen.config,
    elapsedSec: citizen.active ? Math.floor((Date.now() - citizen.startedAt) / 1000) : 0,
    fault: citizen.fault,
    scanFault,
    ping: citizen.ping,
    rescueClaim: citizen.rescueClaim,
    background: citizen.background,
    transport: getTransportInfo(),
  };
}

function emitBeaconChange() {
  emit(listeners.onBeaconChange, citizenSnapshot());
}

/** Cho thông báo thường trực nói đúng trạng thái phao. Gọi lại sau khi vừa được cấp quyền thông báo. */
export function refreshBeaconNotification() {
  if (!citizen.active) return;
  Promise.resolve(getTransport().setBackgroundFault?.(citizen.fault)).catch(() => {});
}

function setBeaconFault(reason) {
  if (citizen.fault === reason) return;
  const wasWorking = !citizen.fault;
  citizen.fault = reason;
  emitBeaconChange();
  refreshBeaconNotification();
  if (!reason) Promise.resolve(getTransport().clearAlert?.('fault')).catch(() => {});
  else if (wasWorking) alertCitizen('fault', 'Phao đã ngừng phát', `${reason} Đội cứu hộ chưa dò thấy bạn được.`);
}

/** Báo lại cho cứu hộ biết máy này đã nhận lệnh gọi còi và xử lý ra sao. */
function sendPingAck(code) {
  const packet = encodeMessagePacket({
    targetId: citizen.sosId,
    code,
    senderRole: SENDER_ROLE.CITIZEN,
    lat: citizen.config?.lat,
    lng: citizen.config?.lng,
  });
  transmit(packet.hexString, PING_ACK_TX_MS).catch(() => {});
}

async function advertiseCitizenPacket() {
  const { session } = citizen;
  const packet = buildCitizenPacket();
  await getTransport().advertise('sos', packet.hexString, { fast: false });
  if (session !== citizen.session) {
    // Phao đã bị tắt trong lúc chờ: không để tín hiệu cũ phát tiếp.
    if (!citizen.active) await getTransport().stopAdvertise('sos').catch(() => {});
    return;
  }
  citizen.hex = packet.hexString;
  const guestPhone = await getCitizenContactPhone();
  if (session !== citizen.session) return;
  const contactPhone = bleAuthContext.userPhone || guestPhone || '';
  const citizenId = bleAuthContext.userId || null;
  // Máy của chính nạn nhân cũng tự gửi SOS lên máy chủ nếu bắt được mạng.
  rememberForRelay(packet.decodedSummary, null, {
    isOwnBeacon: true,
    contactPhone,
    citizenId,
    need: citizen.config.need,
    contactName: guestName(),
    description: citizen.config.description,
  });
  sendCitizenMeta();
}

/** Phát kèm gói META (SĐT, UUID tài khoản) để máy cứu hộ nhặt hộ có đủ thông tin. */
function sendCitizenMeta() {
  citizen.metaAt = Date.now();
  const phone = phoneToBroadcast();
  const metaPackets = encodeMetaPackets({
    sosId: citizen.sosId,
    phone,
    userId: bleAuthContext.userId || '',
  });
  for (const mp of metaPackets) {
    // Gói có thể nằm chờ trong hàng phát: nếu vừa đổi tài khoản thì không phát số cũ nữa.
    const isAllowed = mp.metaKind === META_KIND.PHONE ? () => phoneToBroadcast() === phone : null;
    transmit(mp.hexString, META_TX_DURATION_MS, null, isAllowed).catch(() => {});
  }
  sendCitizenInfo();
}

/** Phát loại nhu cầu, tên khách và mô tả, mỗi lượt vài mảnh rồi xoay vòng. */
function sendCitizenInfo() {
  const { session } = citizen;
  const { need, description } = citizen.config;
  const packets = encodeInfoPackets({ sosId: citizen.sosId, need, name: guestName(), description });
  if (packets.length === 0) return;
  const key = packets.map((p) => p.hexString).join();
  const isNew = key !== citizen.infoKey;
  if (!isNew && Date.now() - citizen.infoAt < INFO_ROUND_MS) return;
  if (isNew) citizen.infoCursor = 0;
  citizen.infoKey = key;
  citizen.infoAt = Date.now();
  const isCurrent = () => session === citizen.session && key === citizen.infoKey;
  for (let i = 0; i < Math.min(INFO_CHUNKS_PER_ROUND, packets.length); i++) {
    const { hexString } = packets[citizen.infoCursor % packets.length];
    citizen.infoCursor += 1;
    transmit(hexString, INFO_TX_DURATION_MS, null, isCurrent).catch(() => {});
  }
}

/** Phát lại gói SOS với dữ liệu mới. Lỗi được ghi vào `fault` để màn hình báo đúng thực tế. */
async function refreshBeacon() {
  const { session } = citizen;
  try {
    await advertiseCitizenPacket();
    if (session !== citizen.session) return false;
    setBeaconFault(null);
    await persistCitizenState();
    return true;
  } catch (e) {
    if (session === citizen.session) {
      citizen.retryAt = Date.now() + BEACON_RETRY_MS;
      setBeaconFault(e?.message || 'Không phát được tín hiệu.');
    }
    return false;
  }
}

function superviseBeacon(status) {
  if (!status.ok) {
    citizen.retryAt = 0;
    setBeaconFault(status.reason);
    return;
  }
  if (!citizen.fault || citizen.retrying || Date.now() < citizen.retryAt) return;
  citizen.retrying = true;
  refreshBeacon().finally(() => { citizen.retrying = false; });
}

/** Theo dõi GPS suốt thời gian phao bật, kể cả khi người dùng sang màn hình khác. */
export async function ensureCitizenLocationWatch() {
  if (!citizen.active || citizen.locationSub) return;
  const { session } = citizen;
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted' || session !== citizen.session || citizen.locationSub) return;
    const sub = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 15000, distanceInterval: 10 },
      (loc) => {
        updateCitizenLocation(
          Math.round(loc.coords.latitude * 1000000) / 1000000,
          Math.round(loc.coords.longitude * 1000000) / 1000000
        );
      }
    );
    if (session !== citizen.session || citizen.locationSub) safeRemove(sub);
    else citizen.locationSub = sub;
  } catch (e) {
    // Chưa bật GPS: phao vẫn phát, đội dò theo cường độ sóng.
  }
}

async function loadSavedBeacon() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEYS.MY_BEACON);
    const saved = raw ? JSON.parse(raw) : null;
    return saved?.isActive && saved.config && saved.sosId ? saved : null;
  } catch (e) {
    return null;
  }
}

/**
 * Bật phao cứu sinh. Ném Error (có message tiếng Việt) nếu không phát được sóng.
 * `resume` dùng để phát lại phao cũ (giữ nguyên ID và thời điểm bật) sau khi mở lại app; khi đó
 * nếu Bluetooth chưa sẵn sàng thì phao vẫn ở trạng thái bật, có `fault`, và tự phát lại sau.
 */
export async function startCitizenBeacon(config, resume = null) {
  const transport = getTransport();
  const ready = await transport.prepare();
  if (!ready.ok && !resume) throw new Error(ready.reason);

  // Phao trước đó chưa được người dùng tắt (app bị đóng ngang): dùng lại ID để không sinh SOS thứ hai.
  const saved = resume || (citizen.active ? null : await loadSavedBeacon());
  const previous = saved && Date.now() - saved.startedAt < BEACON_RESUME_MAX_MS ? saved : null;

  await stopCitizenBeacon();
  citizen.config = {
    peopleCount: config.peopleCount || 1,
    hasElderly: !!config.hasElderly,
    hasChildren: !!config.hasChildren,
    hasInjury: !!config.hasInjury,
    severity: config.severity || 2,
    need: config.need || null,
    description: String(config.description || '').trim(),
    lat: Number(config.lat) || 0,
    lng: Number(config.lng) || 0,
  };
  const identity = previous || generateBeaconIdentity();
  citizen.sosId = identity.sosId;
  citizen.secret = identity.secret || null;
  citizen.startedAt = previous?.startedAt || Date.now();
  citizen.fault = null;

  try {
    await advertiseCitizenPacket();
  } catch (e) {
    if (!resume) throw e;
    citizen.fault = ready.reason || e?.message || 'Không phát được tín hiệu.';
  }
  citizen.active = true;
  await persistCitizenState();
  startBeaconBackground();

  let lastMinute = Math.floor((Date.now() - citizen.startedAt) / 60000);
  citizen.pulseTimer = setInterval(() => {
    const elapsedSec = Math.floor((Date.now() - citizen.startedAt) / 1000);
    const minute = Math.floor(elapsedSec / 60);
    if (minute !== lastMinute) {
      lastMinute = minute;
      if (!citizen.fault) refreshBeacon();
    } else if (!citizen.fault && Date.now() - citizen.metaAt >= META_INTERVAL_MS) {
      sendCitizenMeta();
    }
    const status = getTransportStatus();
    superviseBeacon(status);
    superviseScan(status);
    emit(listeners.onPulse, { elapsedSec, hex: citizen.hex, fault: citizen.fault, scanFault });
  }, 1000);

  // Không quét được thì phao vẫn phát; chỉ mất khả năng nhận PING / tin nhắn.
  await refreshScan().catch(() => {});
  ensureCitizenLocationWatch();
  emitBeaconChange();
  return citizenSnapshot();
}

/** Giữ phao chạy khi tắt màn hình hoặc chuyển app. Không được thì phao vẫn phát khi app đang mở. */
async function startBeaconBackground() {
  const { session } = citizen;
  const ok = await Promise.resolve(getTransport().startBackground?.(updateCitizenLocation)).catch(() => false);
  if (session !== citizen.session) return;
  citizen.background = Boolean(ok);
  refreshBeaconNotification();
  emitBeaconChange();
}

/**
 * Tắt phao. `cancelSos: true` = người dùng báo đã an toàn: hủy luôn SOS của phao này trên
 * máy chủ (gửi ngay nếu có mạng, không thì gửi khi có mạng lại).
 * `rescued: true` = người dùng xác nhận đội đã cứu: đóng SOS dù máy của đội chưa gửi được.
 * `restarting: true` = sắp phát lại ngay bằng mã mới: giữ dịch vụ chạy nền và không báo là đã tắt.
 */
export async function stopCitizenBeacon({ cancelSos = false, rescued = false, restarting = false } = {}) {
  const wasActive = citizen.active;
  citizen.session += 1;
  clearInterval(citizen.pulseTimer);
  citizen.pulseTimer = null;
  citizen.active = false;
  citizen.fault = null;
  citizen.ping = null;
  citizen.rescueClaim = null;
  safeRemove(citizen.locationSub);
  citizen.locationSub = null;
  if (wasActive) {
    await getTransport().stopAdvertise('sos').catch(() => {});
    await persistCitizenState();
    await stopAlarmSiren();
    if (cancelSos) await queueOwnClose('CANCELLED');
    else if (rescued) await queueOwnClose('RESOLVED');
  }
  if (restarting) return;
  citizen.background = false;
  if (wasActive) await Promise.resolve(getTransport().stopBackground?.()).catch(() => {});
  await refreshScan().catch(() => {});
  if (wasActive) emitBeaconChange();
}

/**
 * Nạn nhân trả lời câu hỏi "đã được cứu chưa".
 * - Đã an toàn: tắt phao và báo máy chủ đã được cứu; máy của đội cũng gửi, máy nào có mạng trước thì tính trước.
 * - Chưa: đội đã ẩn mã phao cũ và máy chủ có thể đã đóng SOS đó, nên hủy mã cũ và phát lại bằng mã mới.
 */
export async function answerRescueClaim(isSafe) {
  if (!citizen.active || !citizen.rescueClaim) return;
  citizen.rescueClaim = null;
  if (isSafe) {
    await stopCitizenBeacon({ rescued: true });
    return;
  }
  rescueClaimMutedUntil = Date.now() + RESCUE_CLAIM_MUTE_MS;
  emitBeaconChange();
  const { config } = citizen;
  await stopCitizenBeacon({ cancelSos: true, restarting: true });
  await startCitizenBeacon(config, { ...generateBeaconIdentity(), startedAt: Date.now() });
}

/** Sửa số người, tình trạng, mức độ khi phao đang phát mà vẫn giữ nguyên mã phao. */
export async function updateCitizenConfig(changes) {
  if (!citizen.active) return citizenSnapshot();
  citizen.config = { ...citizen.config, ...changes };
  await refreshBeacon();
  await ensureQueueLoaded();
  await syncInFlight; // lượt đang gửi mang dữ liệu cũ, chờ xong rồi mới đánh dấu cần gửi lại
  const entry = relayQueue[citizen.sosId];
  if (entry) {
    entry.syncedStatus = null;
    persistQueue();
    syncAfterCurrent();
  }
  emitBeaconChange();
  return citizenSnapshot();
}

/** Người dùng đã thấy thông báo cứu hộ ở gần: tắt còi và ẩn thông báo. */
export function dismissCitizenPing() {
  citizen.ping = null;
  stopAlarmSiren();
  emitBeaconChange();
}

/** Cập nhật toạ độ GPS mới vào gói SOS đang phát. */
export async function updateCitizenLocation(lat, lng) {
  if (!citizen.active || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  citizen.config = { ...citizen.config, lat, lng };
  await refreshBeacon();
}

/**
 * Trạng thái phao hiện tại. Nếu app vừa được mở lại trong khi phao đang bật trước đó,
 * tự phát lại phao cũ.
 */
let restoring = null;

export function restoreCitizenBeacon() {
  if (citizen.active) return Promise.resolve(citizenSnapshot());
  if (!restoring) {
    restoring = (async () => {
      const saved = await loadSavedBeacon();
      if (saved && Date.now() - saved.startedAt < BEACON_RESUME_MAX_MS) {
        try {
          return await startCitizenBeacon(saved.config, saved);
        } catch (e) {}
      }
      return citizenSnapshot();
    })().finally(() => { restoring = null; });
  }
  return restoring;
}

export function getCitizenBeaconState() {
  return citizenSnapshot();
}

// ─────────────────────────────────────────────────────────────────────────────
// PHÂN HỆ 2: RADAR TẦM SOÁT (CỨU HỘ)
// ─────────────────────────────────────────────────────────────────────────────

function trackSignal(packet, rssi) {
  const previous = rescuer.signals.get(packet.sosId);
  rescuer.signals.set(packet.sosId, {
    packet,
    rawRSSI: typeof rssi === 'number' ? rssi : null,
    smoothedRSSI: smoothRSSI(previous?.smoothedRSSI, rssi),
    lastSeen: Date.now(),
  });
}

function buildSignalList() {
  const now = Date.now();
  const list = [];
  rescuer.signals.forEach((entry, sosId) => {
    if (now - entry.lastSeen > SIGNAL_DROP_MS) {
      rescuer.signals.delete(sosId);
      return;
    }
    const queued = relayQueue[sosId];
    if (queued?.status === 'RESOLVED') return; // đã cứu xong thì ẩn khỏi radar

    const { packet } = entry;
    const rssiDistanceM = calculateDistance(entry.smoothedRSSI);
    let gpsDistanceM = null;
    let bearing = null;
    if (rescuer.position && packet.hasLocation) {
      gpsDistanceM = Math.round(haversineMeters(rescuer.position.lat, rescuer.position.lng, packet.lat, packet.lng) * 10) / 10;
      bearing = Math.round(bearingDegrees(rescuer.position.lat, rescuer.position.lng, packet.lat, packet.lng));
    }
    const resolved = resolveDistance(gpsDistanceM, rssiDistanceM);
    list.push({
      id: `sos-${sosId}`,
      sosId,
      hex: packet.hexString,
      rawRSSI: entry.rawRSSI,
      smoothedRSSI: entry.smoothedRSSI,
      rssiDistanceM,
      gpsDistanceM,
      bearing,
      distanceM: resolved.distanceM,
      distanceSource: resolved.source,
      peopleCount: packet.peopleCount,
      hasElderly: packet.hasElderly,
      hasChildren: packet.hasChildren,
      hasInjury: packet.hasInjury,
      severity: packet.severity,
      lat: packet.lat,
      lng: packet.lng,
      hasLocation: packet.hasLocation,
      minutesActive: packet.minutesActive,
      contactPhone: relayMetaCache[sosId]?.contactPhone || queued?.contactPhone || '',
      contactName: relayMetaCache[sosId]?.contactName ?? queued?.contactName ?? '',
      need: relayMetaCache[sosId]?.need || queued?.need || null,
      description: relayMetaCache[sosId]?.description ?? queued?.description ?? '',
      lastSeen: entry.lastSeen,
      isStale: now - entry.lastSeen > SIGNAL_STALE_MS,
    });
  });
  const far = Number.MAX_SAFE_INTEGER;
  list.sort((a, b) => (a.distanceM ?? far) - (b.distanceM ?? far));
  return list;
}

function emitSignals() {
  const list = buildSignalList();
  if (rescuer.onUpdate) rescuer.onUpdate(list, { fault: scanFault });
  emit(listeners.onDiscovered, list);
}

/** Bắt đầu quét phao cứu sinh. Ném Error nếu không quét được. */
export async function startRescuerScanner(onUpdate) {
  assertRescuerAuthorized();
  const ready = await getTransport().prepare();
  if (!ready.ok) throw new Error(ready.reason);
  await ensureQueueLoaded();
  rescuer.onUpdate = onUpdate || null;
  rescuer.active = true;
  try {
    await refreshScan();
  } catch (e) {
    rescuer.active = false;
    rescuer.onUpdate = null;
    throw new Error(e?.message || 'Không bắt đầu quét BLE được.');
  }
  clearInterval(rescuer.emitTimer);
  rescuer.emitTimer = setInterval(() => {
    superviseScan(getTransportStatus());
    emitSignals();
  }, 1000);
  emitSignals();
}

export async function stopRescuerScanner() {
  clearInterval(rescuer.emitTimer);
  rescuer.emitTimer = null;
  rescuer.active = false;
  rescuer.onUpdate = null;
  rescuer.signals.clear();
  await refreshScan().catch(() => {});
}

/** Vị trí GPS hiện tại của cứu hộ, dùng để tính cự ly và hướng tới nạn nhân. */
export function setRescuerPosition(position) {
  rescuer.position = position && Number.isFinite(position.lat) && Number.isFinite(position.lng) ? position : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// PHÂN HỆ 3: PING ĐỊNH VỊ & TIN NHẮN SOẠN SẴN
// ─────────────────────────────────────────────────────────────────────────────

/** Cứu hộ phát lệnh PING: máy nạn nhân hú còi và chớp đèn. */
export async function sendRemotePing(targetSosId) {
  assertRescuerAuthorized();
  triggerHaptic('alarm');
  const packet = encodePingPacket({
    targetId: targetSosId ?? BROADCAST_ID,
    senderRole: SENDER_ROLE.RESCUER,
    lat: rescuer.position?.lat,
    lng: rescuer.position?.lng,
    signingKey: bleAuthContext.signingKey,
  });
  await transmit(packet.hexString);
  return { success: true, targetId: targetSosId };
}

let chatCache = null;

async function loadChat() {
  if (chatCache) return chatCache;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEYS.CHAT_MESSAGES);
    chatCache = raw ? JSON.parse(raw) : [];
  } catch (e) {
    chatCache = [];
  }
  return chatCache;
}

async function storeChatMessage(message) {
  const item = {
    ...message,
    ts: Date.now(),
    sentAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
  };
  const list = await loadChat();
  if (list.some((m) => m.id === item.id)) return item;
  chatCache = [item, ...list].slice(0, CHAT_MAX_TOTAL);
  AsyncStorage.setItem(STORAGE_KEYS.CHAT_MESSAGES, JSON.stringify(chatCache)).catch(() => {});
  emit(listeners.onChatMessage, item);
  if (!item.mine && item.senderRole === 'RESCUER' && citizen.active) alertCitizen('message', 'Tin nhắn từ đội cứu hộ', item.text);
  return item;
}

/**
 * Gửi một tin nhắn soạn sẵn (theo mã).
 * - CITIZEN: phải đang bật phao; tin gắn với ID phao của mình.
 * - RESCUER: gửi tới một phao cụ thể, hoặc tất cả nếu bỏ trống targetSosId.
 */
export async function sendQuickChatMessage(senderRole, code, targetSosId = null, txCallbacks = null) {
  const isCitizen = senderRole === 'CITIZEN';
  if (!isCitizen) {
    assertRescuerAuthorized();
  }
  if (isCitizen && !citizen.active) {
    throw new Error('Hãy bật phao trước khi gửi tin nhắn.');
  }
  const targetId = isCitizen ? citizen.sosId : (targetSosId ?? BROADCAST_ID);
  const position = isCitizen ? citizen.config : rescuer.position;
  const packet = encodeMessagePacket({
    targetId,
    code,
    senderRole: isCitizen ? SENDER_ROLE.CITIZEN : SENDER_ROLE.RESCUER,
    lat: position?.lat,
    lng: position?.lng,
    signingKey: isCitizen ? null : bleAuthContext.signingKey,
  });
  await transmit(packet.hexString, TX_DURATION_MS, txCallbacks);
  triggerHaptic('impact');
  return storeChatMessage({
    id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    senderRole,
    code,
    text: messageTextForCode(code),
    sosId: targetId === BROADCAST_ID ? null : targetId,
    mine: true,
  });
}

/**
 * Gửi tin nhắn chữ tự do (tối đa 50 bytes UTF-8) qua nhiều mảnh BLE Advertising.
 * Khi có >1 mảnh, phát lặp 2 vòng để giảm tỷ lệ rớt mảnh ngoài thực địa.
 */
export async function sendFreeTextChatMessage(senderRole, text, targetSosId = null, txCallbacks = null) {
  const isCitizen = senderRole === 'CITIZEN';
  if (!isCitizen) {
    assertRescuerAuthorized();
  }
  if (isCitizen && !citizen.active) {
    throw new Error('Hãy bật phao trước khi gửi tin nhắn.');
  }
  const targetId = isCitizen ? citizen.sosId : (targetSosId ?? BROADCAST_ID);
  const encoded = encodeTextChunks({
    targetId,
    text,
    senderRole: isCitizen ? SENDER_ROLE.CITIZEN : SENDER_ROLE.RESCUER,
    signingKey: isCitizen ? null : bleAuthContext.signingKey,
  });

  const rounds = encoded.packets.length > 1 ? 2 : 1;
  const chunkDuration = encoded.packets.length > 1 ? CHUNK_TX_DURATION_MS : SINGLE_CHUNK_TX_DURATION_MS;
  const totalDurationMs = encoded.packets.length * rounds * chunkDuration;
  const sequence = [];
  for (let r = 0; r < rounds; r++) {
    for (const pkt of encoded.packets) {
      sequence.push(pkt);
    }
  }

  for (let i = 0; i < sequence.length; i++) {
    const isFirst = i === 0;
    const isLast = i === sequence.length - 1;
    await transmit(sequence[i].hexString, chunkDuration, {
      onStart: isFirst ? () => txCallbacks?.onStart?.(totalDurationMs) : undefined,
      onFinish: isLast ? () => txCallbacks?.onFinish?.() : undefined,
    });
  }
  triggerHaptic('impact');

  return storeChatMessage({
    id: `tx-txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    senderRole,
    code: null,
    text: encoded.truncatedText,
    sosId: targetId === BROADCAST_ID ? null : targetId,
    mine: true,
  });
}

export async function getQuickChatHistory(filterSosId = undefined, { includeBroadcast = false } = {}) {
  const all = await loadChat();
  if (filterSosId === undefined) return [...all];
  if (filterSosId === null) return all.filter((m) => m.sosId == null);
  return all.filter((m) => m.sosId === filterSosId || (includeBroadcast && m.sosId == null));
}

// ─────────────────────────────────────────────────────────────────────────────
// PHÂN HỆ 4: BỒ CÂU ĐƯA THƯ (STORE-AND-FORWARD)
// ─────────────────────────────────────────────────────────────────────────────
// relayQueue: { [sosId]: { sosId, hex_packet, rssi, status, note, heardAt, syncedStatus } }
// Một mục "chờ đồng bộ" khi status khác syncedStatus.

let relayQueue = {};
let queueLoaded = false;
let queueLoading = null;
let syncInFlight = null;

async function ensureQueueLoaded() {
  if (queueLoaded) return;
  if (!queueLoading) {
    queueLoading = (async () => {
      let stored = {};
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEYS.RELAY_QUEUE);
        stored = raw ? JSON.parse(raw) : {};
      } catch (e) {}
      const cutoff = Date.now() - QUEUE_MAX_AGE_MS;
      Object.values(stored).forEach((entry) => {
        if (!entry?.sosId) return;
        // Chỉ dọn tin cũ đã gửi xong; tin chưa gửi phải giữ dù mất mạng nhiều ngày.
        const unsent = entry.status !== entry.syncedStatus;
        // Gói nghe được trước khi nạp xong bộ nhớ thì giữ bản mới hơn.
        if ((unsent || entry.heardAt > cutoff) && !relayQueue[entry.sosId]) relayQueue[entry.sosId] = entry;
      });
      queueLoaded = true;
      emit(listeners.onQueueChange, pendingCount());
      refreshAutoSync();
    })();
  }
  await queueLoading;
}

function persistQueue() {
  AsyncStorage.setItem(STORAGE_KEYS.RELAY_QUEUE, JSON.stringify(relayQueue)).catch(() => {});
  emit(listeners.onQueueChange, pendingCount());
  refreshAutoSync();
}

function pendingCount() {
  return Object.values(relayQueue).filter((e) => e.status !== e.syncedStatus).length;
}

/** Đồng bộ sau khi lượt đang chạy (nếu có) kết thúc, để chắc chắn gửi được thay đổi vừa ghi. */
function syncAfterCurrent() {
  return Promise.resolve(syncInFlight).then(() => syncOfflineQueueToBackend());
}

/** Chính chủ phao đóng SOS của mình: CANCELLED = tự báo an toàn, RESOLVED = xác nhận đội đã cứu. */
async function queueOwnClose(status) {
  await ensureQueueLoaded();
  const entry = relayQueue[citizen.sosId];
  if (!entry) return;
  relayQueue[citizen.sosId] = {
    ...entry,
    status,
    ownerSecret: citizen.secret,
    note: '',
    heardAt: Date.now(),
  };
  persistQueue();
  syncAfterCurrent();
}

const demographicKey = (p) => `${p.hasElderly ? 1 : 0}${p.hasChildren ? 1 : 0}${p.hasInjury ? 1 : 0}`;

function hasSignificantSosChange(existing, packet) {
  if (!existing || existing.syncedStatus !== 'PENDING') return false;
  if (packet.severity != null && existing.syncedSeverity != null && packet.severity !== existing.syncedSeverity) {
    return true;
  }
  if (packet.peopleCount != null && existing.syncedPeopleCount != null && packet.peopleCount !== existing.syncedPeopleCount) {
    return true;
  }
  if (existing.syncedDemographic != null && demographicKey(packet) !== existing.syncedDemographic) return true;
  if (!packet.hasLocation && Number.isFinite(existing.heardLat)) {
    if (!Number.isFinite(existing.syncedHeardLat)) return true;
    return haversineMeters(existing.syncedHeardLat, existing.syncedHeardLng, existing.heardLat, existing.heardLng)
      > RELAY_LOCATION_UPDATE_METERS;
  }
  if (packet.hasLocation) {
    if (!Number.isFinite(existing.syncedLat) || !Number.isFinite(existing.syncedLng)) return true;
    if (haversineMeters(existing.syncedLat, existing.syncedLng, packet.lat, packet.lng) > RELAY_LOCATION_UPDATE_METERS) {
      return true;
    }
  }
  return false;
}

/** Vị trí của chính máy này, dùng thay cho phao chưa bắt được GPS mà nó nghe thấy. */
function listenerPosition() {
  if (rescuer.position) return rescuer.position;
  const { active, config } = citizen;
  return active && config && (config.lat !== 0 || config.lng !== 0) ? { lat: config.lat, lng: config.lng } : null;
}

/** Giữ vị trí nơi nghe phao rõ nhất: đó là chỗ gần phao nhất. */
function heardPosition(existing, rssi) {
  const known = Number.isFinite(existing?.heardLat);
  const position = listenerPosition();
  const stronger = typeof rssi === 'number' && rssi > (existing?.heardRssi ?? -Infinity);
  if (position && (!known || stronger)) {
    return { heardLat: position.lat, heardLng: position.lng, heardRssi: typeof rssi === 'number' ? rssi : null };
  }
  return known ? { heardLat: existing.heardLat, heardLng: existing.heardLng, heardRssi: existing.heardRssi ?? null } : {};
}

/** Ghi nhớ một gói SOS đã nghe được để chuyển tiếp lên máy chủ. */
function rememberForRelay(packet, rssi, options = {}) {
  const existing = relayQueue[packet.sosId];
  if (existing?.status === 'RESOLVED' || existing?.status === 'CANCELLED') return;
  const isNew = !existing;
  const heard = packet.hasLocation || options.isOwnBeacon ? {} : heardPosition(existing, rssi);
  const dirtyUpdate = hasSignificantSosChange(existing && { ...existing, ...heard }, packet);
  const meta = relayMetaCache[packet.sosId] || {};
  const contactPhone = options.contactPhone || meta.contactPhone || existing?.contactPhone || '';
  const citizenId = options.citizenId || meta.citizenId || existing?.citizenId || null;
  // null = chưa nghe được; chuỗi rỗng = người gửi không điền.
  const need = options.need || meta.need || existing?.need || null;
  const contactName = options.contactName ?? meta.contactName ?? existing?.contactName ?? null;
  const description = options.description ?? meta.description ?? existing?.description ?? null;
  relayQueue[packet.sosId] = {
    sosId: packet.sosId,
    hex_packet: packet.hexString,
    rssi: typeof rssi === 'number' ? rssi : existing?.rssi ?? null,
    status: 'PENDING',
    note: existing?.note || '',
    heardAt: Date.now(),
    packetAt: Date.now(), // lúc nghe được gói, để máy chủ không lấy gói cũ đè gói mới
    ...heard,
    syncedHeardLat: existing?.syncedHeardLat ?? null,
    syncedHeardLng: existing?.syncedHeardLng ?? null,
    isOwnBeacon: Boolean(options.isOwnBeacon || existing?.isOwnBeacon),
    contactPhone,
    citizenId,
    need,
    contactName,
    description,
    syncedStatus: dirtyUpdate ? null : (existing?.syncedStatus || null),
    syncedLat: existing?.syncedLat ?? null,
    syncedLng: existing?.syncedLng ?? null,
    syncedSeverity: existing?.syncedSeverity ?? null,
    syncedPeopleCount: existing?.syncedPeopleCount ?? null,
    syncedDemographic: existing?.syncedDemographic ?? null,
  };
  // Gói SOS tới vài lần mỗi giây: chỉ ghi xuống bộ nhớ máy khi có phao mới hoặc có cập nhật cần sync lại.
  if (isNew || dirtyUpdate) {
    ensureQueueLoaded().then(persistQueue);
  }
}

export async function getOfflineQueueCount() {
  await ensureQueueLoaded();
  return pendingCount();
}

export async function getOfflineQueueItems() {
  await ensureQueueLoaded();
  return Object.values(relayQueue)
    .filter((e) => e.status !== e.syncedStatus)
    .sort((a, b) => (b.heardAt || 0) - (a.heardAt || 0))
    .map((e) => ({
      sosId: e.sosId,
      status: e.status,
      heardAt: e.heardAt,
      rssi: e.rssi,
      isOwnBeacon: Boolean(e.isOwnBeacon),
      note: e.note || '',
    }));
}

/** Cứu hộ đánh dấu đã cứu xong một nạn nhân (lưu cục bộ, đồng bộ sau). */
export async function markVictimResolvedOffline(sosSignal, note = 'Đã đưa lên ca-nô an toàn') {
  assertRescuerAuthorized();
  triggerHaptic('warning');
  await ensureQueueLoaded();
  const existing = relayQueue[sosSignal.sosId];
  relayQueue[sosSignal.sosId] = {
    ...existing, // giữ SĐT / tài khoản nạn nhân đã nhận được
    sosId: sosSignal.sosId,
    hex_packet: sosSignal.hex,
    rssi: typeof sosSignal.smoothedRSSI === 'number' ? Math.round(sosSignal.smoothedRSSI) : null,
    status: 'RESOLVED',
    note: `[Cứu hộ Ngoại tuyến] ${note}`,
    heardAt: Date.now(),
    packetAt: sosSignal.lastSeen || existing?.packetAt || Date.now(),
    syncedStatus: existing?.syncedStatus || null,
  };
  rescuer.signals.delete(sosSignal.sosId);
  persistQueue();
  syncAfterCurrent(); // lượt đang gửi (nếu có) chưa mang "đã cứu"

  // Phát lệnh BLE báo cho máy nạn nhân tự tắt phao (không chặn việc lưu hồ sơ nếu phát thất bại).
  const resolvedPacket = encodeResolvedPacket({
    targetId: sosSignal.sosId,
    senderRole: SENDER_ROLE.RESCUER,
    lat: rescuer.position?.lat,
    lng: rescuer.position?.lng,
    signingKey: bleAuthContext.signingKey,
  });
  await transmit(resolvedPacket.hexString).catch(() => {});

  return pendingCount();
}

/**
 * Đẩy các gói SOS đang chờ lên máy chủ. An toàn khi gọi lặp lại: máy chủ chống trùng
 * theo ID phao. Trả về { success, syncedCount, ... } và không bao giờ ném lỗi.
 */
export function syncOfflineQueueToBackend() {
  if (!syncInFlight) {
    syncInFlight = runSync().finally(() => { syncInFlight = null; });
  }
  return syncInFlight;
}

async function runSync() {
  try {
    await ensureQueueLoaded();
    // Máy chủ chỉ nhận "đã cứu" từ tài khoản đội: đã đăng xuất thì giữ lại chờ đăng nhập, không gửi để bị bỏ qua.
    const canResolve = !bleAuthContext.enforced || bleAuthContext.role === 'RESCUER';
    const batch = Object.values(relayQueue)
      .filter((e) => e.status !== e.syncedStatus && (canResolve || e.status !== 'RESOLVED' || e.ownerSecret))
      .slice(0, SYNC_BATCH_SIZE)
      .map((e) => ({ ...e }));
    if (batch.length === 0) return { success: true, syncedCount: 0, empty: true };

    const data = await apiClient('/rescue_operations/sos/bulk-offline-sync/', {
      method: 'POST',
      body: JSON.stringify({
        device_id: await getDeviceId(),
        packets: batch.map(({ hex_packet, rssi, status, note, contactPhone, citizenId, need, contactName, description, isOwnBeacon, ownerSecret, packetAt, heardAt, heardLat, heardLng }) => ({
          hex_packet,
          age_seconds: Math.max(0, Math.round((Date.now() - (packetAt || heardAt)) / 1000)),
          ...(Number.isFinite(heardLat) && Number.isFinite(heardLng) ? { heard_lat: heardLat, heard_lng: heardLng } : {}),
          rssi,
          status,
          note,
          ...(contactPhone ? { contact_phone: contactPhone } : {}),
          ...(citizenId ? { citizen_id: citizenId } : {}),
          ...(need ? { emergency_type: need } : {}),
          ...(contactName ? { contact_name: contactName } : {}),
          ...(description != null ? { description } : {}),
          ...(isOwnBeacon ? { is_own_beacon: true } : {}),
          ...(status !== 'PENDING' && ownerSecret ? { owner_secret: ownerSecret } : {}),
        })),
      }),
    });

    const retryIndexes = new Set((data.rejected || []).filter((r) => r.retry).map((r) => r.index));
    const invalidIndexes = new Set((data.rejected || []).filter((r) => !r.retry).map((r) => r.index));
    const itemByIndex = new Map((data.synced_items || []).map((i) => [i.index, i]));
    const resolveIgnored = (data.synced_items || []).filter((i) => i.resolve_ignored).length;

    batch.forEach((sent, index) => {
      const current = relayQueue[sent.sosId];
      if (!current || retryIndexes.has(index)) return;
      if (invalidIndexes.has(index)) {
        delete relayQueue[sent.sosId]; // gói hỏng: bỏ hẳn, không gửi lại mãi
        return;
      }
      // Máy chủ bản cũ chưa biết lệnh hủy: giữ lại để gửi lại sau, không coi là đã hủy.
      if (sent.status === 'CANCELLED' && itemByIndex.get(index)?.cancel_ignored === undefined) return;
      // Nếu trong lúc gửi mục này đã đổi trạng thái (vd. vừa đánh dấu đã cứu) thì lần sau gửi tiếp.
      // Máy chủ chưa nhận "đã cứu" (phiên đăng nhập hết hạn, máy chủ bản cũ): giữ lại để gửi tiếp.
      if (itemByIndex.get(index)?.resolve_ignored) return;
      // Vừa nghe thêm tên, số hoặc mô tả trong lúc gửi: để lần sau gửi bổ sung.
      if (relayInfoKey(current) === relayInfoKey(sent)) current.syncedStatus = sent.status;
      const decoded = decodePacket(sent.hex_packet);
      if (decoded.isValid && decoded.type === PACKET_TYPE.SOS) {
        if (decoded.hasLocation) {
          current.syncedLat = decoded.lat;
          current.syncedLng = decoded.lng;
        } else if (Number.isFinite(sent.heardLat)) {
          current.syncedHeardLat = sent.heardLat;
          current.syncedHeardLng = sent.heardLng;
        }
        current.syncedSeverity = decoded.severity;
        current.syncedPeopleCount = decoded.peopleCount;
        current.syncedDemographic = demographicKey(decoded);
      }
    });
    persistQueue();

    return {
      success: true,
      syncedCount: data.synced_count || 0,
      rejectedCount: invalidIndexes.size,
      resolveIgnored,
      remaining: pendingCount(),
    };
  } catch (err) {
    return { success: false, error: err?.message || 'Lỗi kết nối', offline: err?.status === 0 };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SỰ KIỆN & SUBSCRIPTION
// ─────────────────────────────────────────────────────────────────────────────

const subscribe = (set) => (callback) => {
  set.add(callback);
  return () => set.delete(callback);
};

export const subscribeToPing = subscribe(listeners.onPing);
export const subscribeToResolved = subscribe(listeners.onResolved);
export const subscribeToPingAck = subscribe(listeners.onPingAck);
export const subscribeToBeaconChange = subscribe(listeners.onBeaconChange);
export const subscribeToPulse = subscribe(listeners.onPulse);
export const subscribeToDiscovered = subscribe(listeners.onDiscovered);
export const subscribeToChatMessage = subscribe(listeners.onChatMessage);
export const subscribeToQueueChange = subscribe(listeners.onQueueChange);
