'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8'), context);
const P = context.JellyPhysics;
const run = (world, seconds) => { for (let i = 0; i < seconds * 120; i++) world.step(1 / 120); };
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }
function finiteBody(body) {
  for (const field of ['x', 'y', 'vx', 'vy', 'angle', 'omega']) assert.ok(Number.isFinite(body[field]), field);
  for (const node of body.nodes) for (const field of ['x', 'y', 'vx', 'vy']) assert.ok(Number.isFinite(node[field]), 'node.' + field);
}
function worldPoints(body) {
  const c = Math.cos(body.angle), s = Math.sin(body.angle);
  return body.nodes.map(n => ({ x: body.x + n.x * c - n.y * s, y: body.y + n.x * s + n.y * c }));
}
function dimensions(body) {
  const points = worldPoints(body);
  return {
    width: Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x)),
    height: Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y))
  };
}
function membraneArea(body) {
  const points = worldPoints(body);
  return Math.abs(points.reduce((area, point, i) => {
    const next = points[(i + 1) % points.length];
    return area + point.x * next.y - point.y * next.x;
  }, 0)) * .5;
}

test('same shapes merge once into the next level', () => {
  const events = [];
  const world = new P.World({ onMerge: e => events.push(e) });
  world.add(0, 195, 250, { age: 1 });
  world.add(0, 222, 250, { age: 1 });
  run(world, .1);
  assert.equal(events.length, 1);
  assert.equal(events[0].level, 1);
  assert.equal(events[0].points, P.TYPES[1].points);
  assert.equal(world.bodies.length, 1);
  assert.equal(world.bodies[0].level, 1);
});

test('unlike shapes collide without merging', () => {
  const world = new P.World();
  world.add(0, 200, 250, { age: 1 });
  world.add(1, 218, 250, { age: 1 });
  run(world, .5);
  assert.equal(world.bodies.length, 2);
  const [a, b] = world.bodies;
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.collisionRadius + b.collisionRadius - .2);
});

test('three touching equal shapes cannot reuse a consumed body', () => {
  const events = [];
  const world = new P.World({ onMerge: e => events.push(e) });
  for (const x of [190, 208, 226]) world.add(0, x, 250, { age: 1 });
  world.step(1 / 120);
  assert.equal(events.length, 1);
  assert.equal(world.bodies.length, 2);
  assert.equal(world.bodies.filter(b => b.level === 1).length, 1);
});

test('newborn shapes have a short merge grace period', () => {
  const world = new P.World();
  world.add(0, 200, 250);
  world.add(0, 220, 250);
  run(world, .15);
  assert.equal(world.bodies.length, 2);
});

test('all membranes stay inside the jar shoulder, walls and rounded bottom', () => {
  for (let level = 0; level < P.TYPES.length; level++) {
    const world = new P.World();
    const body = world.add(level, 40, 100, { vx: -350, omega: 1.3 });
    run(world, 5);
    finiteBody(body);
    for (const point of worldPoints(body)) {
      assert.ok(point.y <= P.FLOOR + .01, 'floor level ' + level);
      const bounds = P.boundsAt(point.y);
      assert.ok(point.x >= bounds.left - .01, 'left jar wall level ' + level);
      assert.ok(point.x <= bounds.right + .01, 'right jar wall level ' + level);
    }
    assert.ok(Math.abs(body.vy) < 10, 'settled vertical velocity level ' + level);
  }
});

test('jar geometry has an open neck, smooth shoulders and quarter-circle bottom corners', () => {
  assert.equal(P.JAR.neckLeft, 80);
  assert.equal(P.boundsAt(38).left, 80);
  assert.equal(P.boundsAt(94).left, 80);
  assert.equal(P.boundsAt(142).left, 50);
  assert.ok(P.boundsAt(142).slope < 0, 'shoulder normals direct a falling body inward and down');
  assert.equal(P.boundsAt(190).left, 20);
  assert.equal(P.boundsAt(530).left, 20);
  assert.equal(P.boundsAt(578).left, 68);
  assert.ok(Math.abs(P.boundsAt(554).left - (68 - Math.sqrt(48 * 48 - 24 * 24))) < 1e-9);
  const world = new P.World();
  const body = world.add(0, 210, -35, { vy: 10 });
  world.step(1 / 120);
  assert.ok(body.y < 0, 'the jar has no invisible top lid');
});

