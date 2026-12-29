/**
 * src/services/bleProtocol.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Giao thức nhị phân 0xGP v2 cho cứu nạn ngoại tuyến qua BLE Advertising.
 * File này chỉ chứa logic thuần (không phụ thuộc React Native) để test được bằng Node.
 *
 * Mọi gói tin dài 20 bytes, nằm vừa trong Service Data của gói quảng bá BLE 31 bytes:
 * [0..1]   Magic: 0x47 0x50 ('G','P')
 * [2]      4 bit cao = phiên bản (2), 4 bit thấp = loại gói (1 SOS, 2 PING, 3 MSG)
 * [3..6]   ID phao cứu sinh (uint32 BE). Với PING/MSG: ID phao đích, 0xFFFFFFFF = tất cả
 * [7]      SOS: nhân khẩu (bit0 già, bit1 trẻ, bit2 thương tích, bit3..7 số người)
 *          PING: hành động (1 = còi + đèn)      MSG: mã tin nhắn soạn sẵn
 * [8]      SOS: mức độ 1..3                     PING/MSG: vai trò người gửi (1 dân, 2 cứu hộ)
 * [9..12]  Vĩ độ người gửi  Float32 BE
 * [13..16] Kinh độ người gửi Float32 BE
 * [17..18] Bộ đếm uint16 BE. SOS: số phút từ lúc bật phao. PING/MSG: số ngẫu nhiên chống trùng
 * [19]     CRC-8 (đa thức 0x07) của byte 0..18
 *
 * Gói 16 bytes đời cũ (v1, không CRC) vẫn giải mã được để tương thích dữ liệu đã lưu.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const BLE_MAGIC_HEADER = [0x47, 0x50];
export const PROTOCOL_VERSION = 2;
export const PROTOCOL_VERSION_V3 = 3;
export const PACKET_LENGTH = 20;
export const PACKET_LENGTH_V3 = 24;
export const LEGACY_PACKET_LENGTH = 16;
export const BROADCAST_ID = 0xffffffff;

// UUID 16-bit dùng làm khoá Service Data (dạng đầy đủ để truyền cho Android).
export const GP_SERVICE_UUID = '00004750-0000-1000-8000-00805f9b34fb';

export const PACKET_TYPE = { SOS: 1, PING: 2, MSG: 3, TEXT: 4, RESOLVED: 5, META: 6 };
export const META_KIND = { PHONE: 1, USER_UUID: 2, INFO: 3 };
// Loại nhu cầu, trùng mã với form SOS gửi qua mạng. Vị trí trong mảng + 1 là mã phát qua sóng.
export const BEACON_NEEDS = ['RESCUE', 'MEDICAL', 'FOOD', 'OTHER'];
export const INFO_NAME_MAX_BYTES = 30;
export const INFO_DESCRIPTION_MAX_BYTES = 72;
const INFO_CHUNK_BYTES = 13;
const INFO_MAX_CHUNKS = 8;
export const SENDER_ROLE = { CITIZEN: 1, RESCUER: 2 };
export const TEXT_CHUNK_PAYLOAD_BYTES = 10;
export const TEXT_CHUNK_PAYLOAD_BYTES_V2 = 12;
export const TEXT_MAX_CHUNKS = 5;
export const TEXT_MAX_BYTES = TEXT_CHUNK_PAYLOAD_BYTES * TEXT_MAX_CHUNKS; // 50 bytes UTF-8

export const DEFAULT_TX_POWER = -59; // RSSI kỳ vọng ở 1 mét
export const DEFAULT_PATH_LOSS_EXPONENT = 3.0; // môi trường nhiều vật cản / mặt nước

// Tin nhắn soạn sẵn: chỉ truyền 1 byte mã, hai phía tự tra ra câu chữ.
export const CITIZEN_MESSAGES = [
  { code: 6, text: 'Đang ở trên mái nhà' },
  { code: 7, text: 'Nước đang dâng nhanh' },
  { code: 8, text: 'Có người bị thương' },
  { code: 1, text: 'Đang ở gác lửng sau nhà' },
  { code: 2, text: 'Cửa cuốn kẹt không mở được' },
  { code: 3, text: 'Có trẻ nhỏ bị sốt cao' },
  { code: 4, text: 'Đã hết sạch nước uống' },
  { code: 5, text: 'Gia đình an toàn, đang chờ ca-nô' },
];

export const RESCUER_MESSAGES = [
  { code: 101, text: 'Ca-nô đã tới đầu ngõ' },
  { code: 102, text: 'Hãy giơ cao đèn flash / vẫy khăn' },
  { code: 103, text: 'Giữ nguyên vị trí, đang tiếp cận gác lửng' },
  { code: 104, text: 'Đã đưa áo phao vào cửa sổ' },
  { code: 105, text: 'Toàn bộ gia đình bình tĩnh, ưu tiên trẻ em' },
];

// Máy nạn nhân tự trả lời lệnh gọi còi bằng gói MSG mang một trong các mã này.
export const PING_ACK = { SIREN: 90, MUTED: 91, COOLDOWN: 92 };

const MESSAGE_TEXT = {
  [PING_ACK.SIREN]: 'Máy đã nhận lệnh, đang hú còi',
  [PING_ACK.MUTED]: 'Máy đã nhận lệnh nhưng đang tắt âm còi',
  [PING_ACK.COOLDOWN]: 'Máy vừa hú còi, chưa hú lại',
};
[...CITIZEN_MESSAGES, ...RESCUER_MESSAGES].forEach((m) => { MESSAGE_TEXT[m.code] = m.text; });

export function messageTextForCode(code) {
  return MESSAGE_TEXT[code] || `Tin nhắn mã #${code}`;
}

// ─── Tiện ích byte ───────────────────────────────────────────────────────────

export function crc8(bytes, length = bytes.length) {
  let crc = 0;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

export function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return hex;
}

export function hexToBytes(hex) {
  const clean = String(hex || '').replace(/[^0-9A-Fa-f]/g, '');
  const bytes = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  return bytes;
}

/** Sinh ID phao 32-bit ngẫu nhiên, tránh 0 và giá trị "tất cả". */
export function generateBeaconId() {
  return 1 + Math.floor(Math.random() * (BROADCAST_ID - 1));
}

