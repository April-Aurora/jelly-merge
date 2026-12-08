'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function boot(initialStorage = {}, options = {}) {
  const elements = new Map(), listeners = new Map(), windowListeners = new Map();
  const store = new Map(Object.entries(initialStorage)), timers = new Map();
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  let randomSeed = 3891;
  const math = Object.create(Math);
  math.random = () => {
    randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
    return randomSeed / 4294967296;
  };
  let now = 100, frame, nextTimer = 1, permissionRequests = 0;
  const document = { activeElement: null, hidden: false };
  function addListener(target, type, fn) {
    if (!target.has(type)) target.set(type, new Set());
    target.get(type).add(fn);
  }
  function dispatch(target, type, event = {}) {
    for (const fn of [...(target.get(type) || [])]) fn(event);
  }
  function schedule(fn, delay, interval = 0) {
    const id = nextTimer++;
    timers.set(id, {fn, due: now + Math.max(0, Number(delay) || 0), interval});
    return id;
  }
  function advance(milliseconds) {
    const target = now + milliseconds;
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      const [id, timer] = next;
      now = timer.due;
      if (timer.interval) timer.due += timer.interval;
      else timers.delete(id);
      timer.fn();
    }
    now = target;
  }
  function element(tag = 'div') {
    const handlers = new Map(), classes = new Set();
    const properties = new Map();
    return {
      tagName: tag.toUpperCase(), children: [], style: {
        setProperty(name, value) { properties.set(name, String(value)); },
        getPropertyValue(name) { return properties.get(name) || ''; }
      }, attributes: {}, hidden: false,
      disabled: false, isConnected: true, textContent: '', value: '',
      classList: { add: x => classes.add(x), remove: x => classes.delete(x),
        contains: x => classes.has(x), toggle(x, value) { if (value) classes.add(x); else classes.delete(x); } },
      setAttribute(key, value) { this.attributes[key] = String(value); },
      appendChild(child) { this.children.push(child); this.firstChild = this.children[0]; },
      getBoundingClientRect() { return {left: 0, top: 0, width: 420, height: 600}; },
      getContext() { return {setTransform() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, fillText() {}}; },
      addEventListener(type, fn) { handlers.set(type, fn); },
      emit(type, values = {}) { const event = {target: this, preventDefault() {}, ...values}; handlers.get(type)?.(event); return event; },
      setPointerCapture() {}, focus() { document.activeElement = this; }
    };
  }
  for (const match of html.matchAll(/<([a-z][\w-]*)\b([^<>]*)>/gi)) {
    const id = match[2].match(/(?:^|\s)id\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (!id) continue;
    assert.ok(!elements.has(id), `duplicate id in index.html: ${id}`);
    const node = element(match[1]);
    node.hidden = /(?:^|\s)hidden(?:\s|=|$)/i.test(match[2]);
    elements.set(id, node);
  }
  document.getElementById = id => {
    assert.ok(elements.has(id), `game queried #${id}, which is absent from index.html`);
    return elements.get(id);
  };
  document.createElement = element;
  document.addEventListener = (type, fn) => addListener(listeners, type, fn);
  document.removeEventListener = (type, fn) => listeners.get(type)?.delete(fn);
  const context = vm.createContext({document, Math: math, performance: {now: () => now},
    requestAnimationFrame(fn) {frame = fn;},
    setTimeout: (fn, delay) => schedule(fn, delay), clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay, delay), clearInterval: id => timers.delete(id),
    localStorage: {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value))},
    innerWidth: 1024, devicePixelRatio: 1,
    matchMedia: () => ({matches: true}),
    addEventListener: (type, fn) => addListener(windowListeners, type, fn),
    removeEventListener: (type, fn) => windowListeners.get(type)?.delete(fn),
    isSecureContext: options.secure !== false,
    DeviceMotionEvent: options.motion ? {requestPermission: async () => {permissionRequests++; return options.permission || 'granted';}} : undefined,
    JellyRenderer: {drawMini() {}, drawScene() {}}
  });
  context.window = context;
  const sources = options.motion ? ['physics.js', 'motion.js', 'game.js'] : ['physics.js', 'game.js'];
  for (const name of sources) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context);
  const tick = seconds => {
    for (let i = 0; i < Math.ceil(seconds / .02); i++) { advance(20); const next = frame; frame = undefined; next(now); }
  };
  return {game: context.JellyGame, physics: context.JellyPhysics, elements, store, document, tick,
    get permissionRequests() { return permissionRequests; },
    click: id => document.getElementById(id).emit('click'),
    key: (code, values = {}) => dispatch(listeners, 'keydown', {code, key: code === 'Space' ? ' ' : code.startsWith('Key') ? code.slice(3).toLowerCase() : code, target: document.activeElement || document.getElementById('game-canvas'), preventDefault() {}, ...values}),
    sensor: sample => dispatch(windowListeners, 'devicemotion', sample),
    visibility(hidden) {document.hidden = hidden; dispatch(listeners, 'visibilitychange');}
  };
}