test('every shape follows the shoulders and both rounded corners without membrane penetration', () => {
  const fixtures = [
    { x: 92, y: 88, vx: -120, vy: 150 },
    { x: 65, y: 510, vx: -80, vy: 150 },
    { x: 355, y: 510, vx: 80, vy: 150 }
  ];
  for (let level = 0; level < P.TYPES.length; level++) {
    for (const fixture of fixtures) {
      const world = new P.World();
      const body = world.add(level, fixture.x, fixture.y, fixture);
      for (let frame = 0; frame < 4 * 120; frame++) {
        world.step(1 / 120);
        for (const point of worldPoints(body)) {
          if (point.y < P.JAR.neckTop) continue;
          const bounds = P.boundsAt(point.y);
          assert.ok(point.y <= P.FLOOR + .01, 'floor penetration, level ' + level);
          assert.ok(point.x >= bounds.left - .01, 'left curved wall penetration, level ' + level);
          assert.ok(point.x <= bounds.right + .01, 'right curved wall penetration, level ' + level);
        }
      }
    }
  }
});

test('collision deforms individual membrane nodes', () => {
  const world = new P.World();
  const body = world.add(2, 210, 420, { vy: 550 });
  let nonUniform = false;
  for (let frame = 0; frame < 120; frame++) {
    world.step(1 / 120);
    if (body.impact > .1) {
      const magnitudes = body.nodes.map(n => Math.hypot(n.x - n.rx, n.y - n.ry));
      if (Math.max(...magnitudes) - Math.min(...magnitudes) > 1.2) nonUniform = true;
    }
  }
  assert.ok(nonUniform, 'membrane should indent at contact rather than uniformly scaling');
});

test('highest level pair clears and grants jackpot', () => {
  const events = [];
  const world = new P.World({ onMerge: e => events.push(e) });
  world.add(8, 190, 300, { age: 1 });
  world.add(8, 260, 300, { age: 1 });
  world.step(1 / 120);
  assert.equal(world.bodies.length, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0].level, 9);
  assert.equal(events[0].points, 2048);
});

test('tilted squares settle onto a flat edge through contact torque', () => {
  for (const angle of [.3, .6]) {
    const world = new P.World();
    const body = world.add(2, 210, 250, { angle });
    run(world, 5);
    const flatError = body.angle - Math.round(body.angle / (Math.PI / 2)) * (Math.PI / 2);
    assert.ok(Math.abs(flatError) < .015, 'flat edge angle from ' + angle);
    assert.ok(Math.abs(body.omega) < .025, 'settled angular velocity from ' + angle);
    assert.ok(body.nodes.filter(node => {
      const c = Math.cos(body.angle), s = Math.sin(body.angle);
      return body.y + node.x * s + node.y * c > P.FLOOR - 1.5;
    }).length >= 4, 'a broad face, rather than one corner, supports the square');
  }
});

