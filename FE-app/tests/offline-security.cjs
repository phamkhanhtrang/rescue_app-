const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

function loadModule(file, imports = {}, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const code = babel.transformSync(source, {
    configFile: false,
    babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => imports[name], Date, ...globals });
  return exports;
}

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

const offlineSession = loadModule('src/services/offlineSession.js', {}, { atob: (s) => Buffer.from(s, 'base64').toString('utf8') });
const protocol = loadModule('src/services/bleProtocol.js');

const KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const WRONG_KEY_HEX = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

test('offlineSession allows valid offline session when access expired but refresh and status are active', () => {
  const now = 1_700_000_000_000;
  const access = makeJwt({ role: 'RESCUER', exp: Math.floor((now - 60_000) / 1000) });
  const refresh = makeJwt({ role: 'RESCUER', exp: Math.floor((now + 7 * 86_400_000) / 1000) });
  const info = { id: 'u-1', full_name: 'Đội A', account_status: 'ACTIVE', rescuer_profile: { status: 'ACTIVE' } };
  const meta = offlineSession.buildOfflineSessionMeta({ role: 'RESCUER', userInfo: info, refreshToken: refresh, now: now - 3600_000 });

  const res = offlineSession.evaluateOfflineSession({
    storedToken: access,
    storedRefresh: refresh,
    storedRole: 'RESCUER',
    storedInfo: info,
    offlineMeta: meta,
    now,
  });
  assert.equal(res.status, 'VALID_OFFLINE');
  assert.equal(offlineSession.canAccessRescuerRadar({ userRole: 'RESCUER', userInfo: info, offlineMeta: meta, isOfflineSession: true, now }), true);
});

test('offlineSession rejects expired refresh, stale grace period, or non-active rescuer', () => {
  const now = 1_700_000_000_000;
  const expiredAccess = makeJwt({ role: 'RESCUER', exp: Math.floor((now - 60_000) / 1000) });
  const expiredRefresh = makeJwt({ role: 'RESCUER', exp: Math.floor((now - 1000) / 1000) });
  const validRefresh = makeJwt({ role: 'RESCUER', exp: Math.floor((now + 86_400_000) / 1000) });
  const activeRescuer = { id: 'u-1', account_status: 'ACTIVE', rescuer_profile: { status: 'ACTIVE' } };

  const expRes = offlineSession.evaluateOfflineSession({
    storedToken: expiredAccess,
    storedRefresh: expiredRefresh,
    storedRole: 'RESCUER',
    storedInfo: activeRescuer,
    offlineMeta: offlineSession.buildOfflineSessionMeta({ role: 'RESCUER', userInfo: activeRescuer, refreshToken: expiredRefresh, now: now - 5000 }),
    now,
  });
  assert.equal(expRes.status, 'EXPIRED');

  const staleRes = offlineSession.evaluateOfflineSession({
    storedToken: expiredAccess,
    storedRefresh: validRefresh,
    storedRole: 'RESCUER',
    storedInfo: activeRescuer,
    offlineMeta: offlineSession.buildOfflineSessionMeta({ role: 'RESCUER', userInfo: activeRescuer, refreshToken: validRefresh, now: now - 15 * 86_400_000 }),
    now,
  });
  assert.equal(staleRes.status, 'EXPIRED');

  const pendingRescuer = { id: 'u-2', account_status: 'PENDING', rescuer_profile: { status: 'PENDING' } };
  assert.equal(offlineSession.canAccessRescuerRadar({ userRole: 'RESCUER', userInfo: pendingRescuer }), false);
  assert.equal(offlineSession.canAccessRescuerRadar({ userRole: 'CITIZEN', userInfo: { id: 'u-3', account_status: 'ACTIVE' } }), false);
});

test('bleProtocol v3 signs 24-byte packets with HMAC-SHA256 and rejects wrong verifyKey', () => {
  const ping = protocol.encodePingPacket({
    targetId: 999,
    senderRole: protocol.SENDER_ROLE.RESCUER,
    lat: 16.05,
    lng: 108.2,
    nonce: 42,
    signingKey: KEY_HEX,
  });
  assert.equal(ping.byteLength, 24);
  const ok = protocol.decodePacket(ping.hexString, { verifyKey: KEY_HEX });
  assert.equal(ok.isValid, true);
  assert.equal(ok.version, 3);
  assert.equal(ok.macValid, true);

  const bad = protocol.decodePacket(ping.hexString, { verifyKey: WRONG_KEY_HEX });
  assert.equal(bad.isValid, false);
});

