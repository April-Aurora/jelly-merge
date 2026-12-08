'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'motion.js'), 'utf8');

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(callback);
    },
    removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
    emit(type, event = {}) { for (const callback of [...(listeners.get(type) || [])]) callback(event); },
    count() { return [...listeners.values()].reduce((count, set) => count + set.size, 0); }
  };
}

function fixture(options = {}) {
  let now = 0, timerId = 0, playing = true;
  const timers = new Map(), target = eventTarget(), document = Object.assign(eventTarget(), {hidden: false});
  const orientation = Object.assign(eventTarget(), {angle: options.angle || 0});
  const states = [], gravity = [], shakes = [];
  let permissionCalls = 0, gesture = false, permissionInGesture = false;
  const MotionEvent = function () {};
  if (Object.hasOwn(options, 'permission')) MotionEvent.requestPermission = function () {
    permissionCalls++; permissionInGesture = gesture;
    return typeof options.permission === 'function' ? options.permission() : Promise.resolve(options.permission);
  };
  function schedule(callback, ms, repeat) {
    const id = ++timerId;
    timers.set(id, {at: now + ms, callback, repeat: repeat ? ms : 0});
    return id;
  }
  const context = vm.createContext({
    isSecureContext: options.secure !== false,
    DeviceMotionEvent: options.unsupported ? undefined : MotionEvent,
    screen: {orientation}, document,
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
    performance: {now: () => now},
    setTimeout: (fn, ms) => schedule(fn, ms, false),
    setInterval: (fn, ms) => schedule(fn, ms, true),
    clearTimeout: id => timers.delete(id),
    clearInterval: id => timers.delete(id)
  });
  vm.runInContext(source, context);
  const controller = new context.JellyMotion({
    onState: (status, message) => states.push({status, message}),
    onGravity: (x, y) => gravity.push({x, y, time: now}),
    onShake: (x, y) => shakes.push({x, y, time: now}),
    isPlaying: () => playing
  });
  return {
    controller, states, gravity, shakes, document, orientation, timers, target,
    get permissionCalls() { return permissionCalls; },
    get permissionInGesture() { return permissionInGesture; },
    get now() { return now; },
    setPlaying(value) { playing = value; },
    enable() { gesture = true; const result = controller.enable(); gesture = false; return result; },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        let nextId = null, next = null;
        for (const [id, timer] of timers) if (timer.at <= until + 1e-7 && (!next || timer.at < next.at)) { next = timer; nextId = id; }
        if (!next) break;
        now = next.at;
        if (next.repeat) next.at += next.repeat; else timers.delete(nextId);
        next.callback();
      }
      now = until;
    },
    emit(including = {x: 0, y: -9.8, z: 0}, acceleration = {x: 0, y: 0, z: 0}) {
      target.emit('devicemotion', {accelerationIncludingGravity: including, acceleration});
    },
    stationary(ms = 300, including = {x: 0, y: -9.8, z: 0}, acceleration = {x: 0, y: 0, z: 0}) {
      for (let i = 0; i < ms; i += 20) { this.emit(including, acceleration); this.advance(20); }
    },
    impulse(x, y = 0, z = 0) { this.emit({x, y: -9.8 + y, z}, {x, y, z}); }
  };
}

const tests = [];
function test(name, fn) { tests.push({name, fn}); }
const close = (actual, expected, tolerance = .01) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);

test('unsupported or insecure browsers never subscribe or start timers', async () => {
  for (const options of [{unsupported: true}, {secure: false}]) {
    const f = fixture(options);
    assert.equal(await f.enable(), false);
    assert.equal(f.controller.status, 'unavailable');
    assert.equal(f.controller.active, false);
    assert.equal(f.target.count(), 0);
    assert.equal(f.timers.size, 0);
  }
});

test('permission is requested synchronously from the enable click and grant alone is not active', async () => {
  const f = fixture({permission: 'granted'});
  const pending = f.enable();
  assert.equal(f.permissionCalls, 1);
  assert.equal(f.permissionInGesture, true);
  assert.equal(f.controller.status, 'requesting');
  assert.equal(await pending, true);
  assert.equal(f.controller.status, 'waiting');
  assert.equal(f.controller.active, false);
  f.advance(100);
  assert.equal(f.gravity.length, 0);
  f.emit(); f.advance(40);
  assert.equal(f.controller.active, true);
  assert.equal(f.controller.status, 'active');
  assert.equal(f.gravity.length, 1);
  close(f.gravity[0].x, 0); close(f.gravity[0].y, 9.8 * 108);
});

