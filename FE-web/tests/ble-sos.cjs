const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const exports_ = {};
const source = fs.readFileSync(path.join(__dirname, '../src/utils/bleSos.ts'), 'utf8');
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: exports_ });
const { getSosNote, isBleMetaKey } = exports_;
const ble = (note, supplies_needed) => ({ location_source: 'BLE_OFFLINE', note, supplies_needed });

test('old BLE notes lose their technical prefix and show who is in danger', () => {
  assert.equal(
    getSosNote(ble('[BLE Offline Grid] BLE_SOS_ID:3051234567. Mức độ: Khẩn cấp. Tin tới trễ do mất mạng, nghe được phao lúc 10:20 28/12/2026.',
      { ble_severity: 3, has_injury: true, has_children: false, has_elderly: true })),
    'Mức độ: Nguy kịch. Có người bị thương, người già.\nTin tới trễ do mất mạng, nghe được phao lúc 10:20 28/12/2026.');
});

test('BLE notes stay readable without metadata and keep later updates', () => {
  assert.equal(
    getSosNote(ble('[BLE Offline Grid] BLE_SOS_ID:12. Mức độ: Khẩn cấp.\n[Cập nhật offline]: [Cứu hộ Ngoại tuyến] Đã đưa lên ca-nô', null)),
    'Mức độ: Khẩn cấp.\nCập nhật: Đội cứu hộ báo: Đã đưa lên ca-nô');
});

test('BLE SOS are recognised when the API omits location_source', () => {
  assert.equal(getSosNote({ emergency_type: 'Cứu nạn Ngoại tuyến BLE', note: '[BLE Offline Grid] BLE_SOS_ID:12. Mức độ: Khẩn cấp.' }), 'Mức độ: Khẩn cấp.');
});

test('notes typed by people are untouched', () => {
  assert.equal(getSosNote({ location_source: 'GPS', note: 'Nước ngập 1m' }), 'Nước ngập 1m');
  assert.equal(getSosNote({}), '');
});

test('BLE metadata is not a relief supply', () => {
  assert.deepEqual(['ble_sos_id', 'ble_severity', 'carrier_device', 'raw_hex', 'water', 'rice'].map(isBleMetaKey),
    [true, true, true, true, false, false]);
});