test('sustained weight compresses both jellies and the lower jelly recovers when unloaded', () => {
  const world = new P.World();
  const lower = world.add(2, 210, 490);
  const restLower = dimensions(lower);
  const restArea = membraneArea(lower);
  run(world, 3);
  const unloaded = dimensions(lower);
  const upper = world.add(3, 210, lower.y - 140);
  const restUpper = dimensions(upper);
  run(world, 5);
  const compressed = dimensions(lower);
  const upperCompressed = dimensions(upper);
  assert.ok(lower.supportedLoad > upper.r * upper.r * .99, 'upper weight reaches the lower jelly');
  assert.ok(compressed.height < unloaded.height * .85, 'lower jelly becomes visibly shorter under sustained load');
  assert.ok(compressed.width > unloaded.width * 1.15, 'displaced volume bulges to the sides');
  assert.ok(compressed.height < restLower.height * .8, 'lower jelly has at least 20% nominal height compression');
  assert.ok(upperCompressed.height < restUpper.height * .85, 'upper contact also compresses by at least 15%');
  assert.ok(upperCompressed.width > restUpper.width * 1.1, 'upper jelly also bulges');
  assert.ok(membraneArea(lower) > restArea * .82, 'compression approximately retains the membrane area');
  run(world, 2);
  assert.ok(Math.abs(dimensions(lower).height - compressed.height) < .15, 'pressure persists after the impact settles');
  world.bodies.splice(world.bodies.indexOf(upper), 1);
  run(world, 3);
  const recovered = dimensions(lower);
  assert.ok(Math.abs(recovered.height - unloaded.height) < .25, 'height recovers after unloading');
  assert.ok(Math.abs(recovered.width - unloaded.width) < .25, 'width recovers after unloading');
});

test('faster impacts produce progressively deeper compression and wider bulging', () => {
  const impacts = [80, 350, 950].map(vy => {
    const world = new P.World();
    const body = world.add(2, 210, 525, { vy });
    let height = Infinity, width = 0, compression = 0;
    for (let frame = 0; frame < 90; frame++) {
      world.step(1 / 120);
      const size = dimensions(body);
      height = Math.min(height, size.height);
      width = Math.max(width, size.width);
      compression = Math.max(compression, body.compressionY);
    }
    return { height, width, compression };
  });
  for (let i = 1; i < impacts.length; i++) {
    assert.ok(impacts[i].height < impacts[i - 1].height - 1, 'impact height must decrease with speed');
    assert.ok(impacts[i].width > impacts[i - 1].width + 1, 'impact bulge must increase with speed');
    assert.ok(impacts[i].compression > impacts[i - 1].compression + .025, 'elastic strain must increase with speed');
  }
});

test('a falling upper jelly visibly compresses the body underneath at contact', () => {
  const world = new P.World();
  const lower = world.add(2, 210, 490);
  run(world, 3);
  const baseline = dimensions(lower);
  const upper = world.add(3, 210, 390, { vy: 550 });
  const upperBaseline = dimensions(upper);
  let lowerMinimum = baseline.height, upperMinimum = upperBaseline.height;
  for (let frame = 0; frame < 130; frame++) {
    world.step(1 / 120);
    lowerMinimum = Math.min(lowerMinimum, dimensions(lower).height);
    upperMinimum = Math.min(upperMinimum, dimensions(upper).height);
  }
  assert.ok(lowerMinimum < baseline.height * .8, 'the struck lower body must visibly squash');
  assert.ok(upperMinimum < upperBaseline.height * .8, 'the striking upper body must visibly squash');
});

test('all shapes stop sliding and spinning after three to five seconds of support', () => {
  for (let level = 0; level < P.TYPES.length; level++) {
    const world = new P.World();
    const body = world.add(level, 210, 250, { vx: 70, omega: 2.4 });
    run(world, 3);
    assert.ok(Math.abs(body.vx) < .1, 'sliding settles by three seconds, level ' + level);
    assert.ok(Math.abs(body.omega) < .01, 'spin settles by three seconds, level ' + level);
    run(world, 2);
    const position = body.x, angle = body.angle;
    run(world, 1);
    assert.ok(Math.abs(body.x - position) < .1, 'no persistent slide, level ' + level);
    assert.ok(Math.abs(body.angle - angle) < .002, 'no persistent spin, level ' + level);
  }
});