export function generateNonce() {
  return Math.floor(Math.random() * 0x10000);
}

function toUint32(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), BROADCAST_ID) >>> 0;
}

// ─── SHA-256 & HMAC-SHA256 thuần JS cho gói v3 ────────────────────────────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function sha256(data) {
  const msg = data instanceof Uint8Array ? data : new Uint8Array(data);
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i], false);
  return out;
}

/** Khoá bí mật của chủ phao: chỉ gửi lên máy chủ khi chính chủ báo đã an toàn. */
export function generateBeaconSecret() {
  const bytes = new Uint8Array(16);
  const webCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (webCrypto?.getRandomValues) {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytesToHex(bytes);
}

/** ID phao suy ra từ khoá bí mật. Phải khớp sos_id_from_secret() ở backend. */
export function beaconIdFromSecret(secretHex) {
  const digest = sha256(utf8ToBytes(`gp-beacon:${String(secretHex).toUpperCase()}`));
  return new DataView(digest.buffer).getUint32(0, false);
}

/** Tạo cặp { sosId, secret }, tránh ID 0 và giá trị "tất cả". */
export function generateBeaconIdentity() {
  for (;;) {
    const secret = generateBeaconSecret();
    const sosId = beaconIdFromSecret(secret);
    if (sosId !== 0 && sosId !== BROADCAST_ID) return { sosId, secret };
  }
}

function keyToBytes(key) {
  if (!key) return null;
  if (key instanceof Uint8Array) return key;
  if (typeof key === 'string') return hexToBytes(key);
  return null;
}

export function computePacketMac(payload19, key) {
  const rawKey = keyToBytes(key);
  if (!rawKey || rawKey.length === 0) return null;
  const k = rawKey.length > 64 ? sha256(rawKey) : rawKey;
  const ipad = new Uint8Array(64 + payload19.length);
  const opad = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  ipad.set(payload19, 64);
  opad.set(sha256(ipad), 64);
  return sha256(opad).subarray(0, 4);
}

function buildPacket(type, id, byte7, byte8, lat, lng, counter, signingKey = null) {
  const macKey = keyToBytes(signingKey);
  const isV3 = Boolean(macKey && macKey.length >= 16);
  const len = isV3 ? PACKET_LENGTH_V3 : PACKET_LENGTH;
  const version = isV3 ? PROTOCOL_VERSION_V3 : PROTOCOL_VERSION;
  const buffer = new ArrayBuffer(len);
  const view = new DataView(buffer);
  view.setUint8(0, BLE_MAGIC_HEADER[0]);
  view.setUint8(1, BLE_MAGIC_HEADER[1]);
  view.setUint8(2, ((version & 0x0f) << 4) | (type & 0x0f));
  view.setUint32(3, toUint32(id), false);
  view.setUint8(7, byte7 & 0xff);
  view.setUint8(8, byte8 & 0xff);
  view.setFloat32(9, Number(lat) || 0, false);
  view.setFloat32(13, Number(lng) || 0, false);
  view.setUint16(17, Math.min(Math.max(Math.floor(Number(counter) || 0), 0), 0xffff), false);
  const bytes = new Uint8Array(buffer);
  if (isV3) {
    const mac = computePacketMac(bytes.subarray(0, 19), macKey);
    bytes.set(mac, 19);
    bytes[23] = crc8(bytes, 23);
  } else {
    bytes[19] = crc8(bytes, 19);
  }
  return bytes;
}

// ─── Mã hoá ──────────────────────────────────────────────────────────────────

export function encodeSOSPacket({
  sosId,
  peopleCount = 1,
  hasElderly = false,
  hasChildren = false,
  hasInjury = false,
  severity = 2,
  lat = 0,
  lng = 0,
  minutesActive = 0,
  signingKey = null,
}) {
  const id = toUint32(sosId) || generateBeaconId();
  const count = Math.min(Math.max(parseInt(peopleCount, 10) || 1, 1), 31);
  const sev = Math.min(Math.max(parseInt(severity, 10) || 2, 1), 3);
  let demo = (count & 0x1f) << 3;
  if (hasElderly) demo |= 0x01;
  if (hasChildren) demo |= 0x02;
  if (hasInjury) demo |= 0x04;

  const bytes = buildPacket(PACKET_TYPE.SOS, id, demo, sev, lat, lng, minutesActive, signingKey);
  const hexString = bytesToHex(bytes);
  return { uint8Array: bytes, hexString, byteLength: bytes.length, decodedSummary: decodePacket(bytes) };
}

export function encodePingPacket({ targetId = BROADCAST_ID, senderRole = SENDER_ROLE.RESCUER, lat = 0, lng = 0, nonce, signingKey = null }) {
  const bytes = buildPacket(PACKET_TYPE.PING, targetId, 1, senderRole, lat, lng, nonce ?? generateNonce(), signingKey);
  return { uint8Array: bytes, hexString: bytesToHex(bytes), byteLength: bytes.length };
}

export function encodeMessagePacket({ targetId = BROADCAST_ID, code, senderRole, lat = 0, lng = 0, nonce, signingKey = null }) {
  const bytes = buildPacket(PACKET_TYPE.MSG, targetId, code, senderRole, lat, lng, nonce ?? generateNonce(), signingKey);
  return { uint8Array: bytes, hexString: bytesToHex(bytes), byteLength: bytes.length };
}

export function encodeResolvedPacket({ targetId, senderRole = SENDER_ROLE.RESCUER, lat = 0, lng = 0, nonce, signingKey = null }) {
  const bytes = buildPacket(PACKET_TYPE.RESOLVED, targetId, 1, senderRole, lat, lng, nonce ?? generateNonce(), signingKey);
  return { uint8Array: bytes, hexString: bytesToHex(bytes), byteLength: bytes.length };
}

export function uuidToBytes(uuid) {
  const clean = String(uuid || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 32) return null;
  return hexToBytes(clean);
}

export function bytesToUuid(bytes16) {
  if (!bytes16 || bytes16.length !== 16) return null;
  const h = bytesToHex(bytes16).toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * Mã hoá metadata liên kết (SĐT khách hoặc UUID tài khoản) gắn với `sosId`
 * thành 1..2 gói 20 bytes (PACKET_TYPE.META) để phát kèm phao SOS.
 */
export function encodeMetaPackets({ sosId, phone = '', userId = '' }) {
  const id = toUint32(sosId);
  if (!id) return [];
  const packets = [];

  const cleanPhone = String(phone || '').replace(/[^0-9]/g, '').slice(0, 11);
  if (cleanPhone.length >= 7) {
    const buf = new ArrayBuffer(PACKET_LENGTH);
    const view = new DataView(buf);
    view.setUint8(0, BLE_MAGIC_HEADER[0]);
    view.setUint8(1, BLE_MAGIC_HEADER[1]);
    view.setUint8(2, ((PROTOCOL_VERSION & 0x0f) << 4) | (PACKET_TYPE.META & 0x0f));
    view.setUint32(3, id, false);
    view.setUint8(7, META_KIND.PHONE);
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < cleanPhone.length; i++) {
      bytes[8 + i] = cleanPhone.charCodeAt(i);
    }
    bytes[19] = crc8(bytes, 19);
    packets.push({ metaKind: META_KIND.PHONE, uint8Array: bytes, hexString: bytesToHex(bytes), byteLength: PACKET_LENGTH });
  }

  const uuidBytes = uuidToBytes(userId);
  if (uuidBytes) {
    for (let part = 0; part < 2; part++) {
      const buf = new ArrayBuffer(PACKET_LENGTH);
      const view = new DataView(buf);
      view.setUint8(0, BLE_MAGIC_HEADER[0]);
      view.setUint8(1, BLE_MAGIC_HEADER[1]);
      view.setUint8(2, ((PROTOCOL_VERSION & 0x0f) << 4) | (PACKET_TYPE.META & 0x0f));
      view.setUint32(3, id, false);
      view.setUint8(7, ((META_KIND.USER_UUID & 0x0f) << 4) | (part & 0x0f));
      const bytes = new Uint8Array(buf);
      bytes.set(uuidBytes.subarray(part * 8, part * 8 + 8), 8);
      bytes[19] = crc8(bytes, 19);
      packets.push({ metaKind: META_KIND.USER_UUID, partIndex: part, uint8Array: bytes, hexString: bytesToHex(bytes), byteLength: PACKET_LENGTH });
    }
  }

  return packets;
}

/**
 * Loại nhu cầu, tên khách và mô tả của phao: 1..8 gói META 24 bytes.
 * [7] loại META + số thứ tự mảnh, [8] mã kiểm của cả nội dung (đổi nội dung thì đổi mã),
 * [9] nhu cầu + tổng số mảnh, [10..22] nội dung "tên\\nmô tả", [23] CRC-8.
 * Trả về [] nếu không có gì để phát.
 */
export function encodeInfoPackets({ sosId, need = null, name = '', description = '' }) {
  const id = toUint32(sosId);
  const clean = (text, max) => truncateUtf8(String(text || '').replace(/\s+/g, ' '), max).text;
  const cleanName = clean(name, INFO_NAME_MAX_BYTES);
  const cleanDescription = clean(description, INFO_DESCRIPTION_MAX_BYTES);
  const needCode = BEACON_NEEDS.indexOf(need) + 1;
  if (!id || (!needCode && !cleanName && !cleanDescription)) return [];

  const blob = utf8ToBytes(`${cleanName}\n${cleanDescription}`);
  const total = Math.ceil(blob.length / INFO_CHUNK_BYTES);
  const packets = [];
  for (let part = 0; part < total; part++) {
    const bytes = new Uint8Array(PACKET_LENGTH_V3);
    bytes[0] = BLE_MAGIC_HEADER[0];
    bytes[1] = BLE_MAGIC_HEADER[1];
    bytes[2] = (PROTOCOL_VERSION << 4) | PACKET_TYPE.META;
    new DataView(bytes.buffer).setUint32(3, id, false);
    bytes[7] = (META_KIND.INFO << 4) | part;
    bytes[8] = crc8(blob);
    bytes[9] = (needCode << 4) | total;
    bytes.set(blob.subarray(part * INFO_CHUNK_BYTES, (part + 1) * INFO_CHUNK_BYTES), 10);
    bytes[23] = crc8(bytes, 23);
    packets.push({ metaKind: META_KIND.INFO, partIndex: part, uint8Array: bytes, hexString: bytesToHex(bytes), byteLength: PACKET_LENGTH_V3 });
  }
  return packets;
}

/** Ghép các mảnh INFO; null nếu còn thiếu mảnh hoặc mảnh lẫn từ hai nội dung khác nhau. */
export function joinInfoParts(parts, total, infoId) {
  const joined = [];
  for (let i = 0; i < total; i++) {
    if (!parts[i]) return null;
    joined.push(...parts[i]);
  }
  const end = joined.indexOf(0); // mảnh cuối được đệm bằng byte 0
  const blob = new Uint8Array(end < 0 ? joined : joined.slice(0, end));
  if (crc8(blob) !== infoId) return null;
  const [name, description = ''] = bytesToUtf8(blob).split('\n');
  return { name, description };
}

/** Mã hoá chuỗi UTF-8 thuần JS (chạy được cả trong Hermes/Node VM). */
export function utf8ToBytes(str) {
  const s = String(str || '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

/** Giải mã Uint8Array UTF-8 về chuỗi thuần JS. */
export function bytesToUtf8(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if ((b1 & 0xe0) === 0xc0 && i < bytes.length) {
      const b2 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if ((b1 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if ((b1 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      const cp = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
    }
  }
  return out;
}

/** Cắt chuỗi theo giới hạn byte UTF-8 mà không làm vỡ ký tự có dấu. */
export function truncateUtf8(str, maxBytes = TEXT_MAX_BYTES) {
  let out = '';
  let used = 0;
  for (const ch of String(str || '').trim()) {
    const len = utf8ToBytes(ch).length;
    if (used + len > maxBytes) break;
    out += ch;
    used += len;
  }
  return { text: out, byteLength: used };
}

/**
 * Mã hoá tin nhắn chữ tự do (tối đa 50 bytes UTF-8) thành 1..5 gói 24 bytes (PACKET_TYPE.TEXT).
 * Hỗ trợ ký HMAC-SHA256 rút gọn 2 bytes (v3) khi có `signingKey`.
 */
export function encodeTextChunks({ targetId = BROADCAST_ID, text, senderRole, msgId, signingKey = null }) {
  const { text: truncatedText, byteLength } = truncateUtf8(text, TEXT_MAX_BYTES);
  if (!truncatedText || byteLength === 0) {
    throw new Error('Nội dung tin nhắn không được để trống.');
  }
  const macKey = keyToBytes(signingKey);
  const isV3 = Boolean(macKey && macKey.length >= 16);
  const version = isV3 ? PROTOCOL_VERSION_V3 : PROTOCOL_VERSION;
  const payloadMax = isV3 ? TEXT_CHUNK_PAYLOAD_BYTES : TEXT_CHUNK_PAYLOAD_BYTES_V2;
  const utf8 = utf8ToBytes(truncatedText);
  const totalChunks = Math.min(Math.ceil(utf8.length / payloadMax), TEXT_MAX_CHUNKS);
  const id = (Number.isFinite(msgId) ? msgId : (1 + Math.floor(Math.random() * 254))) & 0xff;
  const packets = [];

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * payloadMax;
    const slice = utf8.subarray(start, Math.min(start + payloadMax, utf8.length));
    const buf = new ArrayBuffer(PACKET_LENGTH_V3);
    const view = new DataView(buf);
    view.setUint8(0, BLE_MAGIC_HEADER[0]);
    view.setUint8(1, BLE_MAGIC_HEADER[1]);
    view.setUint8(2, ((version & 0x0f) << 4) | (PACKET_TYPE.TEXT & 0x0f));
    view.setUint32(3, toUint32(targetId), false);
    view.setUint8(7, senderRole & 0xff);
    view.setUint8(8, id);
    view.setUint8(9, ((idx & 0x0f) << 4) | (totalChunks & 0x0f));
    view.setUint8(10, slice.length & 0xff);
    const bytes = new Uint8Array(buf);
    bytes.set(slice, 11);
    if (isV3) {
      const mac = computePacketMac(bytes.subarray(0, 21), macKey);
      bytes[21] = mac[0];
      bytes[22] = mac[1];
    }
    bytes[23] = crc8(bytes, 23);
    packets.push({ chunkIndex: idx, uint8Array: bytes, hexString: bytesToHex(bytes) });
  }

  return { msgId: id, totalChunks, byteLength, truncatedText, packets };
}

// ─── Giải mã ─────────────────────────────────────────────────────────────────

function toBytes(input) {
  if (typeof input === 'string') return hexToBytes(input);
  if (input instanceof Uint8Array) return input;
  if (Array.isArray(input)) return new Uint8Array(input);
  return null;
}

function round6(value) {
  return Math.round(value * 1000000) / 1000000;
}

export function isValidCoordinate(lat, lng) {
  return (
    Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function decodeDemographics(byte) {
  return {
    hasElderly: (byte & 0x01) !== 0,
    hasChildren: (byte & 0x02) !== 0,
    hasInjury: (byte & 0x04) !== 0,
    peopleCount: Math.max((byte >> 3) & 0x1f, 1),
  };
}

/**
 * Giải mã một gói 0xGP (v3 24 bytes, v2 20 bytes hoặc v1 16 bytes).
 * Luôn trả về object có `isValid`; gói hỏng không ném lỗi.
 */
export function decodePacket(input, options = {}) {
  const bytes = toBytes(input);
  if (!bytes) return { isValid: false, error: 'Dữ liệu đầu vào không hợp lệ' };
  if (bytes.length < LEGACY_PACKET_LENGTH) return { isValid: false, error: 'Gói tin ngắn hơn 16 bytes' };
  if (bytes[0] !== BLE_MAGIC_HEADER[0] || bytes[1] !== BLE_MAGIC_HEADER[1]) {
    return { isValid: false, error: 'Sai header định danh 0xGP' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // v1: 16 bytes, chỉ có SOS, không CRC.
  if (bytes.length < PACKET_LENGTH) {
    const lat = round6(view.getFloat32(8, false));
    const lng = round6(view.getFloat32(12, false));
    return {
      isValid: true,
      version: 1,
      type: PACKET_TYPE.SOS,
      sosId: view.getUint32(2, false),
      ...decodeDemographics(bytes[6]),
      severity: Math.min(Math.max(bytes[7], 1), 3),
      lat,
      lng,
      hasLocation: isValidCoordinate(lat, lng),
      minutesActive: 0,
      hexString: bytesToHex(bytes.subarray(0, LEGACY_PACKET_LENGTH)),
    };
  }

  const version = bytes[2] >> 4;
  const type = bytes[2] & 0x0f;
  let packetLen = PACKET_LENGTH;
  let macValid = null;

  if (version === PROTOCOL_VERSION_V3) {
    if (bytes.length < PACKET_LENGTH_V3) {
      return { isValid: false, error: 'Gói tin v3 ngắn hơn 24 bytes' };
    }
    packetLen = PACKET_LENGTH_V3;
    if (crc8(bytes, 23) !== bytes[23]) {
      return { isValid: false, error: 'Sai CRC (gói tin bị nhiễu)' };
    }
    if (type === PACKET_TYPE.TEXT) {
      if (options?.verifyKey) {
        const expectedMac = computePacketMac(bytes.subarray(0, 21), options.verifyKey);
        if (!expectedMac || expectedMac[0] !== bytes[21] || expectedMac[1] !== bytes[22]) {
          return { isValid: false, error: 'Sai chữ ký xác thực TEXT BLE v3' };
        }
        macValid = true;
      }
      const chunkIndex = bytes[9] >> 4;
      const totalChunks = bytes[9] & 0x0f;
      const chunkLen = Math.min(bytes[10], TEXT_CHUNK_PAYLOAD_BYTES);
      if (totalChunks < 1 || totalChunks > TEXT_MAX_CHUNKS || chunkIndex >= totalChunks) {
        return { isValid: false, error: 'Chỉ số mảnh TEXT không hợp lệ' };
      }
      return {
        isValid: true,
        version,
        type: PACKET_TYPE.TEXT,
        macValid,
        targetId: view.getUint32(3, false),
        senderRole: bytes[7],
        msgId: bytes[8],
        chunkIndex,
        totalChunks,
        chunkBytes: bytes.subarray(11, 11 + chunkLen),
        hasLocation: false,
        hexString: bytesToHex(bytes.subarray(0, PACKET_LENGTH_V3)),
      };
    }
    if (options?.verifyKey) {
      const expectedMac = computePacketMac(bytes.subarray(0, 19), options.verifyKey);
      const matches = expectedMac && expectedMac.every((b, idx) => b === bytes[19 + idx]);
      if (!matches) {
        return { isValid: false, error: 'Sai chữ ký xác thực BLE v3' };
      }
      macValid = true;
    }
  } else if (version === PROTOCOL_VERSION) {
    if (type === PACKET_TYPE.TEXT) {
      if (bytes.length < PACKET_LENGTH_V3) {
        return { isValid: false, error: 'Gói tin TEXT ngắn hơn 24 bytes' };
      }
      if (crc8(bytes, 23) !== bytes[23]) {
        return { isValid: false, error: 'Sai CRC (gói tin TEXT bị nhiễu)' };
      }
      const chunkIndex = bytes[9] >> 4;
      const totalChunks = bytes[9] & 0x0f;
      const chunkLen = Math.min(bytes[10], TEXT_CHUNK_PAYLOAD_BYTES_V2);
      if (totalChunks < 1 || totalChunks > TEXT_MAX_CHUNKS || chunkIndex >= totalChunks) {
        return { isValid: false, error: 'Chỉ số mảnh TEXT không hợp lệ' };
      }
      return {
        isValid: true,
        version,
        type: PACKET_TYPE.TEXT,
        macValid: null,
        targetId: view.getUint32(3, false),
        senderRole: bytes[7],
        msgId: bytes[8],
        chunkIndex,
        totalChunks,
        chunkBytes: bytes.subarray(11, 11 + chunkLen),
        hasLocation: false,
        hexString: bytesToHex(bytes.subarray(0, PACKET_LENGTH_V3)),
      };
    }
    if (type === PACKET_TYPE.META && bytes[7] >> 4 === META_KIND.INFO) {
      const total = bytes[9] & 0x0f;
      const partIndex = bytes[7] & 0x0f;
      if (bytes.length < PACKET_LENGTH_V3 || crc8(bytes, 23) !== bytes[23]
        || total < 1 || total > INFO_MAX_CHUNKS || partIndex >= total) {
        return { isValid: false, error: 'Gói thông tin phao không hợp lệ' };
      }
      return {
        isValid: true,
        version,
        type,
        sosId: view.getUint32(3, false),
        metaKind: META_KIND.INFO,
        partIndex,
        totalParts: total,
        infoId: bytes[8],
        need: BEACON_NEEDS[(bytes[9] >> 4) - 1] || null,
        infoPart: bytes.slice(10, 23),
        hasLocation: false,
        hexString: bytesToHex(bytes.subarray(0, PACKET_LENGTH_V3)),
      };
    }
    if (crc8(bytes, 19) !== bytes[19]) {
      return { isValid: false, error: 'Sai CRC (gói tin bị nhiễu)' };
    }
    if (type === PACKET_TYPE.META) {
      const sosId = view.getUint32(3, false);
      const tag = bytes[7];
      if (tag === META_KIND.PHONE) {
        let phone = '';
        for (let i = 8; i <= 18; i++) {
          if (bytes[i] === 0) break;
          phone += String.fromCharCode(bytes[i]);
        }
        return {
          isValid: true,
          version,
          type: PACKET_TYPE.META,
          sosId,
          metaKind: META_KIND.PHONE,
          phone,
          hasLocation: false,
          hexString: bytesToHex(bytes.subarray(0, PACKET_LENGTH)),
        };
      }
      if ((tag >> 4) === META_KIND.USER_UUID) {
        const partIndex = tag & 0x0f;
        if (partIndex > 1) return { isValid: false, error: 'Chỉ số mảnh UUID không hợp lệ' };
        return {
          isValid: true,
          version,
          type: PACKET_TYPE.META,
          sosId,
          metaKind: META_KIND.USER_UUID,
          partIndex,
          uuidPart: bytes.subarray(8, 16),
          hasLocation: false,
          hexString: bytesToHex(bytes.subarray(0, PACKET_LENGTH)),
        };
      }
      return { isValid: false, error: 'Loại metadata BLE không hỗ trợ' };
    }
  } else {
    return { isValid: false, error: `Phiên bản giao thức ${version} không hỗ trợ` };
  }

  const lat = round6(view.getFloat32(9, false));
  const lng = round6(view.getFloat32(13, false));
  const base = {
    isValid: true,
    version,
    type,
    macValid,
    lat,
    lng,
    hasLocation: isValidCoordinate(lat, lng),
    hexString: bytesToHex(bytes.subarray(0, packetLen)),
  };
  const id = view.getUint32(3, false);
  const counter = view.getUint16(17, false);

  if (type === PACKET_TYPE.SOS) {
    return {
      ...base,
      sosId: id,
      ...decodeDemographics(bytes[7]),
      severity: Math.min(Math.max(bytes[8], 1), 3),
      minutesActive: counter,
    };
  }
  if (type === PACKET_TYPE.PING) {
    return { ...base, targetId: id, action: bytes[7], senderRole: bytes[8], nonce: counter };
  }
  if (type === PACKET_TYPE.MSG) {
    return {
      ...base,
      targetId: id,
      code: bytes[7],
      text: messageTextForCode(bytes[7]),
      senderRole: bytes[8],
      nonce: counter,
    };
  }
  if (type === PACKET_TYPE.RESOLVED) {
    return { ...base, targetId: id, action: bytes[7], senderRole: bytes[8], nonce: counter };
  }
  return { isValid: false, error: `Loại gói ${type} không hỗ trợ` };
}

/** Giữ tên cũ: chỉ chấp nhận gói SOS. */
export function decodeSOSPacket(input) {
  const packet = decodePacket(input);
  if (packet.isValid && packet.type !== PACKET_TYPE.SOS) {
    return { isValid: false, error: 'Không phải gói SOS' };
  }
  return packet;
}

/** Gói PING/MSG có nhắm tới phao `myId` không. */
export function isAddressedTo(packet, myId) {
  return packet.targetId === BROADCAST_ID || (myId != null && packet.targetId === myId);
}

// ─── RSSI & hình học ─────────────────────────────────────────────────────────

/** Ước lượng cự ly (mét) từ RSSI. Trả về null khi không có RSSI thật. */
export function calculateDistance(rssi, txPower = DEFAULT_TX_POWER, n = DEFAULT_PATH_LOSS_EXPONENT) {
  if (typeof rssi !== 'number' || Number.isNaN(rssi) || rssi >= 0) return null;
  const dist = Math.pow(10, (txPower - rssi) / (10 * n));
  return Math.min(Math.max(Math.round(dist * 10) / 10, 0.5), 100.0);
}

/** Trung bình động hàm mũ để làm mượt RSSI. */
export function smoothRSSI(currentSmoothed, newRSSI, alpha = 0.35) {
  if (typeof newRSSI !== 'number' || Number.isNaN(newRSSI)) return currentSmoothed ?? null;
  if (currentSmoothed === null || currentSmoothed === undefined || Number.isNaN(currentSmoothed)) {
    return newRSSI;
  }
  return Math.round((alpha * newRSSI + (1 - alpha) * currentSmoothed) * 10) / 10;
}

const toRad = (deg) => (deg * Math.PI) / 180;

/** Khoảng cách Haversine giữa hai toạ độ, tính bằng mét. */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Góc phương vị từ điểm 1 tới điểm 2: 0° = Bắc, tăng theo chiều kim đồng hồ. */
export function bearingDegrees(lat1, lng1, lat2, lng2) {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const COMPASS_LABELS = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];

export function compassLabel(bearing) {
  if (typeof bearing !== 'number' || Number.isNaN(bearing)) return '';
  return COMPASS_LABELS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

/**
 * Gộp hai nguồn đo cự ly thành số hiển thị.
 * GPS (sai số 5–10m) đáng tin ở xa; RSSI đáng tin hơn ở chặng cuối dưới ~15m.
 */
export function resolveDistance(gpsDistanceM, rssiDistanceM, nearThresholdM = 15) {
  const hasGps = typeof gpsDistanceM === 'number';
  const hasRssi = typeof rssiDistanceM === 'number';
  if (hasGps && hasRssi) {
    return gpsDistanceM <= nearThresholdM || rssiDistanceM <= nearThresholdM
      ? { distanceM: rssiDistanceM, source: 'RSSI' }
      : { distanceM: gpsDistanceM, source: 'GPS' };
  }
  if (hasGps) return { distanceM: gpsDistanceM, source: 'GPS' };
  if (hasRssi) return { distanceM: rssiDistanceM, source: 'RSSI' };
  return { distanceM: null, source: null };
}
