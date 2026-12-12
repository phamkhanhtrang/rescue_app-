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

test('explicit type wins over legacy category; rescue directive is retained', () => {
  const policy = loadModule('src/services/alertPolicy.js');
  assert.equal(policy.isEmergencyAlert({ message_type: 'EMERGENCY', category: 'teams' }), true);
  assert.equal(policy.isEmergencyAlert({ message_type: 'BROADCAST', severity: 'HIGH' }), false);
  assert.equal(policy.isEmergencyAlert({ severity: 'critical' }), true);
  const rows = policy.activeAlerts([
    { id: 1, is_active: true, category: 'zone', message_type: 'BROADCAST' },
    { id: 2, is_active: false },
    { id: 3, is_active: true, expires_at: new Date(1000).toISOString() },
  ], 2000);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 1);
});

test('isSystemNotification separates personal/activity alerts from official broadcasts', () => {
  const policy = loadModule('src/services/alertPolicy.js');
  assert.equal(policy.isSystemNotification({ is_personal: true, message_type: 'EMERGENCY' }), true);
  assert.equal(policy.isSystemNotification({ is_personal: false, category: 'sos_status' }), true);
  assert.equal(policy.isSystemNotification({ is_personal: false, category: 'system', source: 'SYSTEM' }), false);
  assert.equal(policy.isSystemNotification({ is_personal: false, message_type: 'EMERGENCY', category: 'emergency' }), false);
});

function setupRefresh(load) {
  let focus, onState, tick, cleared = false, removed = false;
  const AppState = { currentState: 'active', addEventListener: (_, callback) => {
    onState = callback; return { remove() { removed = true; } };
  } };
  const hook = loadModule('src/hooks/useLiveRefresh.js', {
    react: { useCallback: f => f, useRef: value => ({ current: value }) },
    'react-native': { AppState },
    '@react-navigation/native': { useFocusEffect: f => { focus = f; } },
  }, { setInterval: callback => { tick = callback; return 1; }, clearInterval: () => { cleared = true; } }).default;
  const refresh = hook(load);
  const cleanup = focus();
  return { refresh, cleanup, tick: () => tick(), state: value => { AppState.currentState = value; onState(value); },
    disposed: () => cleared && removed };
}

test('focus loads once, avoids overlapping requests, background/blur invalidate old responses', async () => {
  const requests = [];
  const hook = setupRefresh(isCurrent => new Promise(resolve => requests.push({ isCurrent, resolve })));
  assert.equal(requests.length, 1);
  await hook.tick();
  assert.equal(requests.length, 1);
  hook.state('background');
  assert.equal(requests[0].isCurrent(), false);
  await hook.tick();
  assert.equal(requests.length, 1);
  hook.state('active');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].isCurrent(), true);
  hook.cleanup();
  assert.equal(requests[1].isCurrent(), false);
  assert.equal(hook.disposed(), true);
  requests.forEach(r => r.resolve());
  await hook.refresh();
  assert.equal(requests.length, 2);
});

test('poll and manual refresh continue after a completed load', async () => {
  let calls = 0;
  const hook = setupRefresh(async () => { calls++; });
  await new Promise(setImmediate);
  await hook.tick();
  await hook.refresh();
  assert.equal(calls, 3);
  hook.cleanup();
});

test('rescuer bell and category counts clear separately without marking items read', async () => {
  const alert = { id: 'a', publication: 1, is_active: true, message_type: 'EMERGENCY', is_read: false };
  const system = { ...alert, id: 'system', message_type: 'BROADCAST' };
  const request = { id: 1, status: 'OPEN', rescuer: 'other-team' };
  let alerts = [alert, system];
  let requests = [request];
  let cursor, refresh;
  const state = [];
  const effects = [];
  const useState = initial => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], update => {
      state[index] = typeof update === 'function' ? update(state[index]) : update;
    }];
  };
  const hook = loadModule('src/hooks/useRescuerNotifications.js', {
    react: {
      useState,
      useRef: value => useState(() => ({ current: value }))[0],
      useCallback: fn => fn,
      useEffect: (fn, deps) => {
        const [previous, setPrevious] = useState(null);
        if (!previous || deps.some((dep, index) => dep !== previous[index])) {
          setPrevious(deps);
          effects.push(fn);
        }
      },
    },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    '../services/api': {
      alerts: { getAll: async () => ({ results: alerts }) },
      missions: { support: async () => ({ results: requests }) },
    },
    '../services/alertPolicy': loadModule('src/services/alertPolicy.js'),
    './useLiveRefresh': load => (refresh = () => load(() => true)),
  }).default;
  const render = () => {
    cursor = 0;
    const result = hook('my-team');
    effects.splice(0).forEach(effect => effect());
    return result;
  };

  render();
  await refresh();
  await new Promise(setImmediate);
  let inbox = render();
  assert.equal(inbox.badgeCount, 3);
  assert.equal(inbox.categoryBadgeCounts.URGENT, 1);
  assert.equal(inbox.categoryBadgeCounts.REQUESTS, 1);
  assert.equal(inbox.categoryBadgeCounts.SYSTEM, 1);

  await inbox.openInbox();
  inbox = render();
  assert.equal(inbox.badgeCount, 0);
  assert.equal(inbox.categoryBadgeCounts.URGENT, 1);
  assert.equal(inbox.categoryBadgeCounts.REQUESTS, 1);
  assert.equal(inbox.categoryBadgeCounts.SYSTEM, 1);

  inbox.openCategory('URGENT');
  inbox = render();
  assert.equal(inbox.categoryBadgeCounts.URGENT, 0);
  assert.equal(inbox.categoryBadgeCounts.REQUESTS, 1);
  assert.equal(inbox.categoryBadgeCounts.SYSTEM, 1);
  assert.equal(inbox.urgentAlerts[0].is_read, false);
  assert.equal(inbox.readRequests.has(request.id), false);

  alerts = [{ ...alert, publication: 2 }, system];
  requests = [request, { ...request, id: 2 }];
  await refresh();
  inbox = render();
  assert.equal(inbox.badgeCount, 2);
  assert.equal(inbox.categoryBadgeCounts.URGENT, 1);
  assert.equal(inbox.categoryBadgeCounts.REQUESTS, 2);
  inbox.markRequestRead(2);
  assert.equal(render().badgeCount, 1);
});