test('denied permission is terminal without an automatic second request', async () => {
  const f = fixture({permission: 'denied'});
  assert.equal(await f.enable(), false);
  assert.equal(f.controller.status, 'denied');
  assert.equal(f.target.count(), 0);
  assert.equal(f.timers.size, 0);
  f.advance(10000); f.emit();
  assert.equal(f.permissionCalls, 1);
  assert.equal(f.controller.active, false);
});

test('permission errors distinguish access denial from an actual failure', async () => {
  for (const [name, status] of [['NotAllowedError', 'denied'], ['SecurityError', 'denied'], ['TypeError', 'error']]) {
    const f = fixture({permission: () => Promise.reject(Object.assign(new Error('permission failed'), {name}))});
    assert.equal(await f.enable(), false);
    assert.equal(f.controller.status, status);
    assert.equal(f.target.count(), 0);
  }
});

test('no real sensor data times out after four seconds and cleans up', async () => {
  const f = fixture(); await f.enable();
  f.advance(3999); assert.equal(f.controller.status, 'waiting');
  f.advance(1); assert.equal(f.controller.status, 'unavailable');
  assert.match(f.states.at(-1).message, /没有收到重力数据/);
  assert.equal(f.target.count(), 0); assert.equal(f.document.count(), 0); assert.equal(f.orientation.count(), 0); assert.equal(f.timers.size, 0);
});

test('null, NaN and incomplete readings cannot fake an active sensor', async () => {
  const f = fixture(); await f.enable();
  for (const value of [null, {x: null, y: 9.8, z: 0}, {x: 0, y: NaN, z: 0}, {x: 0, y: 9.8}, {x: 0, y: 0, z: 0}]) { f.emit(value); f.advance(40); }
  assert.equal(f.controller.status, 'waiting'); assert.equal(f.gravity.length, 0);
  f.emit({x: 0, y: 0, z: 9.8}); f.advance(40);
  assert.equal(f.controller.active, true); close(f.gravity.at(-1).y, 0);
});

test('reported reverse-gravity regression: a rightward downhill component pulls right, not left', async () => {
  const f = fixture(); await f.enable();
  f.emit({x: 3, y: -9, z: 0}); f.advance(40);
  close(f.gravity.at(-1).x, 324); close(f.gravity.at(-1).y, 972);
});

test('both landscape rotations and upside-down orientation preserve screen-relative downhill direction', async () => {
  for (const angle of [90, -90]) {
    const sign = Math.sign(angle), f = fixture({angle}); await f.enable();
    f.emit({x: -sign * 9.8, y: 0, z: 0}); f.advance(40);
    close(f.gravity.at(-1).x, 0); close(f.gravity.at(-1).y, 9.8 * 108);
    const tilted = fixture({angle}); await tilted.enable();
    tilted.emit({x: -sign * 9, y: -sign * 3, z: 0}); tilted.advance(40);
    close(tilted.gravity.at(-1).x, 324); close(tilted.gravity.at(-1).y, 972);
  }
  const inverted = fixture({angle: 180}); await inverted.enable();
  inverted.emit({x: -3, y: 9, z: 0}); inverted.advance(40);
  close(inverted.gravity.at(-1).x, 324); close(inverted.gravity.at(-1).y, 972);
});

test('four downhill directions all retain their sign, without an artificial downward bias', async () => {
  const cases = [
    {sensor: {x: 9.8, y: 0, z: 0}, x: 1058.4, y: 0},
    {sensor: {x: -9.8, y: 0, z: 0}, x: -1058.4, y: 0},
    {sensor: {x: 0, y: -9.8, z: 0}, x: 0, y: 1058.4},
    {sensor: {x: 0, y: 9.8, z: 0}, x: 0, y: -1058.4}
  ];
  for (const item of cases) {
    const f = fixture(); await f.enable(); f.emit(item.sensor); f.advance(40);
    close(f.gravity.at(-1).x, item.x); close(f.gravity.at(-1).y, item.y);
  }
});

test('flat XY gravity is zero, near-zero noise has a dead zone, and signed extremes stay bounded', async () => {
  for (const including of [{x: 0, y: 0, z: 9.8}, {x: .03, y: -.04, z: 9.8}]) {
    const f = fixture(); await f.enable(); f.emit(including); f.advance(40);
    close(f.gravity.at(-1).x, 0); close(f.gravity.at(-1).y, 0);
  }
  for (const including of [{x: -50, y: 60, z: 0}, {x: 50, y: -60, z: 0}]) {
    const f = fixture(); await f.enable(); f.emit(including); f.advance(40);
    const g = f.gravity.at(-1);
    assert.ok(Math.abs(g.y) <= 1300); assert.ok(Math.abs(g.x) <= 1300); assert.ok(Math.hypot(g.x, g.y) <= 1600);
    assert.equal(Math.sign(g.x), Math.sign(including.x)); assert.equal(Math.sign(g.y), -Math.sign(including.y));
  }
});