test('floor contact permits a short roll instead of locking rotation instantly', () => {
  const world = new P.World();
  const body = world.add(0, 210, 520, { vx: 90, omega: 2.4 });
  let contactSpin = 0;
  for (let frame = 0; frame < 120; frame++) {
    world.step(1 / 120);
    if (body.contacts.some(contact => contact.key === 'floor')) {
      contactSpin = Math.abs(body.omega);
      break;
    }
  }
  assert.ok(contactSpin > .2, 'contact should preserve visible short-term rolling');
  run(world, 3);
  assert.ok(Math.abs(body.omega) < .015, 'rolling energy naturally dissipates');
  assert.ok(Math.abs(body.vx) < .15, 'remaining rolling translation dissipates too');
});

test('air has light drag while resting jelly contacts do not inject spin', () => {
  const air = new P.World();
  const falling = air.add(0, 210, 100, { omega: 2.4 });
  run(air, .2);
  assert.ok(falling.omega > 2.25 && falling.omega < 2.35, 'air drag remains slight');
  const stack = new P.World();
  const lower = stack.add(2, 210, 490);
  run(stack, 3);
  stack.add(3, 210, lower.y - 140);
  run(stack, 5);
  let peakSpin = 0, peakSlide = 0;
  for (let frame = 0; frame < 240; frame++) {
    stack.step(1 / 120);
    for (const body of stack.bodies) {
      peakSpin = Math.max(peakSpin, Math.abs(body.omega));
      peakSlide = Math.max(peakSlide, Math.abs(body.vx));
    }
  }
  assert.ok(peakSpin < .005, 'static support must not repeatedly add angular energy');
  assert.ok(peakSlide < .03, 'static support must not repeatedly add sliding energy');
});

test('a sleeping compressed stack wakes on collision, squashes briefly and settles again', () => {
  const world = new P.World();
  const lower = world.add(2, 210, 490);
  run(world, 5);
  assert.ok(lower.sleeping, 'the original lower jelly should already be asleep');
  const baseline = dimensions(lower);
  const upper = world.add(3, 210, 350, { vy: 550 });
  const upperRest = dimensions(upper);
  let woke = false, lowerMinimum = baseline.height, upperMinimum = upperRest.height;
  for (let frame = 0; frame < 5 * 120; frame++) {
    world.step(1 / 120);
    woke ||= !lower.sleeping;
    lowerMinimum = Math.min(lowerMinimum, dimensions(lower).height);
    upperMinimum = Math.min(upperMinimum, dimensions(upper).height);
  }
  assert.ok(woke, 'a newly dropped body must wake its sleeping support');
  assert.ok(lowerMinimum < baseline.height * .8, 'the newly struck lower membrane must visibly squash');
  assert.ok(upperMinimum < upperRest.height * .8, 'the incoming membrane must visibly squash too');
  run(world, 5);
  assert.ok(world.bodies.every(body => body.sleeping), 'the compressed stack must become silent again');
  const loaded = dimensions(lower);
  run(world, 1);
  assert.equal(dimensions(lower).height, loaded.height, 'sleep retains the static compressed outline');
  world.bodies.splice(world.bodies.indexOf(upper), 1);
  world.step(1 / 120);
  assert.ok(!lower.sleeping, 'removing the load must wake the lower membrane');
  run(world, 4);
  assert.ok(Math.abs(dimensions(lower).height - baseline.height) < .25, 'unloaded sleeping geometry must recover');
});

test('sleep never prevents a same-level collision from merging or waking the contact island', () => {
  const events = [];
  const world = new P.World({ onMerge: event => events.push(event) });
  const lower = world.add(2, 210, 490);
  run(world, 3);
  world.add(0, 210, lower.y - 100);
  run(world, 5);
  assert.ok(world.bodies.every(body => body.sleeping), 'the two-level fixture should sleep');
  world.add(0, 210, 350, { vy: 400 });
  let supportWoke = false;
  for (let frame = 0; frame < 3 * 120; frame++) {
    world.step(1 / 120);
    supportWoke ||= !lower.sleeping;
  }
  assert.ok(supportWoke, 'the support connected to the merged jelly must wake');
  assert.equal(events.filter(event => event.level === 1).length, 1, 'sleeping equal shapes must merge once');
  assert.equal(world.bodies.length, 2);
  run(world, 5);
  assert.ok(world.bodies.every(body => body.sleeping), 'the changed support island should settle again');
});