test('starts immediately and enforces the drop cooldown', () => {
  const h = boot();
  assert.equal(h.game.state, 'playing');
  assert.equal(h.game.score, 0);
  assert.equal(h.game.maxLevel, 0);
  assert.equal(h.elements.get('game-canvas').attributes['aria-disabled'], 'false');
  assert.equal(h.game.drop(), true);
  assert.equal(h.game.drop(), false);
  assert.equal(h.game.world.bodies.length, 1);
  h.tick(.5);
  assert.equal(h.game.drop(), true);
});

test('a real pair of dropped jellies merges, raises max level and saves best', () => {
  const h = boot();
  h.game.drop(); h.tick(.5); h.game.drop(); h.tick(2);
  assert.equal(h.game.score, 4);
  assert.equal(h.game.maxLevel, 1);
  assert.equal(h.game.world.bodies.length, 1);
  assert.equal(h.game.world.bodies[0].level, 1);
  assert.equal(h.store.get('jelly-merge-best'), '4');
  assert.equal(h.elements.get('score').textContent, 4);
});

test('the queue introduces variety without three equal levels in a row and resets cleanly', () => {
  const h = boot(), dealt = [];
  assert.equal(h.game.current, 0);
  assert.equal(h.game.next, 0);
  for (let turn = 0; turn < 24; turn++) {
    const current = h.game.current, queued = h.game.next;
    dealt.push(current);
    h.game.setAim([125, 210, 295][turn % 3]);
    assert.equal(h.game.drop(), true, `real drop ${turn + 1} remains playable`);
    assert.equal(h.game.world.bodies.at(-1).level, current, 'the advertised current jelly is dropped');
    assert.equal(h.game.current, queued, 'the next jelly advances into the current slot');
    h.tick(.5);
  }
  dealt.push(h.game.current, h.game.next);
  assert.deepEqual(dealt.slice(0, 2), [0, 0]);
  assert.ok(new Set(dealt.slice(2, 12)).size >= 3, 'at least three shapes appear early in a real run');
  for (let i = 2; i < dealt.length; i++) {
    assert.ok(dealt[i] !== dealt[i - 1] || dealt[i] !== dealt[i - 2], `no three equal shapes at queue index ${i}`);
  }
  assert.ok(dealt.slice(2).some((level, i, rest) => i > 0 && level === rest[i - 1]), 'same-level pairs remain possible');
  assert.ok(h.game.score > 0, 'real merges continue scoring during the more varied run');
  const best = h.elements.get('best-score').textContent;
  h.click('restart-button'); h.click('overlay-primary');
  assert.equal(h.game.current, 0);
  assert.equal(h.game.next, 0);
  assert.equal(h.game.score, 0);
  assert.equal(h.elements.get('best-score').textContent, best, 'restart preserves the earned best score');
  assert.equal(h.game.world.bodies.length, 0);
  h.game.drop();
  assert.equal(h.game.current, 0);
  assert.notEqual(h.game.next, 0, 'restart also resets the initial two-jelly streak');
});