test('stationary sensor noise neither shakes nor continuously updates gravity', async () => {
  const f = fixture(); await f.enable();
  for (let i = 0; i < 240; i++) {
    const noise = (i % 2 ? 1 : -1) * .03;
    f.emit({x: noise, y: -9.8 + noise, z: noise}, {x: noise, y: noise, z: noise});
    f.advance(8);
  }
  assert.equal(f.shakes.length, 0);
  assert.equal(f.gravity.length, 1);
  close(f.gravity[0].x, 0); close(f.gravity[0].y, 9.8 * 108);
});

test('gravity low pass is gradual and callbacks never exceed thirty hertz', async () => {
  const f = fixture(); await f.enable(); f.stationary();
  for (let i = 0; i < 100; i++) { f.emit({x: 8, y: -9, z: 0}); f.advance(5); }
  assert.ok(f.gravity.length > 5);
  assert.ok(f.gravity[1].x > 0 && f.gravity[1].x < 864);
  for (let i = 1; i < f.gravity.length; i++) assert.ok(f.gravity[i].time - f.gravity[i - 1].time >= 1000 / 30 - .02);
});

test('shake follows container inertia, has a cooldown and cannot pump steady acceleration', async () => {
  const f = fixture(); await f.enable(); f.stationary();
  f.impulse(12, -10); assert.equal(f.shakes.length, 1);
  assert.ok(f.shakes[0].x < 0 && f.shakes[0].y < 0);
  for (let i = 0; i < 20; i++) { f.advance(20); f.impulse(12, -10); }
  assert.equal(f.shakes.length, 1, 'a held high reading is not twenty shakes');
  f.emit(); f.advance(20); f.impulse(-12, 10); assert.equal(f.shakes.length, 2);
  f.emit(); f.advance(80); f.impulse(12, -10); assert.equal(f.shakes.length, 2, 'cooldown rejects a rapid rearmed pulse');
  f.advance(120); f.impulse(12, -10); assert.equal(f.shakes.length, 3);
});

test('all four linear shakes push opposite the container and keep both vertical directions', async () => {
  for (const item of [
    {x: 12, y: 0, expectedX: -180, expectedY: 0},
    {x: -12, y: 0, expectedX: 180, expectedY: 0},
    {x: 0, y: 12, expectedX: 0, expectedY: 180},
    {x: 0, y: -12, expectedX: 0, expectedY: -180}
  ]) {
    const f = fixture(); await f.enable(); f.stationary(); f.impulse(item.x, item.y);
    assert.equal(f.shakes.length, 1);
    close(f.shakes[0].x, item.expectedX); close(f.shakes[0].y, item.expectedY);
  }
});

test('linear inertia rotates with landscape and upside-down screens independently from gravity', async () => {
  for (const item of [
    {angle: 0, gravity: {x: 0, y: -9.8, z: 0}, linear: {x: -12, y: 0, z: 0}},
    {angle: 90, gravity: {x: -9.8, y: 0, z: 0}, linear: {x: 0, y: 12, z: 0}},
    {angle: -90, gravity: {x: 9.8, y: 0, z: 0}, linear: {x: 0, y: -12, z: 0}},
    {angle: 180, gravity: {x: 0, y: 9.8, z: 0}, linear: {x: 12, y: 0, z: 0}}
  ]) {
    const f = fixture({angle: item.angle}); await f.enable(); f.stationary(300, item.gravity);
    const including = {x: item.gravity.x + item.linear.x, y: item.gravity.y + item.linear.y, z: 0};
    f.emit(including, item.linear);
    assert.equal(f.shakes.length, 1);
    close(f.shakes[0].x, 180); close(f.shakes[0].y, 0);
    close(f.gravity.at(-1).x, 0); close(f.gravity.at(-1).y, 1058.4);
  }
});