test('mixed real-drop piles are motionless after settling, including every membrane node', () => {
  for (const seed of [881, 21, 268429]) {
    const world = new P.World();
    let state = seed;
    const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
    for (let drop = 0; drop < 24; drop++) {
      world.add(drop % (seed === 881 ? 5 : 4), 100 + random() * 220, 55, { angle: (random() - .5) * .7 });
      for (let frame = 0; frame < 25; frame++) world.step(1 / 60);
    }
    run(world, 15);
    assert.ok(world.bodies.length >= 5, 'the fixture should retain a genuinely mixed pile');
    assert.ok(world.bodies.every(body => body.sleeping), 'the whole anchored pile should sleep, seed ' + seed);
    let bodyMotion = 0, nodeMotion = 0, angleMotion = 0;
    for (let frame = 0; frame < 3 * 60; frame++) {
      const previous = new Map(world.bodies.map(body => [body.id, { x: body.x, y: body.y, angle: body.angle, points: worldPoints(body) }]));
      world.step(1 / 60);
      for (const body of world.bodies) {
        const old = previous.get(body.id);
        assert.ok(old, 'no late spontaneous merge while the fixture is sleeping');
        bodyMotion = Math.max(bodyMotion, Math.hypot(body.x - old.x, body.y - old.y));
        angleMotion = Math.max(angleMotion, Math.abs(body.angle - old.angle));
        const points = worldPoints(body);
        for (let i = 0; i < points.length; i++) nodeMotion = Math.max(nodeMotion, Math.hypot(points[i].x - old.points[i].x, points[i].y - old.points[i].y));
      }
    }
    assert.equal(bodyMotion, 0, 'body positions should be exactly quiet, seed ' + seed);
    assert.equal(angleMotion, 0, 'body rotations should be exactly quiet, seed ' + seed);
    assert.equal(nodeMotion, 0, 'membrane positions should be exactly quiet, seed ' + seed);
    console.log('  settled seed ' + seed + ': ' + world.bodies.length + ' jellies, centre/node/angle movement = 0');
  }
});

test('long mixed stack simulation remains finite and contained', () => {
  const world = new P.World();
  let seed = 3891;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let frame = 0; frame < 2400; frame++) {
    if (frame % 50 === 0 && world.bodies.length < 70) world.add(Math.floor(random() * 4), 60 + random() * 300, 65, { omega: (random() - .5) * 2 });
    world.step(frame % 217 === 0 ? .5 : 1 / 120);
    for (const body of world.bodies) {
      finiteBody(body);
      assert.ok(body.x > -body.r && body.x < P.WIDTH + body.r);
      assert.ok(body.y < P.FLOOR + body.r);
    }
  }
});

test('clear resets the simulation and invalid deltas are ignored', () => {
  const world = new P.World();
  const body = world.add(0, 200, 100);
  for (const dt of [NaN, Infinity, -1, 0]) world.step(dt);
  assert.equal(body.y, 100);
  run(world, 1);
  world.clear();
  assert.equal(world.bodies.length, 0);
  assert.equal(world.time, 0);
});

