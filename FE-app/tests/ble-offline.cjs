const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

function loadModule(file, imports = {}, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const code = babel.transformSync(source, { configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs'] }).code;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => imports[name], Date, ...globals });
  return exports;
}

const protocol = loadModule('src/services/bleProtocol.js');

// ─── Giao thức ───────────────────────────────────────────────────────────────

test('SOS packet round-trips through 20 bytes with CRC', () => {
  const { hexString, byteLength } = protocol.encodeSOSPacket({
    sosId: 3000000123, peopleCount: 4, hasElderly: true, hasInjury: true,
    severity: 3, lat: 16.0544, lng: 108.2022, minutesActive: 17,
  });
  assert.equal(byteLength, 20);
  assert.equal(hexString.length, 40);
  assert.ok(hexString.startsWith('475021'));
  const p = protocol.decodePacket(hexString);
  assert.equal(p.isValid, true);
  assert.equal(p.type, protocol.PACKET_TYPE.SOS);
  assert.equal(p.sosId, 3000000123);
  assert.equal(p.peopleCount, 4);
  assert.deepEqual([p.hasElderly, p.hasChildren, p.hasInjury], [true, false, true]);
  assert.equal(p.severity, 3);
  assert.equal(p.minutesActive, 17);
  assert.equal(p.hasLocation, true);
  assert.ok(Math.abs(p.lat - 16.0544) < 1e-4 && Math.abs(p.lng - 108.2022) < 1e-4);
});

test('a single flipped bit is rejected by the CRC', () => {
  const { hexString } = protocol.encodeSOSPacket({ sosId: 42, lat: 16, lng: 108 });
  const corrupted = hexString.slice(0, 10) + (hexString[10] === '0' ? '1' : '0') + hexString.slice(11);
  assert.equal(protocol.decodePacket(corrupted).isValid, false);
  assert.equal(protocol.decodePacket('DEADBEEF').isValid, false);
  assert.equal(protocol.decodePacket('00'.repeat(20)).isValid, false);
});

test('legacy 16-byte packets still decode; missing GPS is flagged', () => {
  const legacy = protocol.decodePacket('47500001595C250341806F6D42D86788');
  assert.equal(legacy.isValid, true);
  assert.equal(legacy.version, 1);
  assert.equal(legacy.sosId, 88412);
  assert.equal(legacy.peopleCount, 4);

  const noGps = protocol.decodePacket(protocol.encodeSOSPacket({ sosId: 7 }).hexString);
  assert.equal(noGps.hasLocation, false);
});

test('PING and MSG carry target, role and message code', () => {
  const ping = protocol.decodePacket(protocol.encodePingPacket({ targetId: 555, lat: 16, lng: 108, nonce: 9 }).hexString);
  assert.equal(ping.type, protocol.PACKET_TYPE.PING);
  assert.equal(ping.senderRole, protocol.SENDER_ROLE.RESCUER);
  assert.equal(protocol.isAddressedTo(ping, 555), true);
  assert.equal(protocol.isAddressedTo(ping, 556), false);

  const all = protocol.decodePacket(protocol.encodePingPacket({}).hexString);
  assert.equal(protocol.isAddressedTo(all, 556), true);

  const msg = protocol.decodePacket(protocol.encodeMessagePacket({
    targetId: 555, code: 103, senderRole: protocol.SENDER_ROLE.RESCUER }).hexString);
  assert.equal(msg.type, protocol.PACKET_TYPE.MSG);
  assert.equal(msg.text, 'Giữ nguyên vị trí, đang tiếp cận gác lửng');
  assert.equal(protocol.decodeSOSPacket(msg.hexString).isValid, false);
});

test('distance helpers: RSSI, haversine, bearing and source selection', () => {
  assert.equal(protocol.calculateDistance(null), null);
  assert.equal(protocol.calculateDistance(-59), 1);
  assert.ok(protocol.calculateDistance(-89) > protocol.calculateDistance(-70));
  assert.equal(protocol.smoothRSSI(null, -70), -70);
  assert.equal(protocol.smoothRSSI(-70, null), -70);

  // 0.001° vĩ độ ≈ 111 m về phía Bắc.
  const north = protocol.haversineMeters(16, 108, 16.001, 108);
  assert.ok(Math.abs(north - 111.2) < 1);
  assert.ok(Math.abs(protocol.bearingDegrees(16, 108, 16.001, 108)) < 0.5);
  assert.ok(Math.abs(protocol.bearingDegrees(16, 108, 16, 108.001) - 90) < 0.5);
  assert.equal(protocol.compassLabel(135), 'Đông Nam');

  assert.deepEqual({ ...protocol.resolveDistance(42, 30) }, { distanceM: 42, source: 'GPS' });
  assert.deepEqual({ ...protocol.resolveDistance(12, 6) }, { distanceM: 6, source: 'RSSI' });
  assert.deepEqual({ ...protocol.resolveDistance(40, null) }, { distanceM: 40, source: 'GPS' });
  assert.deepEqual({ ...protocol.resolveDistance(null, null) }, { distanceM: null, source: null });
});

test('META packets encode and decode guest phone and user UUID', () => {
  const sampleUuid = '12345678-9abc-def0-1234-56789abcdef0';
  const metaPkts = protocol.encodeMetaPackets({
    sosId: 424242,
    phone: '0901234567',
    userId: sampleUuid,
  });
  assert.equal(metaPkts.length, 3); // 1 phone + 2 UUID parts
  const decodedPhone = protocol.decodePacket(metaPkts[0].hexString);
  assert.equal(decodedPhone.isValid, true);
  assert.equal(decodedPhone.type, protocol.PACKET_TYPE.META);
  assert.equal(decodedPhone.sosId, 424242);
  assert.equal(decodedPhone.phone, '0901234567');

  const p0 = protocol.decodePacket(metaPkts[1].hexString);
  const p1 = protocol.decodePacket(metaPkts[2].hexString);
  assert.equal(p0.isValid, true);
  assert.equal(p1.isValid, true);
  const full = new Uint8Array(16);
  full.set(p0.uuidPart, 0);
  full.set(p1.uuidPart, 8);
  assert.equal(protocol.bytesToUuid(full), sampleUuid);
});

// ─── Luồng phao ↔ radar ↔ đồng bộ, với "không gian vô tuyến" giả trong bộ nhớ ──

const SPEEDUP = 200; // 1 giây trong service = 5 ms trong test
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function createAir() {
  const stations = [];
  return {
    transportFor(name) {
      const station = { name, advertising: {}, onPacket: null };
      stations.push(station);
      const deliver = () => stations.forEach(listener => {
        if (!listener.onPacket) return;
        stations.forEach(sender => {
          if (sender === listener) return;
          Object.values(sender.advertising).forEach(hex => listener.onPacket({ hex, rssi: -100 }));
        });
      });
      return {
        name: 'FAKE', isSimulated: false, deliver,
        prepare: async () => ({ ok: true }),
        advertise: async (slot, hex) => { station.advertising[slot] = hex; deliver(); },
        stopAdvertise: async slot => { delete station.advertising[slot]; },
        startScan: async onPacket => { station.onPacket = onPacket; deliver(); },
        stopScan: async () => { station.onPacket = null; },
      };
    },
  };
}

// Đồng hồ chạy nhanh bằng bộ hẹn giờ, dùng khi test cần đợi các mốc tính theo Date.now().
const startedAt = Date.now();
class FastDate extends Date {
  static now() { return startedAt + (Date.now() - startedAt) * SPEEDUP; }
}

function loadService(name, air, api, globals = {}) {
  const storage = new Map();
  const transport = air.transportFor(name);
  const sounds = { played: 0 };
  const service = loadModule('src/services/bleGridService.js', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: {
      getItem: async k => (storage.has(k) ? storage.get(k) : null),
      setItem: async (k, v) => { storage.set(k, v); },
      removeItem: async k => { storage.delete(k); },
    } },
    'react-native': { Platform: { OS: 'web' } },
    'expo-haptics': {},
    'expo-av': { Audio: {
      setAudioModeAsync: async () => {},
      Sound: { createAsync: async () => {
        sounds.played += 1;
        return { sound: { replayAsync: async () => {}, stopAsync: async () => {}, unloadAsync: async () => {} } };
      } },
    } },
    './apiClient': { apiClient: api },
    './bleTransport': { getTransport: () => transport, getDeviceId: async () => `device-${name}` },
    './bleProtocol': protocol,
    '../utils/safeRemove': { safeRemove: sub => sub?.remove() },
  }, {
    setTimeout: (fn, ms) => setTimeout(fn, (ms || 0) / SPEEDUP),
    // unref: còn tin chưa gửi thì service thử lại mãi, không được giữ tiến trình test.
    setInterval: (fn, ms) => setInterval(fn, Math.max(1, (ms || 0) / SPEEDUP)).unref(),
    clearTimeout, clearInterval, Promise, Math, Number, JSON, Map, Set, Object, console, ...globals,
  });
  return { service, transport, sounds, storage };
}

