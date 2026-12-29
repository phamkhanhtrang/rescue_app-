const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const exports_ = {};
const source = fs.readFileSync(path.join(__dirname, '../src/utils/sosStats.ts'), 'utf8');
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: exports_ });
const { isCriticalSos, isCriticalWithoutTeam, countOpenSos, formatDelta } = exports_;
const sos = (extra) => ({ status: 'PENDING', people_count: 4, zone: null, assigned_mission: null, verification_status: 'UNVERIFIED', ...extra });

test('critical SOS are open requests with three or more people', () => {
  assert.equal(isCriticalSos(sos()), true);
  assert.equal(isCriticalSos(sos({ people_count: 2 })), false);
  assert.equal(isCriticalSos(sos({ status: 'RESOLVED' })), false);
  assert.equal(isCriticalSos(sos({ status: 'CANCELLED' })), false);
});

test('a beacon reporting "Nguy kịch" is critical even for one person', () => {
  const beacon = (ble_severity, extra) => sos({ people_count: 1, supplies_needed: { ble_severity }, ...extra });
  assert.equal(isCriticalSos(beacon(3)), true);
  assert.equal(isCriticalSos(beacon(2)), false);
  assert.equal(isCriticalSos(beacon(3, { status: 'RESOLVED' })), false);
});

test('a direct mission, a team in the zone or a false report means no team is missing', () => {
  const staffed = new Map([['z1', 1]]);
  assert.equal(isCriticalWithoutTeam(sos(), staffed), true);
  assert.equal(isCriticalWithoutTeam(sos({ zone: 'z2' }), staffed), true);
  assert.equal(isCriticalWithoutTeam(sos({ zone: 'z1' }), staffed), false);
  assert.equal(isCriticalWithoutTeam(sos({ assigned_mission: 'm1' }), staffed), false);
  assert.equal(isCriticalWithoutTeam(sos({ verification_status: 'INCORRECT' }), staffed), false);
});

test('open SOS exclude resolved and cancelled requests', () => {
  assert.equal(countOpenSos({ PENDING: 2, ACKNOWLEDGED: 1, IN_PROGRESS: 3, RESOLVED: 10, CANCELLED: 5 }), 6);
  assert.equal(countOpenSos(undefined), 0);
});

test('delta shows a single sign', () => {
  assert.deepEqual([3, 0, -3].map(formatDelta), ['+3', '0', '−3']);
});