test('constant gravity and small sensor noise preserve sleep while accumulated tilt wakes it', () => {
  const world = new P.World();
  const body = world.add(0, 210, 490);
  run(world, 5);
  assert.ok(body.sleeping);
  const position = { x: body.x, y: body.y };
  for (let frame = 0; frame < 120; frame++) {
    world.setGravity(0, 1060);
    world.step(1 / 120);
    world.setGravity(Math.sin(frame) * 10, 1060 + Math.cos(frame) * 10);
    world.step(1 / 120);
    assert.ok(body.sleeping, 'stationary sensor jitter must not keep waking a sleeping pile');
  }
  assert.equal(body.x, position.x);
  assert.equal(body.y, position.y);
  world.setGravity(19, 1060);
  assert.ok(body.sleeping, 'a less than 20 px/s2 change stays asleep');
  world.setGravity(30, 1060);
  assert.ok(body.sleeping, 'wake compares to sleep baseline, not individual sensor frames');
  world.setGravity(40, 1060);
  assert.ok(!body.sleeping, 'an accumulated change beyond 35 px/s2 wakes the body');
  world.setGravity(750, 800);
  const beforeTilt = body.x;
  run(world, 2);
  assert.ok(body.x > beforeTilt + 45, 'actual gravity tilt moves the physical jelly sideways');
  world.setGravity(0, 1060);
  run(world, 7);
  assert.ok(body.sleeping, 'restoring normal gravity allows the jelly to settle again');
});

test('container shake wakes the pile with limited two-axis impulses and stays inside the jar', () => {
  const world = new P.World();
  const lower = world.add(2, 190, 480);
  run(world, 3);
  world.add(0, 190, 420);
  run(world, 5);
  assert.ok(world.bodies.every(body => body.sleeping));
  const before = new Map(world.bodies.map(body => [body.id, { x: body.x, y: body.y }]));
  assert.equal(world.shake(-400, -400), true);
  for (const body of world.bodies) {
    assert.ok(!body.sleeping, 'shake must wake every connected support');
    assert.ok(body.vx < -60 && body.vy < -60, 'the kick affects both physical axes');
    assert.ok(Math.hypot(body.vx, body.vy) <= 250.0001, 'each single kick is limited to 250 px/s');
  }
  assert.notEqual(world.bodies[0].omega, world.bodies[1].omega, 'deterministic angular variation mixes rather than synchronously translating');
  let moved = false;
  for (let frame = 0; frame < 10 * 120; frame++) {
    world.step(1 / 120);
    for (const body of world.bodies) {
      const old = before.get(body.id);
      if (old && Math.hypot(body.x - old.x, body.y - old.y) > 10) moved = true;
      finiteBody(body);
      for (const point of worldPoints(body)) {
        if (point.y < P.JAR.neckTop) continue;
        const bounds = P.boundsAt(point.y);
        assert.ok(point.x >= bounds.left - .01 && point.x <= bounds.right + .01);
        assert.ok(point.y <= P.FLOOR + .01);
      }
    }
  }
  assert.ok(moved, 'shaking should visibly redistribute the actual bodies');
  assert.ok(lower.sleeping && world.bodies.every(body => body.sleeping), 'the shaken pile must become quiet again');
});

test('gravity and shake reject nonfinite input, limit magnitude, and clear preserves gravity', () => {
  const world = new P.World();
  const body = world.add(0, 210, 200);
  for (const input of [[NaN, 1], [1, Infinity], [-Infinity, 0]]) {
    assert.equal(world.setGravity(...input), false);
    assert.equal(world.shake(...input), false);
    assert.equal(world.gravity.x, 0);
    assert.equal(world.gravity.y, 1060);
    assert.equal(body.vx, 0);
    assert.equal(body.vy, 0);
  }
  world.setGravity(3000, -4000);
  assert.ok(Math.abs(Math.hypot(world.gravity.x, world.gravity.y) - 1600) < 1e-9);
  assert.ok(world.gravity.y < 0, 'the API accepts finite low or negative y for inertial effects');
  world.setGravity(300, 850);
  world.clear();
  assert.equal(world.gravity.x, 300);
  assert.equal(world.gravity.y, 850);
  world.add(0, 210, 200);
  world.step(1 / 120);
  finiteBody(world.bodies[0]);
});

