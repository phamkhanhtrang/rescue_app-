const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const exports_ = {};
const source = fs.readFileSync(path.join(__dirname, '../src/utils/sosAlerts.ts'), 'utf8');
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: exports_ });
const { detectNewSos, mergeAlerts } = exports_;
const sos = (id, minute, extra) => ({ id, sent_at: `2026-01-01T00:${String(minute).padStart(2, '0')}:00Z`, status: 'PENDING', verification_status: 'UNVERIFIED', is_seen_by_admin: false, ...extra });
const ids = (rows) => [...rows].map((row) => row.id);

test('the first load never alerts, later arrivals alert once', () => {
  const first = detectNewSos(null, [sos('b', 2), sos('a', 1)]);
  assert.deepEqual(ids(first.fresh), []);
  const second = detectNewSos(first.baseline, [sos('c', 3), sos('b', 2), sos('a', 1)]);
  assert.deepEqual(ids(second.fresh), ['c']);
  assert.deepEqual(ids(detectNewSos(second.baseline, [sos('c', 3), sos('b', 2)]).fresh), []);
});

test('the first SOS after an empty list alerts', () => {
  const first = detectNewSos(null, []);
  assert.deepEqual(ids(detectNewSos(first.baseline, [sos('a', 1)]).fresh), ['a']);
});

test('old, seen, closed and rejected SOS do not alert', () => {
  const { baseline } = detectNewSos(null, [sos('b', 5)]);
  const rows = [
    sos('seen', 6, { is_seen_by_admin: true }), sos('closed', 6, { status: 'CANCELLED' }),
    sos('fake', 6, { verification_status: 'INCORRECT' }), sos('older', 1),
  ];
  assert.deepEqual(ids(detectNewSos(baseline, rows).fresh), []);
});

test('pending alerts disappear when someone else handles them', () => {
  const current = [sos('a', 1), sos('b', 2), sos('off-page', 0)];
  const rows = [sos('c', 3), sos('b', 2, { is_seen_by_admin: true }), sos('a', 1, { address: 'Huế' })];
  const merged = mergeAlerts(current, [rows[0]], rows);
  assert.deepEqual(ids(merged), ['c', 'a', 'off-page']);
  assert.equal(merged[1].address, 'Huế');
});