test('beacon is found by the radar, ping and messages cross, rescue is synced once', async () => {
  const air = createAir();
  const uploads = [];
  let online = false;
  const api = async (endpoint, options) => {
    if (!online) { const e = new Error('offline'); e.status = 0; throw e; }
    const body = JSON.parse(options.body);
    uploads.push(body);
    return { synced_count: body.packets.length, synced_items: body.packets.map((p, index) => ({ index })), rejected: [] };
  };
  const citizen = loadService('citizen', air, api);
  const rescuer = loadService('rescuer', air, api);

  try {
  // Người dân bật phao; cứu hộ đứng cách ~111 m về phía Nam và bắt đầu quét.
  const beacon = await citizen.service.startCitizenBeacon({ peopleCount: 3, hasChildren: true, severity: 3, lat: 16.001, lng: 108 });
  assert.equal(beacon.isActive, true);
  rescuer.service.setRescuerPosition({ lat: 16, lng: 108 });
  let signals = [];
  await rescuer.service.startRescuerScanner(list => { signals = list; });
  await wait(30);

  assert.equal(signals.length, 1);
  const found = signals[0];
  assert.equal(found.sosId, beacon.sosId);
  assert.equal(found.peopleCount, 3);
  assert.equal(found.hasChildren, true);
  assert.equal(typeof found.contactPhone, 'string');
  assert.equal(found.distanceSource, 'GPS');
  assert.ok(Math.abs(found.gpsDistanceM - 111.2) < 1.5);
  assert.ok(found.bearing <= 1 || found.bearing >= 359);
  assert.equal(found.smoothedRSSI, -100);
  assert.ok(found.rssiDistanceM > 15);

  // PING tới đúng phao: còi hú đúng một lần dù gói tin được nghe lặp lại.
  const pings = [];
  citizen.service.subscribeToPing(p => pings.push(p));
  await rescuer.service.sendRemotePing(beacon.sosId);
  citizen.transport.deliver();
  citizen.transport.deliver();
  await wait(20);
  assert.equal(pings.length, 1);
  assert.ok(Math.abs(pings[0].rescuerDistanceM - 111) <= 2);
  assert.equal(citizen.sounds.played, 1);

  // PING tới phao khác thì bị bỏ qua.
  await wait(60);
  await rescuer.service.sendRemotePing(beacon.sosId + 1);
  await wait(20);
  assert.equal(pings.length, 1);

  // Tin nhắn hai chiều.
  await wait(60);
  await rescuer.service.sendQuickChatMessage('RESCUER', 101, beacon.sosId);
  await wait(60);
  await citizen.service.sendQuickChatMessage('CITIZEN', 3);
  await wait(60);
  const citizenChat = await citizen.service.getQuickChatHistory();
  const rescuerChat = await rescuer.service.getQuickChatHistory();
  // So sánh qua JSON vì mảng được tạo trong realm khác của vm.
  assert.equal(JSON.stringify(citizenChat.map(m => [m.senderRole, m.text, m.mine])), JSON.stringify([
    ['CITIZEN', 'Có trẻ nhỏ bị sốt cao', true],
    ['RESCUER', 'Ca-nô đã tới đầu ngõ', false],
  ]));
  assert.equal(JSON.stringify(rescuerChat.map(m => [m.senderRole, m.sosId, m.mine])), JSON.stringify([
    ['CITIZEN', beacon.sosId, false],
    ['RESCUER', beacon.sosId, true],
  ]));

  // Mất mạng: đánh dấu đã cứu vẫn được lưu, đồng bộ báo offline và giữ nguyên hàng đợi.
  assert.equal(await rescuer.service.getOfflineQueueCount(), 1);
  await rescuer.service.markVictimResolvedOffline(found, 'Đã cứu 3 người');
  const failed = await rescuer.service.syncOfflineQueueToBackend();
  assert.equal(failed.success, false);
  assert.equal(failed.offline, true);
  assert.equal(await rescuer.service.getOfflineQueueCount(), 1);
  await wait(15);
  assert.equal(signals.length, 0, 'phao đã cứu phải biến mất khỏi radar');

  // Có mạng: gửi đúng một hồ sơ RESOLVED, lần sau không gửi lại.
  online = true;
  const ok = await rescuer.service.syncOfflineQueueToBackend();
  assert.equal(ok.success, true);
  assert.equal(ok.syncedCount, 1);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].device_id, 'device-rescuer');
  assert.equal(uploads[0].packets[0].status, 'RESOLVED');
  assert.equal(protocol.decodePacket(uploads[0].packets[0].hex_packet).sosId, beacon.sosId);
  assert.equal(await rescuer.service.getOfflineQueueCount(), 0);
  const again = await rescuer.service.syncOfflineQueueToBackend();
  assert.equal(again.empty, true);

  // Máy nạn nhân cũng tự gửi SOS của chính mình (trạng thái PENDING) khi có mạng.
  const own = await citizen.service.syncOfflineQueueToBackend();
  assert.equal(own.success, true);
  assert.equal(uploads[uploads.length - 1].packets[0].status, 'PENDING');

  await citizen.service.stopCitizenBeacon();
  assert.equal(citizen.service.getCitizenBeaconState().isActive, false);
  } finally {
    // Dọn mọi timer để tiến trình test thoát được kể cả khi có assert thất bại.
    await citizen.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('beacon identity is derived from its secret (same vector as backend tests)', () => {
  const secret = '00112233445566778899AABBCCDDEEFF';
  const expected = require('node:crypto').createHash('sha256').update(`gp-beacon:${secret}`).digest().readUInt32BE(0);
  assert.equal(protocol.beaconIdFromSecret(secret), expected);
  const identity = protocol.generateBeaconIdentity();
  assert.equal(protocol.beaconIdFromSecret(identity.secret), identity.sosId);
});

test('ping is acknowledged: siren, cooldown, then muted still alerts the citizen', async () => {
  const air = createAir();
  const offline = async () => { const e = new Error('offline'); e.status = 0; throw e; };
  const citizen = loadService('citizen', air, offline);
  const rescuer = loadService('rescuer', air, offline);
  const muted = loadService('muted', air, offline);
  try {
    const a = await citizen.service.startCitizenBeacon({ lat: 16, lng: 108 });
    const b = await muted.service.startCitizenBeacon({ lat: 16, lng: 108 });
    muted.service.setCitizenPingMuted(true);
    const acks = [];
    const chats = [];
    rescuer.service.subscribeToPingAck(x => acks.push([x.sosId, x.code]));
    rescuer.service.subscribeToChatMessage(m => chats.push(m));
    await rescuer.service.startRescuerScanner(() => {});
    await rescuer.service.sendRemotePing(a.sosId);
    await wait(120);
    await rescuer.service.sendRemotePing(a.sosId);
    await wait(120);
    await rescuer.service.sendRemotePing(b.sosId);
    await wait(120);
    const { SIREN, MUTED, COOLDOWN } = protocol.PING_ACK;
    assert.deepEqual(acks, [[a.sosId, SIREN], [a.sosId, COOLDOWN], [b.sosId, MUTED]]);
    assert.equal(chats.length, 0);
    assert.equal(muted.sounds.played, 0);
    assert.equal(muted.service.getCitizenBeaconState().ping.muted, true);
    muted.service.dismissCitizenPing();
    assert.equal(muted.service.getCitizenBeaconState().ping, null);
  } finally {
    await citizen.service.stopCitizenBeacon();
    await muted.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('bluetooth turned off mid-broadcast is reported and recovers with the same beacon', async () => {
  const air = createAir();
  const offline = async () => { const e = new Error('offline'); e.status = 0; throw e; };
  const { service, transport } = loadService('citizen', air, offline);
  let status = { ok: true };
  transport.getStatus = () => status;
  try {
    const started = await service.startCitizenBeacon({ lat: 16, lng: 108 });
    status = { ok: false, reason: 'Bluetooth đang tắt.' };
    await wait(60);
    assert.equal(service.getCitizenBeaconState().fault, 'Bluetooth đang tắt.');
    assert.equal(service.getCitizenBeaconState().isActive, true);
    let adverts = 0;
    const advertise = transport.advertise.bind(transport);
    transport.advertise = (...args) => { if (args[0] === 'sos') adverts += 1; return advertise(...args); };
    status = { ok: true };
    await wait(120);
    const state = service.getCitizenBeaconState();
    assert.equal(state.fault, null);
    assert.equal(state.sosId, started.sosId);
    assert.ok(adverts >= 1);
  } finally {
    await service.stopCitizenBeacon();
  }
});

test('phone goes on air with the beacon: account number when logged in, typed number for guests', async () => {
  const api = async () => { const e = new Error('offline'); e.status = 0; throw e; };
  const account = { enforced: false, role: 'CITIZEN', userId: '12345678-9abc-def0-1234-56789abcdef0', userPhone: '+84 901 234 567' };
  const run = async (auth, steps) => {
    const air = createAir();
    const { service } = loadService('citizen', air, api);
    const heard = [];
    await air.transportFor('ear').startScan(({ hex }) => {
      const p = protocol.decodePacket(hex);
      if (p.type === protocol.PACKET_TYPE.META) heard.push(p.phone || 'uuid');
    });
    service.setBleAuthContext(auth);
    await service.setCitizenContactPhone('0999999999');
    try {
      await service.startCitizenBeacon({ lat: 16, lng: 108 });
      await steps(service, heard);
    } finally {
      await service.stopCitizenBeacon();
    }
  };

  await run(account, async (service, heard) => {
    await wait(100);
    assert.deepEqual([...new Set(heard)].sort(), ['0901234567', 'uuid'], 'không phát số khách của người khác');

    // Đổi tài khoản khi gói số cũ còn chờ trong hàng: số cũ không được phát ra nữa.
    const busy = service.sendQuickChatMessage('CITIZEN', 3);
    const update = service.updateCitizenConfig({ peopleCount: 2 });
    await busy;
    await update;
    service.setBleAuthContext({ ...account, userId: '99999999-9abc-def0-1234-56789abcdef0', userPhone: '0907777777' });
    heard.length = 0;
    await wait(100);
    assert.ok(!heard.includes('0901234567'));
  });
  await run({ enforced: false }, async (_service, heard) => {
    await wait(60);
    assert.deepEqual([...new Set(heard)], ['0999999999']);
  });
});

test('editing keeps the beacon ID; "safe" cancels with the secret, "stop only" keeps the SOS', async () => {
  const air = createAir();
  const uploads = [];
  let supportsCancel = true;
  const api = async (_endpoint, options) => {
    const { packets } = JSON.parse(options.body);
    uploads.push(...packets);
    return { synced_count: packets.length, rejected: [],
      synced_items: packets.map((p, index) => ({ index, ...(supportsCancel ? { cancel_ignored: false } : {}) })) };
  };
  const { service, storage } = loadService('citizen', air, api);
  const first = await service.startCitizenBeacon({ peopleCount: 1, lat: 16, lng: 108 });
  await wait(20);
  const edited = await service.updateCitizenConfig({ peopleCount: 5, hasInjury: true });
  await wait(20);
  assert.equal(edited.sosId, first.sosId);
  const lastEdit = protocol.decodePacket(uploads.at(-1).hex_packet);
  assert.deepEqual([lastEdit.sosId, lastEdit.peopleCount, lastEdit.hasInjury], [first.sosId, 5, true]);

  uploads.length = 0;
  await service.stopCitizenBeacon();
  await wait(20);
  assert.equal(uploads.filter(p => p.status === 'CANCELLED').length, 0);

  const second = await service.startCitizenBeacon({ lat: 16, lng: 108 });
  assert.notEqual(second.sosId, first.sosId);
  await wait(20);
  supportsCancel = false; // backend chưa nâng cấp: phải giữ lại lệnh hủy
  await service.stopCitizenBeacon({ cancelSos: true });
  await wait(20);
  assert.equal(await service.getOfflineQueueCount(), 1);
  supportsCancel = true;
  await service.syncOfflineQueueToBackend();
  assert.equal(await service.getOfflineQueueCount(), 0);
  const cancel = uploads.at(-1);
  assert.equal(cancel.status, 'CANCELLED');
  assert.equal(protocol.beaconIdFromSecret(cancel.owner_secret), second.sosId);
  assert.ok(uploads.filter(p => p.status !== 'CANCELLED').every(p => !p.owner_secret));
  assert.equal(JSON.parse(storage.get('gp_ble_my_beacon_v2')).isActive, false);
});

test('radar zooms in as the target gets closer without flapping; old messages show their date', () => {
  const { autoRange, stepRange } = loadModule('src/utils/radarRange.js');
  let range = null;
  const seen = [180, 90, 40, 15, 6].map(d => (range = autoRange(d, range)));
  assert.deepEqual(seen, [300, 150, 75, 30, 10]);
  assert.equal(autoRange(8.6, 10), 20);
  assert.equal(autoRange(8.4, 20), 20);
  assert.equal(autoRange(null, 30), 30);
  assert.equal(stepRange(50, -1), 30);
  assert.equal(stepRange(10, -1), 10);
  const { formatChatTime } = loadModule('src/utils/chatTime.js');
  const now = new Date(2026, 11, 29, 9, 0).getTime();
  assert.equal(formatChatTime({ ts: new Date(2026, 11, 29, 8, 5).getTime() }, now), '08:05');
  assert.equal(formatChatTime({ ts: new Date(2026, 11, 28, 14, 30).getTime() }, now), 'Hôm qua 14:30');
  assert.equal(formatChatTime({ ts: new Date(2026, 11, 2, 14, 30).getTime() }, now), '02/12 14:30');
  assert.equal(formatChatTime({ sentAt: '14:30' }, now), 'Tin cũ, 14:30');
});

test('distance is rounded and the trend ignores noise and source changes', () => {
  const { formatDistance, addDistanceSample, distanceTrend, beaconName } = loadModule('src/utils/beaconDisplay.js');
  assert.equal(formatDistance(12.3), '12 m');
  assert.equal(formatDistance(0.5), '1 m');
  assert.equal(formatDistance(1540), '1,5 km');
  assert.equal(formatDistance(null), null);
  assert.equal(beaconName(2760201478), 'Phao #1478');
  const run = (values, source = 'RSSI') => values.reduce(
    (h, d, i) => addDistanceSample(h, { distanceM: d, distanceSource: source }, i * 1000), []);
  assert.equal(distanceTrend(run([20, 19, 17, 15, 13, 11, 10])), 'closer');
  assert.equal(distanceTrend(run([10, 11, 13, 15, 17, 19, 20])), 'farther');
  assert.equal(distanceTrend(run([10, 10.5, 9.8, 10.2, 10, 10.4, 9.9])), null);
  assert.equal(distanceTrend(run([20, 10])), null);
  const switched = addDistanceSample(run([20, 19, 17, 15, 13, 11]), { distanceM: 60, distanceSource: 'GPS' }, 6000);
  assert.equal(switched.length, 1);
});

test('citizen cannot send messages without an active beacon; transport errors surface', async () => {
  const air = createAir();
  const lonely = loadService('lonely', air, async () => ({}));
  await assert.rejects(() => lonely.service.sendQuickChatMessage('CITIZEN', 1), /bật phao/);

  lonely.transport.prepare = async () => ({ ok: false, reason: 'Bluetooth đang tắt.' });
  await assert.rejects(() => lonely.service.startCitizenBeacon({ lat: 16, lng: 108 }), /Bluetooth đang tắt/);
  await assert.rejects(() => lonely.service.startRescuerScanner(() => {}), /Bluetooth đang tắt/);
});

test('free-text BLE messages up to 48 bytes chunk and reassemble between citizen and rescuer', async () => {
  const sample = 'Nhà ngập tầng 1, có 2 trẻ nhỏ';
  const encoded = protocol.encodeTextChunks({
    targetId: 9999,
    text: sample,
    senderRole: protocol.SENDER_ROLE.CITIZEN,
    msgId: 42,
  });
  assert.ok(encoded.totalChunks >= 2 && encoded.totalChunks <= 4);
  assert.ok(encoded.byteLength <= protocol.TEXT_MAX_BYTES);

  const decodedParts = encoded.packets.map(p => protocol.decodePacket(p.hexString));
  assert.ok(decodedParts.every(d => d.isValid && d.type === protocol.PACKET_TYPE.TEXT));

  const air = createAir();
  const citizen = loadService('citizen-txt', air, async () => ({}));
  const rescuer = loadService('rescuer-txt', air, async () => ({}));
  const rescuerChats = [];
  const citizenChats = [];
  rescuer.service.subscribeToChatMessage(m => rescuerChats.push(m));
  citizen.service.subscribeToChatMessage(m => citizenChats.push(m));

  try {
    const beacon = await citizen.service.startCitizenBeacon({ peopleCount: 3, lat: 16.05, lng: 108.2 });
    await rescuer.service.startRescuerScanner(() => {});

    await citizen.service.sendFreeTextChatMessage('CITIZEN', sample);
    await wait(80);
    assert.ok(rescuerChats.some(m => m.senderRole === 'CITIZEN' && m.text === sample));

    await rescuer.service.sendFreeTextChatMessage('RESCUER', 'Ca-nô đang tới đầu ngõ', beacon.sosId);
    await wait(80);
    assert.ok(citizenChats.some(m => m.senderRole === 'RESCUER' && m.text === 'Ca-nô đang tới đầu ngõ'));
  } finally {
    await citizen.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('chat history filters by sosId, single-advertiser fallback pauses sos, and moved SOS re-syncs', async () => {
  const air = createAir();
  const uploads = [];
  let online = false;
  const api = async (endpoint, options) => {
    if (!online) { const e = new Error('offline'); e.status = 0; throw e; }
    const body = JSON.parse(options.body);
    uploads.push(body);
    return { synced_count: body.packets.length, synced_items: body.packets.map((p, index) => ({ index })), rejected: [] };
  };

  // Máy dân chỉ hỗ trợ 1 BLE advertiser cùng lúc.
  const citizen = loadService('citizen-1adv', air, api);
  const rawAdvertise = citizen.transport.advertise;
  const activeSlots = new Set();
  citizen.transport.advertise = async (slot, hex) => {
    if (slot === 'tx' && activeSlots.has('sos')) {
      const err = new Error('Không phát được BLE (mã lỗi 3).');
      err.code = 'E_BLE_TOO_MANY_ADVERTISERS';
      throw err;
    }
    activeSlots.add(slot);
    return rawAdvertise(slot, hex);
  };
  const rawStopAdvertise = citizen.transport.stopAdvertise;
  citizen.transport.stopAdvertise = async (slot) => {
    activeSlots.delete(slot);
    return rawStopAdvertise(slot);
  };

  const rescuer = loadService('rescuer-1adv', air, api);
  try {
    const beacon = await citizen.service.startCitizenBeacon({ peopleCount: 2, lat: 16.05, lng: 108.2 });
    await rescuer.service.startRescuerScanner(() => {});
    await wait(20);

    // Gửi tin nhắn khi 'sos' đang chạy -> tự tạm dừng 'sos', phát 'tx', rồi bật lại 'sos'.
    await citizen.service.sendQuickChatMessage('CITIZEN', 1);
    await wait(60);
    assert.equal(activeSlots.has('sos'), true);

    // Tách lịch sử chat theo sosId
    await rescuer.service.sendQuickChatMessage('RESCUER', 101, beacon.sosId);
    await rescuer.service.sendQuickChatMessage('RESCUER', 102, beacon.sosId + 999);
    await rescuer.service.sendQuickChatMessage('RESCUER', 105, null); // broadcast
    await wait(60);

    const forBeaconOnly = await rescuer.service.getQuickChatHistory(beacon.sosId);
    assert.equal(forBeaconOnly.some(m => m.code === 101), true);
    assert.equal(forBeaconOnly.some(m => m.code === 105), false);
    assert.equal(forBeaconOnly.some(m => m.code === 102), false);

    const broadcastOnly = await rescuer.service.getQuickChatHistory(null);
    assert.equal(broadcastOnly.some(m => m.code === 105), true);
    assert.equal(broadcastOnly.some(m => m.code === 101), false);

    const forBeaconWithBroadcast = await rescuer.service.getQuickChatHistory(beacon.sosId, { includeBroadcast: true });
    assert.equal(forBeaconWithBroadcast.some(m => m.code === 101), true);
    assert.equal(forBeaconWithBroadcast.some(m => m.code === 105), true);

    const queueItems = await rescuer.service.getOfflineQueueItems();
    assert.equal(queueItems.length, 1);
    assert.equal(queueItems[0].sosId, beacon.sosId);

    // Đồng bộ lần 1 (PENDING)
    online = true;
    const sync1 = await rescuer.service.syncOfflineQueueToBackend();
    assert.equal(sync1.syncedCount, 1);
    assert.equal(await rescuer.service.getOfflineQueueCount(), 0);
    const uploadsAfterSync1 = uploads.length;

    // Người dân di chuyển > 15m khi đang mất mạng -> hàng đợi tự đánh dấu cần đồng bộ lại
    online = false;
    await citizen.service.updateCitizenLocation(16.052, 108.202);
    await wait(30);
    assert.equal(await rescuer.service.getOfflineQueueCount(), 1);
    online = true;
    const sync2 = await rescuer.service.syncOfflineQueueToBackend();
    assert.equal(sync2.syncedCount, 1);
    assert.equal(uploads.length, uploadsAfterSync1 + 1);

    // Khi cứu hộ đánh dấu đã cứu, máy dân hỏi lại chứ không tự tắt phao.
    const resolvedEvents = [];
    citizen.service.subscribeToResolved((ev) => resolvedEvents.push(ev));
    await rescuer.service.markVictimResolvedOffline({ sosId: beacon.sosId, hex: beacon.packetHex });
    await wait(40);
    assert.equal(resolvedEvents.length, 1);
    assert.equal(resolvedEvents[0].targetId, beacon.sosId);
    assert.equal(citizen.service.getCitizenBeaconState().isActive, true);
    await citizen.service.answerRescueClaim(true);
    assert.equal(citizen.service.getCitizenBeaconState().isActive, false);
  } finally {
    await citizen.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('forged "rescued" packets never turn a beacon off; "not yet" goes back on air under a new ID', async () => {
  const air = createAir();
  const uploads = [];
  const api = async (_endpoint, options) => {
    const { packets } = JSON.parse(options.body);
    uploads.push(...packets);
    return { synced_count: packets.length, rejected: [], synced_items: packets.map((p, index) => ({ index, cancel_ignored: false })) };
  };
  const { service, transport } = loadService('citizen', air, api);
  const background = [];
  transport.startBackground = async () => { background.push('start'); return true; };
  transport.stopBackground = async () => { background.push('stop'); };
  const attacker = air.transportFor('attacker');
  const claim = targetId => attacker.advertise('tx', protocol.encodeResolvedPacket({ targetId }).hexString);
  const changes = [];
  try {
    const first = await service.startCitizenBeacon({ peopleCount: 4, lat: 16, lng: 108 });
    await wait(10);
    assert.equal(service.getCitizenBeaconState().background, true);
    service.subscribeToBeaconChange(s => changes.push(s.isActive));

    await claim(protocol.BROADCAST_ID);
    assert.equal(service.getCitizenBeaconState().rescueClaim, null, 'gói gửi tới tất cả bị bỏ qua');

    await claim(first.sosId);
    assert.equal(service.getCitizenBeaconState().isActive, true);
    assert.equal(service.getCitizenBeaconState().rescueClaim.targetId, first.sosId);

    await service.answerRescueClaim(false);
    await wait(30);
    const second = service.getCitizenBeaconState();
    assert.equal(second.isActive, true);
    assert.notEqual(second.sosId, first.sosId);
    assert.equal(second.config.peopleCount, 4);
    assert.ok(changes.every(Boolean), 'không được báo là phao đã tắt');
    assert.ok(!background.includes('stop'));
    const cancelled = uploads.filter(p => p.status === 'CANCELLED').map(p => protocol.beaconIdFromSecret(p.owner_secret));
    assert.deepEqual(cancelled, [first.sosId], 'SOS cũ được hủy để không bị trùng');

    await claim(second.sosId);
    assert.equal(service.getCitizenBeaconState().rescueClaim, null, 'vừa trả lời "chưa" thì không hỏi dồn');
  } finally {
    await service.stopCitizenBeacon();
  }
  assert.equal(background.at(-1), 'stop');
});

test('a beacon without GPS is relayed with the listener position and packet age', async () => {
  const air = createAir();
  const uploads = [];
  const api = async (_endpoint, options) => {
    const { packets } = JSON.parse(options.body);
    uploads.push(...packets);
    return { synced_count: packets.length, rejected: [], synced_items: packets.map((p, index) => ({ index })) };
  };
  const offline = async () => { const e = new Error('offline'); e.status = 0; throw e; };
  const citizen = loadService('citizen', air, offline);
  const rescuer = loadService('rescuer', air, api);
  try {
    await citizen.service.startCitizenBeacon({ lat: 0, lng: 0 });
    await rescuer.service.startRescuerScanner(() => {});
    await wait(20);
    await rescuer.service.syncOfflineQueueToBackend();
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].heard_lat, undefined);
    assert.ok(uploads[0].age_seconds >= 0 && uploads[0].age_seconds < 5);

    // Máy nghe được vừa có GPS: gửi bổ sung vị trí ước chừng, đúng một lần.
    rescuer.service.setRescuerPosition({ lat: 16.05, lng: 108.2 });
    citizen.transport.deliver();
    await rescuer.service.syncOfflineQueueToBackend();
    assert.deepEqual([uploads.at(-1).heard_lat, uploads.at(-1).heard_lng], [16.05, 108.2]);
    citizen.transport.deliver();
    assert.equal(await rescuer.service.getOfflineQueueCount(), 0);
  } finally {
    await citizen.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('need, guest name and description fit in INFO packets and survive reassembly', () => {
  const pkts = protocol.encodeInfoPackets({ sosId: 77, need: 'MEDICAL', name: 'Chị Lan', description: 'Kẹt trên gác, nước lên nhanh' });
  const parts = pkts.map(p => protocol.decodePacket(p.hexString));
  assert.ok(pkts.length > 1 && pkts.every(p => p.byteLength === 24));
  assert.ok(parts.every(p => p.isValid && p.need === 'MEDICAL' && p.sosId === 77));
  const join = list => protocol.joinInfoParts(list, parts[0].totalParts, parts[0].infoId);
  assert.equal(JSON.stringify(join(parts.map(p => p.infoPart))), JSON.stringify({ name: 'Chị Lan', description: 'Kẹt trên gác, nước lên nhanh' }));
  assert.equal(join([parts[0].infoPart]), null);
  assert.ok(protocol.encodeInfoPackets({ sosId: 77, need: 'OTHER', name: 'ư'.repeat(90), description: 'ế'.repeat(90) }).length <= 8);
  assert.equal(protocol.encodeInfoPackets({ sosId: 77 }).length, 0);
});

test('radar and relay receive the need, guest name and description, including later edits', async () => {
  const air = createAir();
  const uploads = [];
  const api = async (_endpoint, options) => {
    const { packets } = JSON.parse(options.body);
    uploads.push(...packets);
    return { synced_count: packets.length, rejected: [], synced_items: packets.map((p, index) => ({ index })) };
  };
  const offline = async () => { const e = new Error('offline'); e.status = 0; throw e; };
  const citizen = loadService('citizen', air, offline, { Date: FastDate });
  const rescuer = loadService('rescuer', air, api);
  try {
    let signals = [];
    await rescuer.service.startRescuerScanner(list => { signals = list; });
    await citizen.service.setCitizenContactName('Chị Lan');
    await citizen.service.startCitizenBeacon({ lat: 16, lng: 108, need: 'MEDICAL', description: 'Kẹt trên gác, nước đang lên rất nhanh' });
    await wait(400);
    assert.deepEqual([signals[0].need, signals[0].contactName, signals[0].description],
      ['MEDICAL', 'Chị Lan', 'Kẹt trên gác, nước đang lên rất nhanh']);
    await rescuer.service.syncOfflineQueueToBackend();
    const sent = uploads.at(-1);
    assert.deepEqual([sent.emergency_type, sent.contact_name, sent.description],
      ['MEDICAL', 'Chị Lan', 'Kẹt trên gác, nước đang lên rất nhanh']);

    await citizen.service.updateCitizenConfig({ need: 'FOOD', description: '' });
    await wait(200);
    await rescuer.service.syncOfflineQueueToBackend();
    assert.deepEqual([uploads.at(-1).emergency_type, uploads.at(-1).description], ['FOOD', '']);
  } finally {
    await citizen.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('"rescued" is resent until the server accepts it, and the victim can confirm it too', async () => {
  const air = createAir();
  const uploads = [];
  let accept = false;
  const api = async (_endpoint, options) => {
    const { packets } = JSON.parse(options.body);
    uploads.push(...packets);
    return { synced_count: packets.length, rejected: [], synced_items: packets.map((p, index) => (
      { index, resolve_ignored: p.status === 'RESOLVED' && !p.owner_secret && !accept, cancel_ignored: false })) };
  };
  const citizen = loadService('citizen', air, api);
  const rescuer = loadService('rescuer', air, api);
  citizen.service.setBleAuthContext({ enforced: true, role: null });
  try {
    let signals = [];
    await citizen.service.startCitizenBeacon({ lat: 16, lng: 108 });
    await rescuer.service.startRescuerScanner(list => { signals = list; });
    await wait(30);
    await rescuer.service.markVictimResolvedOffline(signals[0]);
    await wait(30);
    assert.ok(uploads.some(p => p.status === 'RESOLVED'), 'gửi ngay, không chờ lượt tự động');
    assert.equal(await rescuer.service.getOfflineQueueCount(), 1);
    accept = true;
    await rescuer.service.syncOfflineQueueToBackend();
    assert.equal(await rescuer.service.getOfflineQueueCount(), 0);

    uploads.length = 0;
    await citizen.service.answerRescueClaim(true);
    await wait(30);
    const own = uploads.find(p => p.status === 'RESOLVED');
    assert.equal(own.owner_secret.length, 32);
    assert.equal(citizen.service.getCitizenBeaconState().isActive, false);
  } finally {
    await citizen.service.stopCitizenBeacon();
    await rescuer.service.stopRescuerScanner();
  }
});

test('background task keeps running while the beacon is on and restores it after a restart', async () => {
  const load = initial => {
    let listener;
    const calls = [];
    const module = loadModule('src/services/beaconBackground.js', {
      'react-native': { Platform: { OS: 'android' }, AppRegistry: { registerHeadlessTask: name => calls.push(name) } },
      './bleTransport': { getTransport: () => ({ stopBackground: async () => calls.push('stop') }) },
      './bleGridService': {
        restoreCitizenBeacon: async () => ({ isActive: initial }),
        subscribeToBeaconChange: fn => { listener = fn; return () => {}; },
      },
    }, { Promise });
    return { module, calls, change: s => listener(s) };
  };
  const on = load(true);
  on.module.registerBeaconBackground();
  const kotlin = fs.readFileSync(path.join(__dirname, '../modules/gp-ble/android/src/main/java/expo/modules/gpble/BeaconService.kt'), 'utf8');
  assert.ok(kotlin.includes(`TASK_NAME = "${on.calls[0]}"`));
  let done = false;
  const task = on.module.runBeaconBackground().then(() => { done = true; });
  await wait(10);
  on.change({ isActive: true });
  await wait(10);
  assert.equal(done, false);
  on.change({ isActive: false });
  await task;

  const off = load(false);
  await off.module.runBeaconBackground();
  assert.deepEqual(off.calls, ['stop']);
});

test('unsent SOS keeps retrying after the radar is closed, then stops', async () => {
  const air = createAir();
  let attempts = 0;
  let online = false;
  const api = async (_endpoint, options) => {
    attempts += 1;
    if (!online) { const e = new Error('timeout'); e.status = 0; throw e; }
    const { packets } = JSON.parse(options.body);
    return { synced_count: packets.length, rejected: [], synced_items: packets.map((p, index) => ({ index })) };
  };
  const rescuer = loadService('rescuer', air, api);
  const beacon = air.transportFor('beacon');
  await beacon.advertise('sos', protocol.encodeSOSPacket({ sosId: 4242, lat: 16, lng: 108 }).hexString);
  await rescuer.service.startRescuerScanner(() => {});
  await wait(20);
  await rescuer.service.stopRescuerScanner();
  const before = attempts;
  await wait(700); // 60 giây = 300 ms trong test
  assert.ok(attempts > before, 'phải thử lại dù radar đã tắt');
  assert.equal(await rescuer.service.getOfflineQueueCount(), 1);
  online = true;
  await wait(400);
  assert.equal(await rescuer.service.getOfflineQueueCount(), 0);
  const settled = attempts;
  await wait(700);
  assert.equal(attempts, settled, 'gửi xong thì ngừng thử');
});

test('entries older than 48h are dropped only once sent; "rescued" waits for a rescuer login', async () => {
  const old = Date.now() - 72 * 3600 * 1000;
  const entry = (sosId, status, syncedStatus) => ({ sosId, status, syncedStatus, heardAt: old, packetAt: old,
    hex_packet: protocol.encodeSOSPacket({ sosId, lat: 16, lng: 108 }).hexString });
  const uploads = [];
  const api = async (_endpoint, options) => {
    const { packets } = JSON.parse(options.body);
    uploads.push(...packets);
    return { synced_count: packets.length, rejected: [], synced_items: packets.map((p, index) => ({ index })) };
  };
  const { service, storage } = loadService('late', createAir(), api);
  storage.set('gp_ble_relay_queue_v2', JSON.stringify({
    1: entry(1, 'PENDING', null), 2: entry(2, 'RESOLVED', 'PENDING'), 3: entry(3, 'PENDING', 'PENDING') }));
  const ids = () => uploads.map(p => protocol.decodePacket(p.hex_packet).sosId);

  service.setBleAuthContext({ role: null });
  await service.syncOfflineQueueToBackend();
  assert.deepEqual(ids(), [1]);
  assert.ok(Math.abs(uploads[0].age_seconds - 72 * 3600) < 5);
  assert.equal(await service.getOfflineQueueCount(), 1);
  assert.equal(JSON.parse(storage.get('gp_ble_relay_queue_v2'))[3], undefined, 'tin cũ đã gửi thì được dọn');

  service.setBleAuthContext({ role: 'RESCUER', accountStatus: 'ACTIVE', rescuerStatus: 'ACTIVE' });
  await service.syncOfflineQueueToBackend();
  assert.deepEqual(ids(), [1, 2]);
  assert.equal(await service.getOfflineQueueCount(), 0);
});

test('background notifications follow the real beacon state and rescuer contact', async () => {
  const air = createAir();
  const offline = async () => { const e = new Error('offline'); e.status = 0; throw e; };
  const { service, transport } = loadService('citizen', air, offline);
  const faults = [];
  const alerts = [];
  const cleared = [];
  let status = { ok: true };
  transport.getStatus = () => status;
  transport.startBackground = async () => true;
  transport.stopBackground = async () => {};
  transport.setBackgroundFault = async reason => { faults.push(reason); };
  transport.showAlert = async (tag, title, text) => { alerts.push([tag, text]); };
  transport.clearAlert = async tag => { cleared.push(tag); };
  const team = air.transportFor('team');
  const send = packet => team.advertise('tx', packet.hexString);
  try {
    const { sosId } = await service.startCitizenBeacon({ lat: 16, lng: 108 });
    await wait(10);
    assert.equal(faults.at(-1), null);

    status = { ok: false, reason: 'Bluetooth đang tắt.' };
    await wait(60);
    assert.equal(faults.at(-1), 'Bluetooth đang tắt.');
    assert.deepEqual(alerts.map(a => a[0]), ['fault'], 'chỉ báo một lần');
    status = { ok: true };
    await wait(120);
    assert.equal(faults.at(-1), null);
    assert.ok(cleared.includes('fault'));

    alerts.length = 0;
    await send(protocol.encodePingPacket({ targetId: sosId }));
    await send(protocol.encodeMessagePacket({ targetId: sosId, code: 101, senderRole: protocol.SENDER_ROLE.RESCUER }));
    await send(protocol.encodeResolvedPacket({ targetId: sosId }));
    await wait(20);
    assert.deepEqual(alerts.map(a => a[0]).sort(), ['claim', 'message', 'ping']);
    assert.equal(alerts.find(a => a[0] === 'message')[1], 'Ca-nô đã tới đầu ngõ');
    alerts.length = 0;
    await service.sendQuickChatMessage('CITIZEN', 3);
    assert.deepEqual(alerts, [], 'tin của chính mình không báo');
  } finally {
    await service.stopCitizenBeacon();
  }
});