test('all four axial gravity directions move correctly, settle on their support and wake on reversal', () => {
  for (const direction of [{ x: 800, y: 0 }, { x: -800, y: 0 }, { x: 0, y: 800 }, { x: 0, y: -800 }]) {
    const world = new P.World();
    const body = world.add(0, 210, 300);
    world.setGravity(direction.x, direction.y);
    for (let frame = 0; frame < 7 * 120; frame++) {
      world.step(1 / 120);
      finiteBody(body);
      for (const point of worldPoints(body)) {
        const bounds = P.boundsAt(point.y);
        assert.ok(point.x >= bounds.left - .01 && point.x <= bounds.right + .01, 'four-way gravity remains inside side walls');
        assert.ok(point.y >= P.JAR.rimTop - .01 && point.y <= P.FLOOR + .01, 'four-way gravity remains in the visible jar');
      }
    }
    const displacement = (body.x - 210) * direction.x + (body.y - 300) * direction.y;
    assert.ok(displacement > 800 * 120, 'gravity must move the jelly in its commanded direction');
    assert.ok(body.sleeping, 'the body should settle on the support matching its gravity');
    const expected = direction.x > 0 ? 'right' : direction.x < 0 ? 'left' : direction.y > 0 ? 'floor' : 'rim';
    assert.ok(body.contacts.some(contact => contact.key === expected), 'the resting contact follows gravity: ' + expected);
    world.setGravity(0, 1060);
    assert.ok(!body.sleeping, 'changing from each tested gravity wakes the body');
    run(world, 7);
    assert.ok(body.sleeping && body.y > P.FLOOR - 25, 'restoring downward gravity settles it at the bottom again');
  }
});

test('single-axis shake works left, right, up and down without friction swallowing the kick', () => {
  for (const impulse of [{ x: 220, y: 0 }, { x: -220, y: 0 }, { x: 0, y: 220 }, { x: 0, y: -220 }]) {
    const world = new P.World();
    const body = world.add(0, 210, 300);
    world.setGravity(0, 0);
    world.step(1 / 120);
    world.shake(impulse.x, impulse.y);
    const original = { x: body.x, y: body.y };
    run(world, .15);
    const movement = (body.x - original.x) * impulse.x + (body.y - original.y) * impulse.y;
    assert.ok(movement > 220 * 20, 'every signed shake produces real motion along that axis');
    finiteBody(body);
    world.setGravity(0, 1060);
    run(world, 6);
    assert.ok(body.sleeping, 'a short four-way shake still allows normal rest afterwards');
  }
});

test('upward gravity follows the shoulder, catches at the mouth, and still permits merging and new drops', () => {
  for (const level of [0, 2, 4, 8]) {
    const world = new P.World();
    const body = world.add(level, 78, 270);
    world.setGravity(0, -800);
    run(world, 7);
    assert.ok(body.sleeping && body.y < 150, 'an upward jelly should climb from the shoulder to the neck');
    for (const point of worldPoints(body)) {
      const bounds = P.boundsAt(point.y);
      assert.ok(point.y >= P.JAR.rimTop - .01 && point.y <= P.FLOOR + .01);
      assert.ok(point.x >= bounds.left - .01 && point.x <= bounds.right + .01);
    }
  }
  const events = [];
  const world = new P.World({ onMerge: event => events.push(event) });
  world.setGravity(0, -800);
  world.add(0, 210, 100);
  world.add(0, 210, 180);
  run(world, 5);
  assert.equal(events.length, 1, 'equal jellies merge while moving toward the upper support');
  assert.equal(events[0].level, 1);
  assert.equal(world.bodies.length, 1);
  assert.ok(world.bodies[0].sleeping, 'the merged jelly can rest at the mouth');
  const drop = new P.World();
  const large = drop.add(8, 210, 56);
  drop.step(1 / 120);
  assert.ok(large.y < 60 && !large.contacts.some(contact => contact.key === 'rim'), 'a large normal drop is not pushed downward by an invisible lid');
  run(drop, 5);
  assert.ok(large.sleeping && large.y > 450, 'the normal drop enters and reaches the bottom');
});
console.log(passed + ' physics tests passed.');