test('bleGridService blocks citizen from rescuer actions and rejects unverified or spam PINGs', async () => {
  const storage = new Map();
  let airHandler = null;
  const service = loadModule(
    'src/services/bleGridService.js',
    {
      '@react-native-async-storage/async-storage': {
        getItem: async (k) => storage.get(k) ?? null,
        setItem: async (k, v) => { storage.set(k, v); },
        removeItem: async (k) => { storage.delete(k); },
      },
      'react-native': { Platform: { OS: 'ios' } },
      'expo-haptics': { notificationAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Error: 0, Warning: 1 }, ImpactFeedbackStyle: { Medium: 0 } },
      'expo-av': { Audio: { setAudioModeAsync: async () => {}, Sound: { createAsync: async () => ({ sound: { replayAsync: async () => {}, stopAsync: async () => {}, unloadAsync: async () => {} } }) } } },
      './apiClient': { apiClient: async () => ({}) },
      './bleTransport': {
        getDeviceId: async () => 'dev-1',
        getTransport: () => ({
          name: 'FAKE',
          isSimulated: false,
          prepare: async () => ({ ok: true }),
          advertise: async () => {},
          stopAdvertise: async () => {},
          startScan: async (cb) => { airHandler = cb; },
          stopScan: async () => { airHandler = null; },
        }),
      },
      './bleProtocol': protocol,
      '../utils/safeRemove': { safeRemove: sub => sub?.remove() },
      '../../assets/sounds/sonar_beep.wav': 1,
      '../../assets/sounds/alarm_siren.wav': 2,
    },
    { setTimeout, clearTimeout, setInterval, clearInterval }
  );

  // Citizen cannot invoke rescuer operations
  service.setBleAuthContext({ role: 'CITIZEN', accountStatus: 'ACTIVE', verifyKey: KEY_HEX });
  await assert.rejects(service.startRescuerScanner(() => {}), /Đội cứu hộ/);
  await assert.rejects(service.sendRemotePing(123), /Đội cứu hộ/);
  await assert.rejects(service.sendQuickChatMessage('RESCUER', 101, 123), /Đội cứu hộ/);
  await assert.rejects(service.markVictimResolvedOffline({ sosId: 123 }), /Đội cứu hộ/);

  // Citizen beacon ignores unsigned v2 PING and wrong-key v3 PING, accepts valid v3 PING once per cooldown
  let pingCount = 0;
  service.subscribeToPing(() => { pingCount += 1; });
  const beacon = await service.startCitizenBeacon({ lat: 16.05, lng: 108.2 });

  const unsignedV2 = protocol.encodePingPacket({ targetId: beacon.sosId, nonce: 1 }).hexString;
  airHandler({ hex: unsignedV2, rssi: -60 });
  assert.equal(pingCount, 0);

  const forgedV3 = protocol.encodePingPacket({ targetId: beacon.sosId, nonce: 2, signingKey: WRONG_KEY_HEX }).hexString;
  airHandler({ hex: forgedV3, rssi: -60 });
  assert.equal(pingCount, 0);

  const validV3 = protocol.encodePingPacket({ targetId: beacon.sosId, nonce: 3, signingKey: KEY_HEX }).hexString;
  airHandler({ hex: validV3, rssi: -60 });
  assert.equal(pingCount, 1);

  // Cooldown suppresses immediate second valid PING
  const validV3Second = protocol.encodePingPacket({ targetId: beacon.sosId, nonce: 4, signingKey: KEY_HEX }).hexString;
  airHandler({ hex: validV3Second, rssi: -60 });
  assert.equal(pingCount, 1);

  await service.stopCitizenBeacon();
});

test('bleProtocol v3 signs TEXT chunks and rejects tampered or unsigned rescuer TEXT when verifyKey is set', () => {
  const encoded = protocol.encodeTextChunks({
    targetId: 777,
    text: 'Cứu hộ đang vào ngõ',
    senderRole: protocol.SENDER_ROLE.RESCUER,
    msgId: 12,
    signingKey: KEY_HEX,
  });
  assert.ok(encoded.packets.length >= 2);
  const okParts = encoded.packets.map((p) => protocol.decodePacket(p.hexString, { verifyKey: KEY_HEX }));
  assert.ok(okParts.every((p) => p.isValid && p.version === 3 && p.macValid === true));

  const badParts = encoded.packets.map((p) => protocol.decodePacket(p.hexString, { verifyKey: WRONG_KEY_HEX }));
  assert.ok(badParts.every((p) => !p.isValid));
});
