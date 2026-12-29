const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/navHazards.js'), 'utf8');
const { code } = babel.transformSync(source, { configFile: false, babelrc: false,
  plugins: ['@babel/plugin-transform-modules-commonjs'] });
const nav = {};
vm.runInNewContext(code, { exports: nav });

const at = (north, east) => ({ latitude: 16 + north / 111320, longitude: 108 + east / (111320 * Math.cos((16 * Math.PI) / 180)) });
const hazard = (north, east, extra = {}) => {
  const p = at(north, east);
  return { lat: p.latitude, lng: p.longitude, radius: 95, severity: 3, ...extra };
};
const target = at(0, 0);
const route = [at(5000, 0), target]; // tuyến thẳng, chỉ có hai đầu mút

test('một đoạn đường ngập gồm nhiều vòng chỉ thành một điểm', () => {
  const road = Array.from({ length: 15 }, (_, i) => hazard(3000, 1000 + i * 75));
  const groups = nav.groupHazards(road, route, target);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].onRoute, false);
});

test('nhận ra điểm ngập nằm giữa hai đỉnh của tuyến', () => {
  const groups = nav.groupHazards([hazard(2500, 50, { severity: 4 }), hazard(1000, 900)], route, target);
  assert.equal(groups.map(g => `${g.onRoute}:${g.severity}`).join(), 'true:4,false:3');
});

test('SOS tại điểm đến và tọa độ hỏng không bị tính là vật cản', () => {
  assert.equal(nav.groupHazards([hazard(10, 10), { lat: 'x', lng: 1 }], route, target).length, 0);
  assert.equal(nav.groupHazards(undefined, route, target).length, 0);
});

test('bước rẽ tiến khi tới nơi và dừng ở bước cuối', () => {
  const steps = [at(5000, 0), at(3000, 0), target].map(location => ({ location }));
  assert.equal(nav.advanceStep(steps, 0, at(5000, 5)), 1);
  assert.equal(nav.advanceStep(steps, 1, at(4000, 0)), 1);
  assert.equal(nav.advanceStep(steps, 2, target), 2);
  assert.equal(nav.advanceStep([], 0, target), 0);
});