test('pause freezes physics and cooldown, Escape resumes', () => {
  const h = boot(); h.game.drop(); h.tick(.1);
  h.key('KeyP');
  const y = h.game.world.bodies[0].y;
  h.tick(1);
  assert.equal(h.game.state, 'paused');
  assert.equal(h.game.world.bodies[0].y, y);
  assert.equal(h.game.drop(), false);
  h.key('Escape');
  assert.equal(h.game.state, 'playing');
  assert.equal(h.game.drop(), false);
  h.tick(.4);
  assert.equal(h.game.drop(), true);
});

test('holding the pause key does not repeatedly resume and pause', () => {
  for (const key of ['KeyP', 'Escape']) {
    const h = boot(); h.key(key);
    h.key(key, {repeat: true});
    assert.equal(h.game.state, 'paused', key);
  }
});

test('restart can be cancelled and confirmed while preserving the best', () => {
  const h = boot({'jelly-merge-best': '120'});
  h.game.drop(); h.tick(.5);
  h.click('restart-button');
  assert.equal(h.game.state, 'restart');
  h.click('overlay-secondary');
  assert.equal(h.game.state, 'playing');
  assert.equal(h.game.world.bodies.length, 1);
  h.click('restart-button'); h.click('overlay-primary');
  assert.equal(h.game.state, 'playing');
  assert.equal(h.game.world.bodies.length, 0);
  assert.equal(h.game.score, 0);
  assert.equal(h.elements.get('best-score').textContent, 120);
});

test('hiding the page pauses an active game', () => {
  const h = boot(); h.game.drop(); h.visibility(true);
  assert.equal(h.game.state, 'paused');
});

test('the motion button connects sensor tilt and shake to the real world and respects pause and disable', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>/gi)];
  const motionIndex = scripts.findIndex(match => match[2] === 'motion.js');
  const gameIndex = scripts.findIndex(match => match[2] === 'game.js');
  assert.ok(motionIndex >= 0 && motionIndex < gameIndex, 'the real page loads motion before game');
  assert.match(scripts[motionIndex][1] + scripts[motionIndex][3], /\bdefer\b/);
  const h = boot({}, {motion: true}), button = h.elements.get('motion-button');
  h.game.drop();
  const body = h.game.world.bodies[0], startX = body.x;
  h.click('motion-button');
  assert.equal(h.permissionRequests, 1, 'the user gesture starts a browser permission request');
  assert.equal(button.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.disabled, false);
  assert.equal(button.attributes['aria-pressed'], 'true', 'waiting for data is an enabled state');
  const sample = (x = 0, y = 0) => ({
    accelerationIncludingGravity: {x: 6 + x, y: -7.8 + y, z: 0},
    acceleration: {x, y, z: 0}
  });
  for (let i = 0; i < 18; i++) { h.sensor(sample()); h.tick(.02); }
  assert.equal(button.attributes['aria-label'], '关闭重力感应');
  assert.match(h.elements.get('motion-message').textContent, /已开启/);
  assert.ok(h.game.world.gravity.x > 500, 'tilt reaches World.setGravity');
  assert.ok(body.x > startX + 15 && body.vx > 100, 'sensor gravity produces real sideways movement');
  const beforeShake = {vx: body.vx, vy: body.vy};
  h.sensor(sample(10, 0));
  assert.ok(body.vx - beforeShake.vx < -80, 'moving the container right imparts a real leftward inertial impulse');
  h.game.pause();
  const pausedBody = JSON.stringify(body);
  for (let i = 0; i < 20; i++) { h.sensor(sample(i % 2 ? 10 : -10, 0)); h.tick(.02); }
  assert.equal(JSON.stringify(body), pausedBody, 'paused sensor events neither step nor shake the world');
  h.click('motion-button');
  assert.equal(button.attributes['aria-pressed'], 'false');
  assert.equal(h.game.world.gravity.x, 0);
  assert.equal(h.game.world.gravity.y, 1060, 'disable restores default downward gravity');
  const disabledBody = JSON.stringify(body);
  h.sensor(sample(12, -8)); h.tick(2.3);
  assert.equal(JSON.stringify(body), disabledBody, 'disabled sensor events cannot impart an impulse');
  assert.equal(h.game.world.gravity.x, 0);
  assert.equal(h.elements.get('motion-message').hidden, true, 'the toast timer clears in virtual time');
});