test('large and z-axis shakes have finite bounded two-dimensional impulses', async () => {
  const f = fixture(); await f.enable(); f.stationary();
  f.impulse(40, 40);
  assert.equal(f.shakes.length, 1);
  assert.ok(Math.abs(f.shakes[0].x) <= 180 && Math.abs(f.shakes[0].y) <= 180);
  assert.ok(Math.hypot(f.shakes[0].x, f.shakes[0].y) <= 250 + .001);
  f.stationary(220); f.impulse(0, 0, 12);
  f.stationary(220); f.impulse(0, 0, -12);
  assert.equal(f.shakes.length, 3);
  assert.ok(f.shakes[1].y < 0 && f.shakes[2].y > 0, 'opposite z shakes cannot both nudge upward');
  assert.ok(f.shakes[1].x * f.shakes[2].x < 0, 'z motion alternates the small sideways nudge');
});

test('missing linear acceleration uses low pass gravity and high pass shake', async () => {
  const f = fixture(); await f.enable(); f.stationary(320, {x: 0, y: -9.8, z: 0}, null);
  f.emit({x: 12, y: -9.8, z: 0}, null);
  assert.equal(f.shakes.length, 1);
  assert.ok(f.shakes[0].x < 0);
  f.advance(40);
  assert.ok(f.gravity.at(-1).x >= 0 && f.gravity.at(-1).x < 12 * 108);
});

test('pause and background send no forces and resuming cannot replay a stale shake', async () => {
  for (const background of [false, true]) {
    const f = fixture(); await f.enable(); f.stationary();
    const gravityBefore = f.gravity.length;
    if (background) { f.document.hidden = true; f.document.emit('visibilitychange'); } else f.setPlaying(false);
    f.advance(40); f.impulse(20, 10); f.advance(400); f.impulse(-20, -10);
    assert.equal(f.shakes.length, 0); assert.equal(f.gravity.length, gravityBefore);
    if (background) { f.document.hidden = false; f.document.emit('visibilitychange'); } else f.setPlaying(true);
    f.advance(40); f.impulse(20, 10); f.advance(40);
    assert.equal(f.shakes.length, 0, 'first sample after resume is not a shake');
    f.stationary(300); f.impulse(10);
    assert.equal(f.shakes.length, 1, 'fresh motion still works after resume');
  }
});

test('orientation changes reset motion history without a synthetic shake', async () => {
  const f = fixture(); await f.enable(); f.stationary();
  f.orientation.angle = 90; f.orientation.emit('change');
  f.emit({x: -9.8, y: 0, z: 0}); f.advance(40);
  close(f.gravity.at(-1).x, 0); close(f.gravity.at(-1).y, 9.8 * 108);
  assert.equal(f.shakes.length, 0);
});

test('disable and dispose remove listeners and timers and restore ordinary gravity', async () => {
  const f = fixture(); await f.enable(); f.stationary();
  f.controller.disable();
  assert.equal(f.controller.status, 'off'); assert.equal(f.controller.active, false);
  assert.equal(f.target.count(), 0); assert.equal(f.document.count(), 0); assert.equal(f.orientation.count(), 0); assert.equal(f.timers.size, 0);
  close(f.gravity.at(-1).x, 0); close(f.gravity.at(-1).y, 1060);
  const count = f.gravity.length; f.impulse(20); f.advance(5000);
  assert.equal(f.gravity.length, count); assert.equal(f.shakes.length, 0);
  await f.enable(); assert.equal(f.controller.status, 'waiting');
  f.controller.dispose(); assert.equal(f.target.count(), 0); assert.equal(f.timers.size, 0);
});

test('disabling during permission and overlapping enables cannot resurrect a stale session', async () => {
  let grant;
  const f = fixture({permission: () => new Promise(resolve => { grant = resolve; })});
  const old = f.enable(); const same = f.enable();
  assert.equal(f.permissionCalls, 1);
  f.controller.disable(); grant('granted');
  assert.equal(await old, false); assert.equal(await same, false);
  assert.equal(f.controller.status, 'off'); assert.equal(f.target.count(), 0); assert.equal(f.timers.size, 0);
});

test('a later permission session survives an older promise settling', async () => {
  const pending = [];
  const f = fixture({permission: () => new Promise(resolve => pending.push(resolve))});
  const old = f.enable(); f.controller.disable();
  const latest = f.enable(); assert.equal(f.permissionCalls, 2);
  pending[1]('granted'); assert.equal(await latest, true);
  pending[0]('denied'); assert.equal(await old, false);
  assert.equal(f.controller.status, 'waiting'); assert.equal(f.target.count(), 2);
});

(async function () {
  let passed = 0;
  for (const item of tests) {
    try { await item.fn(); passed++; console.log('PASS ' + item.name); }
    catch (error) { console.error('FAIL ' + item.name); throw error; }
  }
  console.log('\n' + passed + ' motion tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
