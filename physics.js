(function (scope) {
  'use strict';

  const WIDTH = 420;
  const HEIGHT = 600;
  const WALL = 20;
  const FLOOR = 578;
  const DANGER = 112;
  const JAR = Object.freeze({
    neckLeft: 80, neckRight: 340, neckTop: 38, neckBottom: 94,
    shoulderBottom: 190, bodyLeft: 20, bodyRight: 400,
    bottomStart: 530, bottomRadius: 48, floor: FLOOR, rimTop: 38
  });
  const FIXED_DT = 1 / 120;
  const GRAVITY = 1060;
  const AIR_ANGULAR_DRAG = .28;
  const SURFACE_FRICTION = .3;
  const PAIR_FRICTION = .26;
  const FLOOR_ROLLING_DRAG = 4.8;
  const JELLY_ROLLING_DRAG = 3.6;
  const TAU = Math.PI * 2;
  let nextId = 1;

  const TYPES = [
    { name: '莓莓球', r: 17, color: '#ee648b', light: '#ffd6e2', dark: '#b83665', points: 2, shape: 'circle' },
    { name: '橘子角', r: 23, color: '#f99758', light: '#ffe0b5', dark: '#d56729', points: 4, shape: 'triangle' },
    { name: '柠檬方', r: 30, color: '#edc644', light: '#fff4ac', dark: '#ba8f22', points: 8, shape: 'square' },
    { name: '薄荷糖', r: 38, color: '#56caa2', light: '#ccffe9', dark: '#23936f', points: 16, shape: 'pentagon' },
    { name: '蓝莓钻', r: 47, color: '#69bde3', light: '#d8f5ff', dark: '#347fae', points: 32, shape: 'diamond' },
    { name: '葡萄星', r: 57, color: '#b28bdf', light: '#f0ddff', dark: '#7950af', points: 64, shape: 'star' },
    { name: '桃桃心', r: 68, color: '#ee77ae', light: '#ffdae9', dark: '#bf3f7e', points: 128, shape: 'heart' },
    { name: '蜜桃花', r: 80, color: '#f2a48f', light: '#ffe6d8', dark: '#ca6b64', points: 256, shape: 'flower' },
    { name: '太阳糖', r: 94, color: '#ebc74d', light: '#fff6b9', dark: '#bd8c21', points: 512, shape: 'sun' }
  ];
  const COLLISION_SCALE = [.96, .73, .88, .88, .78, .76, .83, .87, .88];
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

  function boundsAt(y) {
    const sample = clamp(y, JAR.neckTop, FLOOR);
    if (sample <= JAR.neckBottom) return { left: JAR.neckLeft, right: JAR.neckRight, slope: 0 };
    if (sample < JAR.shoulderBottom) {
      const t = (sample - JAR.neckBottom) / (JAR.shoulderBottom - JAR.neckBottom);
      const span = JAR.neckLeft - JAR.bodyLeft;
      const left = JAR.neckLeft - span * t * t * (3 - 2 * t);
      return { left, right: WIDTH - left, slope: -span * 6 * t * (1 - t) / (JAR.shoulderBottom - JAR.neckBottom) };
    }
    if (sample <= JAR.bottomStart) return { left: JAR.bodyLeft, right: JAR.bodyRight, slope: 0 };
    const t = (sample - JAR.bottomStart) / JAR.bottomRadius;
    const root = Math.sqrt(Math.max(0, 1 - t * t));
    const left = JAR.bodyLeft + JAR.bottomRadius * (1 - root);
    return { left, right: WIDTH - left, slope: t / Math.max(root, .0001) };
  }

  function polygonRadius(theta, sides, rotation, roundness) {
    const half = Math.PI / sides;
    const phase = ((theta - rotation + half) % (half * 2) + half * 2) % (half * 2) - half;
    const radius = Math.cos(half) / Math.cos(phase);
    return radius * (1 - roundness) + roundness;
  }

  // Local outline vertices form the membrane; contacts deform these individually.
  // Smooth closed curves in the renderer soften the polygon and star corners.
  function outline(level, count = 40) {
    const type = TYPES[clamp(Math.floor(level), 0, TYPES.length - 1)];
    const points = [];
    for (let i = 0; i < count; i++) {
      const theta = i / count * TAU - Math.PI / 2;
      let radius = 1;
      switch (type.shape) {
        case 'triangle': radius = polygonRadius(theta, 3, Math.PI / 2, .18); break;
        case 'square': radius = polygonRadius(theta, 4, 0, .19); break;
        case 'pentagon': radius = polygonRadius(theta, 5, Math.PI / 2, .15); break;
        case 'diamond': radius = polygonRadius(theta, 4, Math.PI / 4, .12); break;
        case 'star': radius = .79 + .205 * Math.cos(5 * (theta + Math.PI / 2)); break;
        case 'heart': {
          // A top notch, broad shoulders and a tapered lower point, sampled radially.
          const upward = Math.max(0, -Math.sin(theta));
          const notch = Math.exp(-Math.pow((theta + Math.PI / 2) / .32, 2));
          const notchWrap = Math.exp(-Math.pow((theta - Math.PI * 1.5) / .32, 2));
          radius = .91 + .14 * Math.cos(2 * theta) * upward - .35 * (notch + notchWrap);
          if (Math.sin(theta) > 0) radius = .77 + .23 * Math.pow(Math.sin(theta), 3);
          break;
        }
        case 'flower': radius = .88 + .115 * Math.cos(6 * (theta + Math.PI / 2)); break;
        case 'sun': radius = .92 + .075 * Math.cos(10 * (theta + Math.PI / 2)); break;
      }
      points.push({ x: Math.cos(theta) * type.r * radius, y: Math.sin(theta) * type.r * radius });
    }
    return points;
  }

  function makeBody(level, x, y, options = {}) {
    const safeLevel = clamp(Math.floor(level), 0, TYPES.length - 1);
    const r = TYPES[safeLevel].r;
    const initialScale = options.born ? .68 : 1;
    const nodes = outline(safeLevel).map(point => ({
      rx: point.x, ry: point.y,
      x: point.x * initialScale, y: point.y * initialScale,
      vx: options.born ? point.x * 3.8 : 0,
      vy: options.born ? point.y * 3.8 : 0
    }));
    return {
      id: nextId++, level: safeLevel, r, x, y,
      vx: options.vx || 0, vy: options.vy || 0,
      angle: options.angle || 0, omega: options.omega || 0,
      age: options.age || 0,
      nodes, contacts: [], impact: options.born ? .8 : 0,
      collisionRadius: r * COLLISION_SCALE[safeLevel],
      inverseMass: 1 / (r * r),
      inverseInertia: 1 / (r * r * r * r),
      compressionX: 0, compressionY: 0,
      _compressionVX: 0, _compressionVY: 0,
      _impactPressureX: 0, _impactPressureY: 0,
      _scaleX: 1, _scaleY: 1,
      supportedLoad: 0, supported: false,
      sleeping: false, _quietTime: 0, _wakeUntil: 0,
      _contactTimes: new Map(), _lastExcitation: -10,
      _staticPressureY: 0, _staticPressureX: 0,
      _enteredJar: false,
      _lastImpact: -10
    };
  }

  function support(body, nx, ny) {
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    // Pressure changes the physical support envelope too. A loaded jelly's
    // centre therefore sinks with its membrane instead of leaving a visual gap.
    const lx = nx * body._scaleX * cos + ny * body._scaleY * sin;
    const ly = -nx * body._scaleX * sin + ny * body._scaleY * cos;
    let extent = 0;
    for (const node of body.nodes) extent = Math.max(extent, node.rx * lx + node.ry * ly);
    return extent * .975;
  }

  function recordContact(body, key, nx, ny, limit, force) {
    const existing = body.contacts.find(contact => contact.key === key);
    if (existing) {
      existing.nx = nx;
      existing.ny = ny;
      existing.limit = Math.min(existing.limit, limit);
      existing.force = Math.max(existing.force, force);
      return;
    }
    body.contacts.push({ key, nx, ny, limit, force, depth: Math.max(0, body.r - limit) });
  }

  class World {
    constructor(options = {}) {
      this.bodies = [];
      this.onMerge = options.onMerge || null;
      this.onImpact = options.onImpact || null;
      this.time = 0;
      this._accumulator = 0;
      this._lastMerge = -10;
      this._chain = 0;
      this._knownBodies = new Map();
      this.gravity = { x: 0, y: GRAVITY };
      this._gravityWakeReference = { x: 0, y: GRAVITY };
    }

    setGravity(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      const magnitude = Math.hypot(x, y);
      const scale = magnitude > 1600 ? 1600 / magnitude : 1;
      const gx = x * scale, gy = y * scale;
      const changed = Math.hypot(gx - this._gravityWakeReference.x, gy - this._gravityWakeReference.y) > 35;
      this.gravity.x = gx;
      this.gravity.y = gy;
      for (const body of this.bodies) {
        const baseline = body._sleepGravity || this._gravityWakeReference;
        const wakeSleeping = body.sleeping && Math.hypot(gx - baseline.x, gy - baseline.y) > 35;
        if (wakeSleeping || (!body.sleeping && changed)) {
          this.wake(body);
          body._lastExcitation = this.time;
        }
      }
      if (changed) this._gravityWakeReference = { x: gx, y: gy };
      return true;
    }

    shake(vx, vy) {
      if (!Number.isFinite(vx) || !Number.isFinite(vy)) return false;
      const magnitude = Math.hypot(vx, vy);
      if (magnitude < .001) return true;
      const scale = Math.min(1, 250 / magnitude);
      const ix = vx * scale, iy = vy * scale;
      const kick = Math.hypot(ix, iy);
      for (const body of this.bodies) {
        this.wake(body);
        const phase = body.id * 2.399963229728653;
        const variation = .93 + .07 * Math.sin(phase);
        let dx = ix * variation - iy * .075 * Math.cos(phase);
        let dy = iy * variation + ix * .075 * Math.cos(phase);
        const limit = Math.min(1, 250 / Math.max(.001, Math.hypot(dx, dy)));
        dx *= limit;
        dy *= limit;
        body.vx = clamp(body.vx + dx, -1300, 1300);
        body.vy = clamp(body.vy + dy, -1300, 1300);
        body.omega = clamp(body.omega + (dx * Math.cos(phase) + dy * Math.sin(phase)) / body.r * .16, -5, 5);
        body._lastExcitation = this.time;
        body._impactPressureX = Math.max(body._impactPressureX, Math.abs(dx) / 2600);
        body._impactPressureY = Math.max(body._impactPressureY, Math.abs(dy) / 2600);
        body.impact = Math.max(body.impact, kick / 500);
      }
      return true;
    }

    add(level, x, y, options = {}) {
      const body = makeBody(level, x, y, options);
      const bounds = boundsAt(body.y);
      body.x = clamp(body.x, bounds.left + body.collisionRadius, bounds.right - body.collisionRadius);
      body._lastExcitation = this.time;
      body._wakeUntil = this.time + .75;
      this.bodies.push(body);
      for (const other of this.bodies) if (other !== body && Math.hypot(other.x - body.x, other.y - body.y) < other.r + body.r + 8) this.wake(other);
      return body;
    }

    clear() {
      this.bodies.length = 0;
      this._accumulator = 0;
      this.time = 0;
      this._lastMerge = -10;
      this._chain = 0;
      this._knownBodies.clear();
    }

    step(dt) {
      if (!Number.isFinite(dt) || dt <= 0) return;
      // Drop a background tab's accumulated time instead of exploding on resume.
      this._accumulator += Math.min(dt, .1);
      while (this._accumulator >= FIXED_DT - 1e-10) {
        this._substep(FIXED_DT);
        this._accumulator -= FIXED_DT;
      }
    }

    wake(body) {
      const byId = new Map(this.bodies.map(item => [item.id, item]));
      const pending = [body], visited = new Set();
      while (pending.length) {
        const current = pending.pop();
        if (!current || visited.has(current.id)) continue;
        visited.add(current.id);
        current.sleeping = false;
        current._quietTime = 0;
        current._wakeUntil = Math.max(current._wakeUntil, this.time + .65);
        current._pressureFastUntil = this.time + .8;
        for (const contact of current.contacts) {
          const neighbour = byId.get(contact.key);
          if (neighbour) pending.push(neighbour);
        }
      }
    }

    _impact(body, nx, ny, speed, key) {
      if (speed < 22) return;
      if (key != null && this.time - (body._contactTimes.get(key) ?? -10) < .16) return;
      if (key != null) body._contactTimes.set(key, this.time);
      this.wake(body);
      body._lastExcitation = this.time;
      body.impact = Math.max(body.impact, Math.min(1, speed / 370));
      const pressure = clamp(speed / 1650, 0, .42);
      body._impactPressureX = Math.max(body._impactPressureX, pressure * nx * nx);
      body._impactPressureY = Math.max(body._impactPressureY, pressure * ny * ny);
      const cos = Math.cos(body.angle);
      const sin = Math.sin(body.angle);
      const lx = nx * cos + ny * sin;
      const ly = -nx * sin + ny * cos;
      const strength = Math.min(speed * .46, 185);
      for (const node of body.nodes) {
        const length = Math.hypot(node.rx, node.ry) || 1;
        const facing = (node.rx * lx + node.ry * ly) / length;
        const weight = Math.pow(Math.max(0, facing), 4);
        node.vx -= lx * strength * weight;
        node.vy -= ly * strength * weight;
      }
      if (this.time - body._lastImpact > .12 && speed > 70) {
        body._lastImpact = this.time;
        if (this.onImpact) this.onImpact({ body, x: body.x + nx * body.collisionRadius, y: body.y + ny * body.collisionRadius, speed });
      }
    }

    _bounds(body, dt) {
      const cos = Math.cos(body.angle), sin = Math.sin(body.angle);
      const candidates = new Map();
      const top = support(body, 0, -1);
      if (body.y - top >= JAR.rimTop - .5 || (body.age > .15 && body.y >= JAR.rimTop - body.r * .3)) body._enteredJar = true;
      // The mouth remains visibly open for new drops. Once a jelly has entered,
      // an upward toss/inverted gravity catches at the rim rather than vanishing
      // beyond the game canvas. Normal downward drops see no top collision.
      const rimActive = body._enteredJar && (this.gravity.y < -1 || body.vy < -20);
      if (rimActive) candidates.set('rim', { key: 'rim', nx: 0, ny: -1, depth: JAR.rimTop - (body.y - top) });
      for (const node of body.nodes) {
        const wx = body.x + (node.rx * cos - node.ry * sin) * body._scaleX * .975;
        const wy = body.y + (node.rx * sin + node.ry * cos) * body._scaleY * .975;
        if (wy < JAR.neckTop) continue;
        const bounds = boundsAt(wy);
        const length = Math.hypot(1, bounds.slope);
        const contacts = [
          { key: 'left', nx: -1 / length, ny: bounds.slope / length, depth: (bounds.left - wx) / length },
          { key: 'right', nx: 1 / length, ny: bounds.slope / length, depth: (wx - bounds.right) / length },
          { key: 'floor', nx: 0, ny: 1, depth: wy - FLOOR }
        ];
        for (const contact of contacts) {
          if ((contact.key === 'left' && wx > bounds.left + 1) ||
            (contact.key === 'right' && wx < bounds.right - 1)) continue;
          const previous = candidates.get(contact.key);
          if (!previous || contact.depth > previous.depth) candidates.set(contact.key, contact);
        }
      }
      for (const contact of candidates.values()) {
        if (contact.depth < -.65) continue;
        const speed = Math.max(0, body.vx * contact.nx + body.vy * contact.ny);
        if (contact.depth > 0) {
          body.x -= contact.nx * contact.depth;
          body.y -= contact.ny * contact.depth;
          if (speed > 0) {
            const bounce = speed > 80 && this.time - (body._contactTimes.get(contact.key) ?? -10) > .16 ? .1 : 0;
            body.vx -= contact.nx * speed * (1 + bounce);
            body.vy -= contact.ny * speed * (1 + bounce);
          }
          this._impact(body, contact.nx, contact.ny, speed, contact.key);
        }
        recordContact(body, contact.key, contact.nx, contact.ny,
          support(body, contact.nx, contact.ny) - Math.max(0, -contact.depth), speed);
      }
    }

    _substep(dt) {
      this.time += dt;
      const currentIds = new Set(this.bodies.map(body => body.id));
      for (const body of this.bodies) {
        if (body.sleeping && (Math.hypot(body.x - body._sleepX, body.y - body._sleepY) > .02 || Math.abs(body.angle - body._sleepAngle) > .001)) this.wake(body);
        if (body.contacts.some(contact => typeof contact.key === 'number' && !currentIds.has(contact.key))) this.wake(body);
      }
      for (const body of this.bodies) {
        body.age += dt;
        body._stepX = body.x;
        body._stepY = body.y;
        body._stepAngle = body.angle;
        body._previousNodes = body.nodes.map(node => ({ x: node.x, y: node.y }));
        if (body.sleeping) continue;
        body._previousContacts = body.contacts;
        body.contacts = [];
        body.vx = clamp(body.vx + this.gravity.x * dt, -1300, 1300);
        body.vy = clamp(body.vy + this.gravity.y * dt, -1300, 1300);
        body.vx *= Math.exp(-.16 * dt);
        body.omega *= Math.exp(-AIR_ANGULAR_DRAG * dt);
        body.omega = clamp(body.omega, -7, 7);
        body.x += body.vx * dt;
        body.y += body.vy * dt;
        body.angle += body.omega * dt;
        body.impact *= Math.exp(-6 * dt);
        this._bounds(body, dt);
      }

      const consumed = new Set();
      const merges = [];
      for (let iteration = 0; iteration < 11; iteration++) {
        for (let i = 0; i < this.bodies.length; i++) {
          const a = this.bodies[i];
          if (consumed.has(a.id)) continue;
          for (let j = i + 1; j < this.bodies.length; j++) {
            const b = this.bodies[j];
            if (consumed.has(b.id) || consumed.has(a.id)) continue;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distanceSq = dx * dx + dy * dy;
            const broadRadius = a.r * Math.max(a._scaleX, a._scaleY) + b.r * Math.max(b._scaleX, b._scaleY) + .55;
            if (distanceSq > broadRadius * broadRadius) continue;
            const distance = Math.sqrt(distanceSq);
            const nx = distance > 1e-7 ? dx / distance : ((a.id & 1) ? 1 : -1);
            const ny = distance > 1e-7 ? dy / distance : 0;
            const radiusA = support(a, nx, ny);
            const radiusB = support(b, -nx, -ny);
            const radius = radiusA + radiusB;
            if (distance > radius + .55) continue;
            if (a.level === b.level && a.age >= .2 && b.age >= .2) {
              this.wake(a);
              this.wake(b);
              consumed.add(a.id);
              consumed.add(b.id);
              merges.push({ a, b, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
              continue;
            }
            if (a.sleeping && b.sleeping) continue;
            if (a.sleeping) this.wake(a);
            if (b.sleeping) this.wake(b);
            const penetration = radius - distance;
            const inverseTotal = a.inverseMass + b.inverseMass;
            if (penetration > .025) {
              const correction = (penetration - .025) * .86 / inverseTotal;
              a.x -= nx * correction * a.inverseMass;
              a.y -= ny * correction * a.inverseMass;
              b.x += nx * correction * b.inverseMass;
              b.y += ny * correction * b.inverseMass;
            }
            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const normalSpeed = rvx * nx + rvy * ny;
            if (normalSpeed < 0) {
              const restitution = normalSpeed < -85 ? .13 : 0;
              const impulse = -(1 + restitution) * normalSpeed / inverseTotal;
              a.vx -= nx * impulse * a.inverseMass;
              a.vy -= ny * impulse * a.inverseMass;
              b.vx += nx * impulse * b.inverseMass;
              b.vy += ny * impulse * b.inverseMass;
              // Friction opposes the relative velocity of the actual contact
              // surfaces, including their spin. It cannot add perpetual omega
              // to a resting stack just because its centres make a tiny slide.
              const tangentSpeed = rvx * -ny + rvy * nx -
                a.omega * radiusA - b.omega * radiusB;
              const tangentMass = inverseTotal + radiusA * radiusA * a.inverseInertia +
                radiusB * radiusB * b.inverseInertia;
              const tangentImpulse = clamp(-tangentSpeed / tangentMass,
                -impulse * PAIR_FRICTION, impulse * PAIR_FRICTION);
              a.vx -= -ny * tangentImpulse * a.inverseMass;
              a.vy -= nx * tangentImpulse * a.inverseMass;
              b.vx += -ny * tangentImpulse * b.inverseMass;
              b.vy += nx * tangentImpulse * b.inverseMass;
              const rollingTransfer = this.time - Math.max(a._lastExcitation, b._lastExcitation) < .7 ? 1 : 0;
              a.omega -= radiusA * tangentImpulse * a.inverseInertia * rollingTransfer;
              b.omega -= radiusB * tangentImpulse * b.inverseInertia * rollingTransfer;
              if (iteration === 0) {
                this._impact(a, nx, ny, -normalSpeed, b.id);
                this._impact(b, -nx, -ny, -normalSpeed, a.id);
              }
            }
            recordContact(a, b.id, nx, ny, radiusA, Math.max(0, -normalSpeed));
            recordContact(b, a.id, -nx, -ny, radiusB, Math.max(0, -normalSpeed));
          }
        }
        for (const body of this.bodies) if (!consumed.has(body.id) && !body.sleeping) this._bounds(body, dt / 11);
      }

      if (merges.length) {
        for (let i = this.bodies.length - 1; i >= 0; i--) {
          if (consumed.has(this.bodies[i].id)) this.bodies.splice(i, 1);
        }
        for (const merge of merges) {
          const level = merge.a.level + 1;
          this._chain = this.time - this._lastMerge < 1.05 ? this._chain + 1 : 1;
          this._lastMerge = this.time;
          let body = null;
          if (level < TYPES.length) {
            body = this.add(level, merge.x, merge.y, {
              vx: (merge.a.vx + merge.b.vx) * .25,
              vy: Math.min(-42, (merge.a.vy + merge.b.vy) * .18),
              angle: (merge.a.angle + merge.b.angle) * .5,
              omega: (merge.a.omega + merge.b.omega) * .35,
              born: true
            });
            this._bounds(body, dt);
          }
          if (this.onMerge) this.onMerge({
            level, fromLevel: level - 1, x: merge.x, y: merge.y,
            points: level < TYPES.length ? TYPES[level].points : 2048,
            chain: this._chain, body
          });
        }
      }
      // Keep a resting contact through sub-pixel separation for a few frames.
      // Otherwise load abruptly switches between neighbours, changes the soft
      // support envelope, and forces the positional solver to pump the pile.
      const byId = new Map(this.bodies.map(body => [body.id, body]));
      for (const body of this.bodies) {
        if (body.sleeping) continue;
        for (const old of body._previousContacts || []) {
          if (body.contacts.some(contact => contact.key === old.key)) continue;
          if ((old._stale || 0) >= 12 || typeof old.key !== 'number') continue;
          const neighbour = byId.get(old.key);
          if (!neighbour) continue;
          const dx = neighbour.x - body.x, dy = neighbour.y - body.y;
          const distance = Math.hypot(dx, dy) || 1;
          const nx = dx / distance, ny = dy / distance;
          const gap = distance - support(body, nx, ny) - support(neighbour, -nx, -ny);
          if (gap < 1.6 && Math.hypot(body.vx - neighbour.vx, body.vy - neighbour.vy) < 28) {
            body.contacts.push({ ...old, nx, ny, force: 0, limit: support(body, nx, ny), _stale: (old._stale || 0) + 1 });
          }
        }
      }
      this._pressure(dt);
      for (const body of this.bodies) {
        if (body.sleeping) continue;
        this._contactFriction(body, dt);
        this._membrane(body, dt);
        for (const contact of body.contacts) body._contactTimes.set(contact.key, this.time);
      }
      this._sleepIslands(dt);
      this._knownBodies = new Map(this.bodies.map(body => [body.id, body]));
    }

    _contactFriction(body, dt) {
      if (!body.contacts.length) return;
      const magnitude = Math.hypot(this.gravity.x, this.gravity.y);
      const gx = magnitude > .001 ? this.gravity.x / magnitude : 0;
      const gy = magnitude > .001 ? this.gravity.y / magnitude : 1;
      const floor = body.contacts.find(contact => typeof contact.key === 'string' && contact.nx * gx + contact.ny * gy > .32);
      if (floor) {
        const radius = support(body, floor.nx, floor.ny);
        const tx = -floor.ny, ty = floor.nx;
        const surfaceSpeed = body.vx * tx + body.vy * ty + body.omega * radius;
        const effectiveMass = body.inverseMass + radius * radius * body.inverseInertia;
        const normalAcceleration = Math.max(0, this.gravity.x * floor.nx + this.gravity.y * floor.ny);
        const normalImpulse = (normalAcceleration * dt + floor.force) / body.inverseMass;
        const impulse = clamp(-surfaceSpeed / effectiveMass,
          -SURFACE_FRICTION * normalImpulse, SURFACE_FRICTION * normalImpulse);
        body.vx += tx * impulse * body.inverseMass;
        body.vy += ty * impulse * body.inverseMass;
        if (this.time - body._lastExcitation < .7) body.omega += radius * impulse * body.inverseInertia;
      }
      // Viscoelastic rolling resistance dissipates the remaining rolling mode.
      // Apply it once per fixed step, independently of position-solver passes.
      const angularDrag = floor ? FLOOR_ROLLING_DRAG : JELLY_ROLLING_DRAG;
      const slidingDrag = floor ? 1.4 : body.supported ? .8 : .35;
      body.omega *= Math.exp(-angularDrag * dt);
      const tangentX = -gy, tangentY = gx;
      const tangentialSpeed = body.vx * tangentX + body.vy * tangentY;
      const slidingFactor = Math.exp(-slidingDrag * dt) - 1;
      body.vx += tangentX * tangentialSpeed * slidingFactor;
      body.vy += tangentY * tangentialSpeed * slidingFactor;
      if (body.supported && this.time - body._lastExcitation > .6) {
        body.vx *= Math.exp(-6 * dt);
        body.vy *= Math.exp(-6 * dt);
        body.omega *= Math.exp(-10 * dt);
      }
      const supportedTangentialSpeed = floor ? body.vx * -floor.ny + body.vy * floor.nx : 0;
      if (floor && this.time - body._lastExcitation > 2 && Math.abs(supportedTangentialSpeed) < 2 && Math.abs(body.omega) < .08) {
        body.vx -= -floor.ny * supportedTangentialSpeed;
        body.vy -= floor.nx * supportedTangentialSpeed;
        body.omega = 0;
      }
      if (Math.abs(body.omega) < .0002) body.omega = 0;
      if (Math.abs(body.vx) < .002) body.vx = 0;
    }

    _sleepIslands(dt) {
      const byId = new Map(this.bodies.map(body => [body.id, body]));
      const magnitude = Math.hypot(this.gravity.x, this.gravity.y);
      const gx = magnitude > .001 ? this.gravity.x / magnitude : 0;
      const gy = magnitude > .001 ? this.gravity.y / magnitude : 1;
      for (const body of this.bodies) {
        if (body.sleeping) continue;
        let motion = Infinity;
        if (body._previousNodes && body._stepX != null) {
          motion = 0;
          const cos = Math.cos(body.angle), sin = Math.sin(body.angle);
          const oldCos = Math.cos(body._stepAngle), oldSin = Math.sin(body._stepAngle);
          for (let i = 0; i < body.nodes.length; i++) {
            const node = body.nodes[i], old = body._previousNodes[i];
            const x = body.x + node.x * cos - node.y * sin;
            const y = body.y + node.x * sin + node.y * cos;
            const oldX = body._stepX + old.x * oldCos - old.y * oldSin;
            const oldY = body._stepY + old.x * oldSin + old.y * oldCos;
            motion = Math.max(motion, Math.hypot(x - oldX, y - oldY));
          }
        }
        body._frameMotion = motion;
        const quiet = this.time > body._wakeUntil && body.age > .8 &&
          motion < .035 && Math.hypot(body.vx, body.vy) < 16 && Math.abs(body.omega) < .15 &&
          Math.abs(body._compressionVX) + Math.abs(body._compressionVY) < .09 &&
          body._impactPressureX + body._impactPressureY < .004;
        body._quietTime = quiet ? body._quietTime + dt : 0;
      }
      const visited = new Set();
      for (const seed of this.bodies) {
        if (visited.has(seed.id)) continue;
        const island = [], pending = [seed];
        let anchored = false;
        while (pending.length) {
          const body = pending.pop();
          if (!body || visited.has(body.id)) continue;
          visited.add(body.id);
          island.push(body);
          for (const contact of body.contacts) {
            if (typeof contact.key === 'string' && contact.nx * gx + contact.ny * gy > .32) anchored = true;
            const neighbour = byId.get(contact.key);
            if (neighbour) pending.push(neighbour);
          }
        }
        if (!anchored) continue;
        // In a packed island, sub-pixel load redistribution can leave one small
        // trapped body perpetually fighting its neighbours. Detect the anchored
        // island's low-energy state, not just independent per-body counters.
        const quietIsland = island.every(body => body.sleeping || body._quietTime > .65);
        const settledIsland = island.every(body => body.sleeping ||
          (body.age > 3 && this.time - body._lastExcitation > 3 && this.time > body._wakeUntil &&
            body.contacts.length > 0 && body._frameMotion < .32 &&
            Math.hypot(body.vx, body.vy) < 28 && Math.abs(body.omega) < .04 &&
            body._impactPressureX + body._impactPressureY < .002));
        if (!quietIsland && !settledIsland) continue;
        for (const body of island) {
          if (body.sleeping) continue;
          body.sleeping = true;
          body.vx = body.vy = body.omega = 0;
          body._compressionVX = body._compressionVY = 0;
          body._impactPressureX = body._impactPressureY = body.impact = 0;
          body._sleepX = body.x;
          body._sleepY = body.y;
          body._sleepAngle = body.angle;
          body._sleepGravity = { x: this.gravity.x, y: this.gravity.y };
          for (const node of body.nodes) node.vx = node.vy = 0;
        }
      }
    }

    _pressure(dt) {
      const byId = new Map(this.bodies.map(body => [body.id, body]));
      const magnitude = Math.hypot(this.gravity.x, this.gravity.y);
      const gx = magnitude > .001 ? this.gravity.x / magnitude : 0;
      const gy = magnitude > .001 ? this.gravity.y / magnitude : 1;
      const weightScale = Math.min(1.5, magnitude / GRAVITY);
      const ordered = this.bodies.slice().sort((a, b) => (a.x - b.x) * gx + (a.y - b.y) * gy);
      for (const body of ordered) body.supportedLoad = 0;
      for (const body of ordered) {
        const alignment = contact => contact.nx * gx + contact.ny * gy;
        const supports = body.contacts.filter(contact => alignment(contact) > .32 &&
          (typeof contact.key === 'string' || (byId.has(contact.key) &&
            (byId.get(contact.key).x - body.x) * gx + (byId.get(contact.key).y - body.y) * gy > .1)));
        body.supported = supports.length > 0;
        body._supports = supports;
        const totalWeight = body.r * body.r + body.supportedLoad;
        const totalSupport = supports.reduce((sum, contact) => sum + alignment(contact) * alignment(contact), 0);
        for (const contact of supports) {
          const lower = byId.get(contact.key);
          if (lower) lower.supportedLoad += totalWeight * alignment(contact) * alignment(contact) / totalSupport;
        }
      }
      for (const body of ordered) {
        if (body.sleeping) continue;
        const supportedByJelly = body._supports.some(contact => typeof contact.key === 'number');
        const loadRatio = body.supportedLoad / (body.r * body.r);
        const restingPressure = body.supported ? (supportedByJelly ? .15 : .07) : 0;
        const loadPressure = body.supported ? .13 * Math.sqrt(loadRatio) : 0;
        const staticPressure = Math.min(.29, (restingPressure + loadPressure) * weightScale);
        const staticRate = this.time - body._lastExcitation < .8 || this.time < body._pressureFastUntil ? 12 : 2.5;
        body._staticPressureY += (staticPressure * gy * gy - body._staticPressureY) * (1 - Math.exp(-staticRate * dt));
        const targetY = clamp(body._staticPressureY + body._impactPressureY, 0, .395);
        const sideContacts = body.contacts.filter(contact => Math.abs(contact.nx) > .65);
        body._staticPressureX += ((sideContacts.length ? .025 : 0) + staticPressure * gx * gx - body._staticPressureX) * (1 - Math.exp(-staticRate * dt));
        const targetX = clamp(body._staticPressureX + body._impactPressureX, 0, .19);
        const compressionDamping = this.time - body._lastExcitation < .6 ? 18 : 36;
        body._compressionVY += ((targetY - body.compressionY) * 330 - body._compressionVY * compressionDamping) * dt;
        body._compressionVX += ((targetX - body.compressionX) * 330 - body._compressionVX * compressionDamping) * dt;
        body.compressionY = clamp(body.compressionY + body._compressionVY * dt, -.035, .42);
        body.compressionX = clamp(body.compressionX + body._compressionVX * dt, -.025, .22);
        body._impactPressureY *= Math.exp(-7 * dt);
        body._impactPressureX *= Math.exp(-7 * dt);
        // Nearly preserve area: pressure shortens the loaded axis and pushes the
        // free sides outward. The remaining area change represents thickness.
        body._scaleX = Math.pow(1 / (1 - body.compressionY), .9) * (1 - body.compressionX);
        body._scaleY = (1 - body.compressionY) * Math.pow(1 / (1 - body.compressionX), .9);
        this._supportTorque(body, dt);
      }
    }

    _supportTorque(body, dt) {
      const shape = TYPES[body.level].shape;
      const sides = shape === 'square' || shape === 'diamond' ? 4 : shape === 'triangle' ? 3 : shape === 'pentagon' ? 5 : 0;
      const gravityMagnitude = Math.hypot(this.gravity.x, this.gravity.y);
      const gx = gravityMagnitude > .001 ? this.gravity.x / gravityMagnitude : 0;
      const gy = gravityMagnitude > .001 ? this.gravity.y / gravityMagnitude : 1;
      if (!sides || !body.supported || Math.abs(body.vx * gx + body.vy * gy) > 180) return;
      // A jammed pile has several valid support normals. Continually steering
      // each polygon toward their changing average would pump angular energy.
      if (body.contacts.length > 2 || (!body._supports.some(contact => typeof contact.key === 'string') &&
        (body._supports.length !== 1 || Math.abs(body._supports[0].nx) > .14 || Math.abs(body.vx) > 4))) return;
      if (this.time - body._lastExcitation > 2 && body._supports.every(contact => typeof contact.key === 'number')) return;
      let nx = 0, ny = 0;
      for (const contact of body._supports) {
        const alignment = contact.nx * gx + contact.ny * gy;
        nx += contact.nx * alignment;
        ny += contact.ny * alignment;
      }
      const slope = Math.atan2(ny, nx) - Math.PI / 2;
      const offset = shape === 'diamond' ? Math.PI / 4 : 0;
      const period = TAU / sides;
      const target = Math.round((body.angle - slope - offset) / period) * period + slope + offset;
      const error = target - body.angle;
      // Contact torque rolls a corner onto its adjacent face. It is integrated,
      // not an angle snap, and remains interruptible by subsequent collisions.
      body.omega += (error * 54 - body.omega * 11) * dt;
      body.omega = clamp(body.omega, -3.5, 3.5);
    }

    _membrane(body, dt) {
      const cos = Math.cos(body.angle);
      const sin = Math.sin(body.angle);
      const contacts = body.contacts.map(contact => ({
        nx: contact.nx * cos + contact.ny * sin,
        ny: -contact.nx * sin + contact.ny * cos,
        limit: contact.limit,
        force: contact.force
      }));
      const targets = body.nodes.map(node => {
        const wx = (node.rx * cos - node.ry * sin) * body._scaleX;
        const wy = (node.rx * sin + node.ry * cos) * body._scaleY;
        return { x: wx * cos + wy * sin, y: -wx * sin + wy * cos };
      });
      let displaced = 0;
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        for (const contact of contacts) {
          const projection = target.x * contact.nx + target.y * contact.ny;
          const compression = Math.max(0, projection - contact.limit);
          if (compression > 0) {
            target.x -= contact.nx * compression;
            target.y -= contact.ny * compression;
            displaced += compression;
          }
        }
      }
      // Pressure redistributes the indentation to free sides, rather than scaling
      // the whole sprite. Neighbour coupling propagates the impact around its rim.
      const bulge = Math.min(body.r * .13, displaced / body.nodes.length * 1.05);
      for (let i = 0; i < body.nodes.length; i++) {
        const node = body.nodes[i];
        const target = targets[i];
        const length = Math.hypot(node.rx, node.ry) || 1;
        let free = 1;
        for (const contact of contacts) {
          const facing = (node.rx * contact.nx + node.ry * contact.ny) / length;
          free *= 1 - Math.pow(Math.max(0, facing), 2);
        }
        target.x += node.rx / length * bulge * free;
        target.y += node.ry / length * bulge * free;
        const previous = body.nodes[(i + body.nodes.length - 1) % body.nodes.length];
        const next = body.nodes[(i + 1) % body.nodes.length];
        const lapX = (previous.x - previous.rx) + (next.x - next.rx) - 2 * (node.x - node.rx);
        const lapY = (previous.y - previous.ry) + (next.y - next.ry) - 2 * (node.y - node.ry);
        const damping = this.time - body._lastExcitation < .65 ? 11.4 : 30;
        node.vx += ((target.x - node.x) * 245 + lapX * 42 - node.vx * damping) * dt;
        node.vy += ((target.y - node.y) * 245 + lapY * 42 - node.vy * damping) * dt;
        node.x += node.vx * dt;
        node.y += node.vy * dt;
        const offsetX = node.x - node.rx;
        const offsetY = node.y - node.ry;
        const offset = Math.hypot(offsetX, offsetY);
        const maxOffset = body.r * .56;
        if (offset > maxOffset) {
          node.x = node.rx + offsetX / offset * maxOffset;
          node.y = node.ry + offsetY / offset * maxOffset;
          node.vx *= .65;
          node.vy *= .65;
        }
        // Both membranes share the same contact plane, so a lower body flattens
        // under its load while the upper body flattens against its support.
        for (const contact of contacts) {
          const projection = node.x * contact.nx + node.y * contact.ny;
          const excess = Math.max(0, projection - contact.limit - .3);
          if (excess > 0) {
            node.x -= contact.nx * excess;
            node.y -= contact.ny * excess;
            const outwardSpeed = Math.max(0, node.vx * contact.nx + node.vy * contact.ny);
            node.vx -= contact.nx * outwardSpeed * .75;
            node.vy -= contact.ny * outwardSpeed * .75;
          }
        }
        // Physical walls also constrain the membrane while a shape rotates.
        const wx = body.x + node.x * cos - node.y * sin;
        const wy = body.y + node.x * sin + node.y * cos;
        const rimActive = body._enteredJar && (this.gravity.y < -1 || body.vy < -20 || body.contacts.some(contact => contact.key === 'rim'));
        const cappedY = rimActive ? clamp(wy, JAR.rimTop, FLOOR) : Math.min(FLOOR, wy);
        const bounds = boundsAt(cappedY);
        const correctionX = wy >= JAR.neckTop ? clamp(wx, bounds.left, bounds.right) - wx : 0;
        const correctionY = cappedY - wy;
        if (correctionX || correctionY) {
          node.x += correctionX * cos + correctionY * sin;
          node.y += -correctionX * sin + correctionY * cos;
          node.vx *= .7;
          node.vy *= .7;
        }
      }
    }
  }

  scope.JellyPhysics = { WIDTH, HEIGHT, WALL, FLOOR, DANGER, JAR, boundsAt, TYPES, World, makeBody, outline };
})(globalThis);