test('phone tilt drives the real jelly right, left, up and down through the motion button', async () => {
  const directions = [
    {name: 'right', reading: {x: 9.8, y: 0, z: 0}, axis: 'x', sign: 1},
    {name: 'left', reading: {x: -9.8, y: 0, z: 0}, axis: 'x', sign: -1},
    {name: 'up', reading: {x: 0, y: 9.8, z: 0}, axis: 'y', sign: -1},
    {name: 'down', reading: {x: 0, y: -9.8, z: 0}, axis: 'y', sign: 1}
  ];
  for (const direction of directions) {
    const h = boot({}, {motion: true});
    h.click('motion-button');
    await new Promise(resolve => setImmediate(resolve));
    const body = h.game.world.add(0, 210, 300), start = body[direction.axis];
    for (let i = 0; i < 18; i++) {
      h.sensor({accelerationIncludingGravity: direction.reading, acceleration: {x: 0, y: 0, z: 0}});
      h.tick(.02);
    }
    assert.ok(h.game.world.gravity[direction.axis] * direction.sign > 900, `${direction.name} tilt sets the correct gravity direction`);
    assert.ok((body[direction.axis] - start) * direction.sign > 20, `${direction.name} tilt moves a real jelly in that direction`);
    assert.ok(body[direction.axis === 'x' ? 'vx' : 'vy'] * direction.sign > 100, `${direction.name} tilt produces matching velocity`);
    assert.equal(h.elements.get('motion-button').attributes['aria-pressed'], 'true');
    h.click('motion-button');
    assert.equal(h.game.world.gravity.x, 0);
    assert.equal(h.game.world.gravity.y, 1060);
  }
});

test('inverted sensor gravity can hold a real jelly at the rim without falsely ending the game', async () => {
  const h = boot({}, {motion: true});
  h.click('motion-button');
  await new Promise(resolve => setImmediate(resolve));
  const body = h.game.world.add(0, 210, 300);
  const topOf = () => {
    const c = Math.cos(body.angle), s = Math.sin(body.angle);
    return Math.min(...body.nodes.map(node => body.y + node.x * s + node.y * c));
  };
  const upward = {accelerationIncludingGravity: {x: 0, y: 9.8, z: 0}, acceleration: {x: 0, y: 0, z: 0}};
  for (let i = 0; i < 300; i++) {
    h.sensor(upward); h.tick(.02);
    if (i >= 75) {
      assert.ok(topOf() >= h.physics.JAR.rimTop - 1 && topOf() < h.physics.DANGER, 'the real membrane stays safely at the rim for over four seconds');
      assert.equal(h.game.state, 'playing', 'upward mixing is not a full downward stack');
      assert.equal(h.game.danger, 0);
      assert.equal(h.elements.get('danger-hint').hidden, true);
    }
  }
  const rimY = body.y;
  h.click('motion-button'); h.tick(2);
  assert.equal(h.game.state, 'playing');
  assert.ok(body.y > rimY + 300, 'normal downward gravity lets the rim jelly fall back into the jar');
  assert.ok(topOf() > h.physics.DANGER);
});

test('touch drag releases exactly one jelly and cancellation releases none', () => {
  const h = boot(), canvas = h.elements.get('game-canvas');
  canvas.emit('pointerdown', {button: 0, pointerId: 7, clientX: 100, clientY: 200});
  canvas.emit('pointermove', {pointerId: 7, clientX: 300, clientY: 200});
  canvas.emit('pointerup', {pointerId: 7, clientX: 300, clientY: 200});
  canvas.emit('pointerup', {pointerId: 7, clientX: 300, clientY: 200});
  assert.equal(h.game.world.bodies.length, 1);
  assert.equal(h.game.world.bodies[0].x, 300);
  h.tick(.5);
  canvas.emit('pointerdown', {button: 0, pointerId: 8, clientX: 100, clientY: 200});
  canvas.emit('pointercancel', {pointerId: 8});
  canvas.emit('pointerup', {pointerId: 8, clientX: 100, clientY: 200});
  assert.equal(h.game.world.bodies.length, 1);
});

test('canvas keyboard arrows aim and a Space press drops without repeating', () => {
  const h = boot(), canvas = h.elements.get('game-canvas');
  canvas.focus();
  h.key('ArrowLeft');
  h.key('Space');
  assert.equal(h.game.world.bodies.length, 1);
  assert.equal(h.game.world.bodies[0].x, 198);
  h.tick(.5);
  h.key('Space', {repeat: true});
  assert.equal(h.game.world.bodies.length, 1);
  h.key('ArrowRight', {shiftKey: true});
  h.key('Space');
  assert.equal(h.game.world.bodies.length, 2);
  assert.equal(h.game.world.bodies[1].x, 233);
});

test('jar clipping is installed and all extreme aims fit through the neck', () => {
  for (const value of [-10000, 10000]) {
    const h = boot(), P = h.physics;
    assert.ok(P.JAR && typeof P.boundsAt === 'function', 'physics exports the shared jar geometry');
    const clip = h.elements.get('jar').style.getPropertyValue('--jar-clip');
    assert.match(clip, /^polygon\(/);
    assert.ok(!/NaN|undefined/.test(clip));
    h.game.setAim(value);
    assert.equal(h.game.drop(), true);
    const body = h.game.world.bodies[0];
    const expected = value < 0 ? P.JAR.neckLeft + body.r + 2 : P.JAR.neckRight - body.r - 2;
    assert.equal(body.x, expected);
    const c = Math.cos(body.angle), s = Math.sin(body.angle);
    for (const node of body.nodes) {
      const x = body.x + node.x * c - node.y * s;
      assert.ok(x >= P.JAR.neckLeft && x <= P.JAR.neckRight, 'the entire newly dropped jelly clears the jar mouth');
    }
  }
});

test('clicks outside the real shoulders are ignored on a scaled canvas', () => {
  const h = boot(), canvas = h.elements.get('game-canvas');
  canvas.getBoundingClientRect = () => ({left: 100, top: 50, width: 210, height: 300});
  function tap(x, y, pointerId) {
    const event = {button: 0, pointerId, clientX: 100 + x / 2, clientY: 50 + y / 2};
    canvas.emit('pointerdown', event); canvas.emit('pointerup', event);
  }
  for (const [index, point] of [[30, 120], [390, 120], [210, 5], [210, 598]].entries()) tap(...point, index + 1);
  assert.equal(h.game.world.bodies.length, 0, 'transparent areas around the jar do not drop jellies');
  tap(30, 250, 10);
  assert.equal(h.game.world.bodies.length, 1, 'the wider body remains clickable below the shoulder');
  assert.equal(h.game.world.bodies[0].x, h.physics.JAR.neckLeft + h.game.world.bodies[0].r + 2);
});

test('a resting jelly sleeps and wakes when a new dropped jelly merges with it', () => {
  const h = boot();
  h.game.drop(); h.tick(5);
  const sleeper = h.game.world.bodies[0];
  assert.equal(sleeper.sleeping, true, 'a settled jelly stops updating its membrane');
  const restY = sleeper.y, restNodes = JSON.stringify(sleeper.nodes);
  h.tick(.5);
  assert.equal(sleeper.y, restY);
  assert.equal(JSON.stringify(sleeper.nodes), restNodes, 'sleeping geometry is exactly still');
  assert.equal(h.game.drop(), true);
  let woke = false;
  for (let frame = 0; frame < 150 && h.game.score === 0; frame++) {
    h.tick(.02);
    woke ||= !sleeper.sleeping;
  }
  assert.equal(woke, true, 'real contact wakes the settled body');
  assert.equal(h.game.score, 4);
  assert.equal(h.game.maxLevel, 1);
  assert.equal(h.game.world.bodies.length, 1);
  assert.equal(h.game.world.bodies[0].level, 1);
  assert.equal(h.game.state, 'playing');
});

test('a sleeping contact stack wakes as an island when a fresh drop hits its upper jelly', () => {
  const h = boot(), lower = h.game.world.add(2, 210, 490);
  h.game.drop(); h.tick(5);
  const upper = h.game.world.bodies.find(body => body.level === 0);
  assert.equal(lower.sleeping, true);
  assert.equal(upper.sleeping, true);
  const still = JSON.stringify(h.game.world.bodies.map(body => ({x: body.x, y: body.y, angle: body.angle, nodes: body.nodes})));
  h.tick(.5);
  assert.equal(JSON.stringify(h.game.world.bodies.map(body => ({x: body.x, y: body.y, angle: body.angle, nodes: body.nodes}))), still);
  h.game.setAim(upper.x); h.game.drop();
  let lowerWoke = false, upperWoke = false;
  for (let frame = 0; frame < 150 && h.game.score === 0; frame++) {
    h.tick(.02);
    lowerWoke ||= !lower.sleeping;
    upperWoke ||= !upper.sleeping;
  }
  assert.equal(upperWoke, true, 'the struck sleeping jelly wakes');
  assert.equal(lowerWoke, true, 'wake propagates to the supporting jelly');
  assert.equal(h.game.score, 4);
  assert.equal(h.game.world.bodies.length, 2);
  assert.equal(h.game.world.bodies.includes(lower), true, 'the different lower level survives the merge');
  assert.equal(h.game.world.bodies.some(body => body.level === 1), true);
  assert.equal(h.game.state, 'playing');
});

test('a persistently overflowing real stack ends the game and permits restarting', () => {
  const h = boot();
  // These broad alternating bodies remain in a vertical column under real
  // pressure and friction. Smaller levels can slip around each other and merge,
  // clearing the original fixture before it has actually stayed over the line.
  for (let i = 0; i < 5; i++) h.game.world.add(i % 2 ? 7 : 8, 210, 490 - i * 175, {age: 3});
  const topOf = body => {
    const c = Math.cos(body.angle), s = Math.sin(body.angle);
    return Math.min(...body.nodes.map(node => body.y + node.x * s + node.y * c));
  };
  // Let the collision and shoulder-contact transients settle before requiring
  // continuous overflow. An airborne bounce is correctly excluded by the game.
  h.tick(1.5);
  assert.equal(h.game.state, 'playing');
  assert.ok(h.game.danger > 0 && h.game.danger < 1, 'overflow grace period has started');
  let elapsedOverflow = 0;
  while (h.game.state === 'playing' && elapsedOverflow < 2.4) {
    const before = h.game.danger;
    h.tick(.02); elapsedOverflow += .02;
    assert.ok(h.game.world.bodies.some(body => topOf(body) > 0 && topOf(body) < h.physics.DANGER &&
      body.age > 1.2 && Math.abs(body.vy) < 90), 'a visible mature low-speed membrane remains over the danger line');
    assert.ok(h.game.danger > before, 'danger accumulates continuously while the real stack stays too high');
  }
  assert.equal(h.game.score, 0, 'the overflowing fixture has not merged itself away');
  assert.equal(h.game.world.bodies.length, 5);
  assert.ok(h.game.danger >= 2.2);
  assert.equal(h.game.state, 'over');
  assert.equal(h.game.drop(), false);
  h.key('Escape');
  assert.equal(h.game.state, 'over');
  h.click('overlay-primary');
  assert.equal(h.game.state, 'playing');
  assert.equal(h.game.world.bodies.length, 0);
});
