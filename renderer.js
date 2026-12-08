(function (global) {
  'use strict';

  // The soft silhouette is supplied by the solver; lighting stays in its local
  // coordinates so squash changes the highlight rather than scaling a sprite.
  const TAU = Math.PI * 2;
  let grainCanvas;
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

  function rgba(hex, alpha) {
    if (!hex || hex[0] !== '#') return `rgba(224,80,121,${alpha})`;
    let value = hex.slice(1);
    if (value.length === 3) value = value.split('').map(c => c + c).join('');
    const rgb = parseInt(value, 16);
    return `rgba(${rgb >> 16},${(rgb >> 8) & 255},${rgb & 255},${alpha})`;
  }

  function silhouette(ctx, points, inset = 1) {
    const count = points.length;
    if (!count) return;
    const first = points[0], previous = points[count - 1];
    ctx.beginPath();
    ctx.moveTo((first.x + previous.x) * .5 * inset, (first.y + previous.y) * .5 * inset);
    for (let i = 0; i < count; i++) {
      const point = points[i], next = points[(i + 1) % count];
      ctx.quadraticCurveTo(point.x * inset, point.y * inset,
        (point.x + next.x) * .5 * inset, (point.y + next.y) * .5 * inset);
    }
    ctx.closePath();
  }

  function grain() {
    if (grainCanvas) return grainCanvas;
    grainCanvas = document.createElement('canvas');
    grainCanvas.width = grainCanvas.height = 96;
    const texture = grainCanvas.getContext('2d');
    const pixels = texture.createImageData(96, 96);
    let seed = 194771;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const sample = (seed >>> 16) & 255;
      const shade = sample > 125 ? 255 : 104;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = shade;
      pixels.data[i + 3] = sample > 225 ? 45 : 12;
    }
    texture.putImageData(pixels, 0, 0);
    return grainCanvas;
  }

  function pointsFor(body) {
    if (body.nodes && body.nodes.length > 2) return body.nodes;
    return global.JellyPhysics.outline(body.level, 40);
  }

  function drawBody(ctx, body, options = {}) {
    const physics = global.JellyPhysics;
    const type = physics.TYPES[body.level];
    if (!type) return;
    const points = pointsFor(body);
    const radius = body.r || type.r;
    const alpha = options.alpha == null ? 1 : options.alpha;
    const scale = options.scale == null ? 1 : options.scale;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(body.x || 0, body.y || 0);
    ctx.rotate(body.angle || 0);
    ctx.scale(scale, scale);

    if (options.outlineOnly) {
      silhouette(ctx, points);
      ctx.strokeStyle = rgba(type.color, .45);
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
      return;
    }

    const base = ctx.createLinearGradient(-radius * .45, -radius, radius * .4, radius);
    base.addColorStop(0, type.light || '#ffd7e2');
    base.addColorStop(.24, type.color);
    base.addColorStop(.72, type.color);
    base.addColorStop(1, type.dark || '#b83b72');
    silhouette(ctx, points);
    ctx.fillStyle = base;
    ctx.fill();

    ctx.save();
    silhouette(ctx, points);
    ctx.clip();

    // The pale rim and saturated core mimic light passing through thick jelly.
    const core = ctx.createRadialGradient(radius * .14, radius * .14, radius * .08,
      radius * .02, radius * .09, radius * 1.08);
    core.addColorStop(0, rgba(type.dark, .32));
    core.addColorStop(.55, rgba(type.dark, .08));
    core.addColorStop(.82, 'rgba(255,244,233,.16)');
    core.addColorStop(1, 'rgba(255,255,255,.76)');
    ctx.fillStyle = core;
    ctx.fillRect(-radius * 1.3, -radius * 1.3, radius * 2.6, radius * 2.6);

    const light = ctx.createRadialGradient(-radius * .43, -radius * .65, 0,
      -radius * .43, -radius * .65, radius * 1.23);
    light.addColorStop(0, 'rgba(255,255,255,.58)');
    light.addColorStop(.4, 'rgba(255,255,255,.14)');
    light.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = light;
    ctx.fillRect(-radius * 1.3, -radius * 1.3, radius * 2.6, radius * 2.6);

    const bounce = ctx.createRadialGradient(radius * .2, radius * .64, 0,
      radius * .15, radius * .55, radius * .91);
    bounce.addColorStop(0, 'rgba(255,237,190,.36)');
    bounce.addColorStop(.8, 'rgba(255,249,230,0)');
    ctx.fillStyle = bounce;
    ctx.fillRect(-radius * 1.3, -radius * 1.3, radius * 2.6, radius * 2.6);

    if (!options.reflection) {
      ctx.globalAlpha *= .52;
      ctx.fillStyle = ctx.createPattern(grain(), 'repeat');
      ctx.fillRect(-radius * 1.3, -radius * 1.3, radius * 2.6, radius * 2.6);
      ctx.globalAlpha /= .52;

      // Use the actual deformed contour for the elongated studio reflection.
      const arc = points.filter(p => {
        const angle = Math.atan2(p.y, p.x);
        return angle > -2.8 && angle < -1.63;
      });
      if (arc.length > 2) {
        ctx.beginPath();
        ctx.moveTo(arc[0].x * .86, arc[0].y * .86);
        for (let i = 1; i < arc.length - 1; i++) {
          const point = arc[i], next = arc[i + 1];
          ctx.quadraticCurveTo(point.x * .86, point.y * .86,
            (point.x + next.x) * .43, (point.y + next.y) * .43);
        }
        ctx.strokeStyle = 'rgba(255,255,255,.93)';
        ctx.lineWidth = clamp(radius * .105, 1.8, 6.5);
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(-radius * .13, -radius * .69);
      ctx.rotate(-.35);
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * .085, radius * .045, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Tiny trapped air bubbles are fixed to the material, never flickering.
      ctx.strokeStyle = 'rgba(255,255,255,.2)';
      ctx.lineWidth = .65;
      for (let i = 0; i < 4; i++) {
        const phase = i * 2.37 + body.level * .77;
        const reach = radius * (.26 + (i % 3) * .12);
        const x = Math.cos(phase) * reach, y = Math.sin(phase) * reach;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(.6, radius * (.014 + (i % 2) * .012)), 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();

    silhouette(ctx, points, .988);
    const rim = ctx.createLinearGradient(-radius, -radius, radius, radius);
    rim.addColorStop(0, 'rgba(255,255,255,.86)');
    rim.addColorStop(.44, 'rgba(255,255,255,.32)');
    rim.addColorStop(1, rgba(type.dark, .43));
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(.8, radius * .025);
    ctx.stroke();
    ctx.restore();
  }

  function drawMini(canvas, level, options = {}) {
    if (!canvas || !global.JellyPhysics) return;
    const size = options.size || 48;
    const dpr = Math.min(global.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const type = global.JellyPhysics.TYPES[level];
    if (!type) return;
    const body = global.JellyPhysics.makeBody(level, size / 2, size / 2);
    body.angle = -.08;
    drawBody(ctx, body, {scale: size * .4 / type.r, alpha: options.locked ? .24 : 1});
  }

  function shadow(ctx, body, floor) {
    const distance = Math.max(0, floor - body.y - body.r);
    const opacity = .16 * Math.exp(-distance / 85);
    if (opacity < .008) return;
    ctx.save();
    ctx.translate(body.x, floor + 1);
    ctx.scale(1, .16);
    const radius = body.r * (1 + Math.min(distance, 160) / 220);
    const shade = ctx.createRadialGradient(0, 0, radius * .1, 0, 0, radius);
    shade.addColorStop(0, `rgba(129,64,80,${opacity})`);
    shade.addColorStop(1, 'rgba(129,64,80,0)');
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function jarGeometry(physics) {
    const jar = Object.assign({
      neckLeft: 80, neckRight: 340, neckTop: 38, neckBottom: 94,
      shoulderBottom: 190, bottomStart: 530, bottomRadius: 48
    }, physics.JAR || {});
    const bounds = typeof physics.boundsAt === 'function' ? y => physics.boundsAt(y) : y => {
      let left = jar.neckLeft;
      if (y > jar.neckBottom && y < jar.shoulderBottom) {
        const t = (y - jar.neckBottom) / (jar.shoulderBottom - jar.neckBottom);
        left += (physics.WALL - jar.neckLeft) * t * t * (3 - 2 * t);
      } else if (y >= jar.shoulderBottom) {
        left = physics.WALL;
        if (y > jar.bottomStart) {
          const t = clamp((y - jar.bottomStart) / jar.bottomRadius, 0, 1);
          left += jar.bottomRadius * (1 - Math.sqrt(1 - t * t));
        }
      }
      return {left, right: physics.WIDTH - left, slope: 0};
    };
    return {jar, bounds};
  }

  // Sampling the exact collision boundary keeps glass, clipping and collisions
  // in agreement, including the narrowed mouth and curved bottom corners.
  function jarContour(ctx, geometry, floor, options = {}) {
    const top = options.top == null ? geometry.jar.neckTop : options.top;
    const inset = options.inset || 0;
    const rows = [];
    for (let y = top; y < floor; y += 3) rows.push(y);
    rows.push(floor);
    ctx.beginPath();
    for (let i = 0; i < rows.length; i++) {
      const y = rows[i], x = geometry.bounds(y).left + inset;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      const y = rows[i];
      ctx.lineTo(geometry.bounds(y).right - inset, y);
    }
    if (options.close !== false) ctx.closePath();
  }

  function glassSide(ctx, geometry, side, start, end, inset) {
    ctx.beginPath();
    for (let y = start; y <= end; y += 3) {
      const edges = geometry.bounds(y);
      const x = side === 'left' ? edges.left + inset : edges.right - inset;
      if (y === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  function glassLip(ctx, geometry, width, front) {
    const {jar} = geometry;
    const centerX = width / 2, centerY = jar.neckTop + 2;
    const inner = (jar.neckRight - jar.neckLeft) / 2;
    const outer = inner + 12;
    const from = front ? 0 : Math.PI, to = front ? Math.PI : TAU;
    const glass = ctx.createLinearGradient(0, centerY - 12, 0, centerY + 13);
    glass.addColorStop(0, 'rgba(255,255,255,.9)');
    glass.addColorStop(.48, 'rgba(247,226,232,.28)');
    glass.addColorStop(1, 'rgba(203,153,170,.48)');
    ctx.beginPath();
    ctx.ellipse(centerX, centerY, outer, 12, 0, from, to);
    ctx.ellipse(centerX, centerY, inner, 7, 0, to, from, true);
    ctx.closePath();
    ctx.fillStyle = glass;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(centerX, centerY, outer, 12, 0, from, to);
    ctx.strokeStyle = front ? 'rgba(255,255,255,.93)' : 'rgba(173,121,139,.35)';
    ctx.lineWidth = front ? 2.6 : 1.3;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(centerX, centerY, inner, 7, 0, from, to);
    ctx.strokeStyle = front ? 'rgba(168,112,131,.39)' : 'rgba(255,255,255,.87)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  function drawScene(ctx, world, options = {}) {
    const physics = global.JellyPhysics;
    if (!ctx || !physics) return;
    const {WIDTH: width, HEIGHT: height, FLOOR: floor, DANGER: dangerY} = physics;
    const geometry = jarGeometry(physics);
    const {jar, bounds} = geometry;
    ctx.clearRect(0, 0, width, height);
    ctx.save();

    // The canvas has no rectangular background. Only the actual glass vessel,
    // its contents and its short contact shadow contribute nontransparent pixels.
    ctx.save();
    ctx.translate(width / 2, floor + 9);
    ctx.scale(1, .065);
    const grounding = ctx.createRadialGradient(0, 0, 25, 0, 0, width * .42);
    grounding.addColorStop(0, 'rgba(146,88,109,.19)');
    grounding.addColorStop(.65, 'rgba(146,88,109,.08)');
    grounding.addColorStop(1, 'rgba(146,88,109,0)');
    ctx.fillStyle = grounding;
    ctx.beginPath();
    ctx.arc(0, 0, width * .42, 0, TAU);
    ctx.fill();
    ctx.restore();

    const studio = ctx.createLinearGradient(0, jar.neckTop, 0, floor);
    studio.addColorStop(0, 'rgba(255,248,249,.59)');
    studio.addColorStop(.45, 'rgba(255,246,248,.76)');
    studio.addColorStop(1, 'rgba(244,206,218,.45)');
    jarContour(ctx, geometry, floor);
    ctx.fillStyle = studio;
    ctx.fill();

    ctx.save();
    jarContour(ctx, geometry, floor);
    ctx.clip();
    const softbox = ctx.createRadialGradient(width * .47, height * .36, 4,
      width * .47, height * .36, width * .59);
    softbox.addColorStop(0, 'rgba(255,255,255,.52)');
    softbox.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = softbox;
    ctx.fillRect(0, jar.neckTop, width, floor - jar.neckTop);

    const bottomGlass = ctx.createLinearGradient(0, floor - 18, 0, floor);
    bottomGlass.addColorStop(0, 'rgba(234,194,208,0)');
    bottomGlass.addColorStop(.6, 'rgba(230,186,202,.12)');
    bottomGlass.addColorStop(1, 'rgba(255,255,255,.6)');
    ctx.fillStyle = bottomGlass;
    ctx.fillRect(0, floor - 18, width, 18);
    ctx.restore();

    // The rear half of an open glass ring sits behind anything being dropped;
    // the front half is painted last, leaving the opening visibly hollow.
    glassLip(ctx, geometry, width, false);
    const bodies = world.bodies.slice().sort((a, b) => a.y - b.y);
    ctx.save();
    jarContour(ctx, geometry, floor, {top: -120});
    ctx.clip();
    for (const body of bodies) shadow(ctx, body, floor);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, floor - 9, width, 9);
    ctx.clip();
    for (const body of bodies) {
      const distance = floor - body.y - body.r;
      if (distance > 35) continue;
      ctx.save();
      ctx.translate(0, floor * 1.18 - 8);
      ctx.scale(1, -.18);
      drawBody(ctx, body, {alpha: .08 * clamp(1 - distance / 65, 0, 1), reflection: true});
      ctx.restore();
    }
    ctx.restore();

    const danger = clamp(options.danger || 0, 0, 1);
    const dangerEdges = bounds(dangerY);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dangerEdges.left + 9, dangerY);
    ctx.lineTo(dangerEdges.right - 9, dangerY);
    ctx.strokeStyle = danger > 0 ? `rgba(181,57,78,${.42 + danger * .45})` : 'rgba(153,91,111,.24)';
    ctx.lineWidth = danger > 0 ? 1.5 : 1;
    ctx.setLineDash(danger > 0 ? [] : [3, 6]);
    ctx.stroke();
    ctx.restore();

    if (options.showAim && physics.TYPES[options.currentLevel]) {
      const type = physics.TYPES[options.currentLevel];
      const aimX = clamp(options.aimX == null ? width / 2 : options.aimX,
        jar.neckLeft + type.r + 1, jar.neckRight - type.r - 1);
      const bottomBounds = bounds(floor - type.r);
      let endY = floor - type.r;
      // Near the curved heel the aim trail ends on the actual jar boundary.
      if (aimX - type.r < bottomBounds.left || aimX + type.r > bottomBounds.right) {
        for (let y = jar.shoulderBottom; y < floor - type.r; y += 2) {
          const edges = bounds(y + type.r);
          if (aimX - type.r < edges.left || aimX + type.r > edges.right) { endY = y; break; }
        }
      }
      for (const body of bodies) {
        const reach = type.r + body.r;
        const dx = Math.abs(body.x - aimX);
        if (dx < reach) endY = Math.min(endY, body.y - Math.sqrt(reach * reach - dx * dx));
      }
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(aimX, 77 + type.r * .25);
      ctx.lineTo(aimX, Math.max(90, endY));
      ctx.setLineDash([2, 7]);
      ctx.strokeStyle = rgba(type.dark, .25);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.ellipse(aimX, endY + type.r * .75, type.r * .55, 3, 0, 0, TAU);
      ctx.fillStyle = rgba(type.color, .14);
      ctx.fill();
      ctx.restore();
      const preview = physics.makeBody(options.currentLevel, aimX, 56);
      preview.angle = -.08;
      drawBody(ctx, preview, {alpha: options.dropReady === false ? .48 : 1});
    }
    for (const body of bodies) drawBody(ctx, body);
    ctx.restore();

    // A broad pale edge plus a restrained rose edge describes thick glass. Both
    // follow the real shoulders and rounded heel instead of outlining a box.
    jarContour(ctx, geometry, floor, {close: false});
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.88)';
    ctx.lineWidth = 6;
    ctx.stroke();
    jarContour(ctx, geometry, floor, {close: false});
    ctx.strokeStyle = 'rgba(172,120,140,.37)';
    ctx.lineWidth = 1.35;
    ctx.stroke();

    glassSide(ctx, geometry, 'left', jar.neckTop + 20, floor - 8, 4.5);
    ctx.strokeStyle = 'rgba(255,255,255,.74)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    glassSide(ctx, geometry, 'right', jar.neckTop + 20, floor - 12, 4);
    ctx.strokeStyle = 'rgba(255,255,255,.52)';
    ctx.lineWidth = 1.7;
    ctx.stroke();

    glassSide(ctx, geometry, 'left', jar.neckBottom + 20, jar.shoulderBottom + 160, 12);
    ctx.strokeStyle = 'rgba(255,255,255,.34)';
    ctx.lineWidth = 8;
    ctx.stroke();
    glassSide(ctx, geometry, 'right', jar.shoulderBottom - 20, jar.shoulderBottom + 115, 12);
    ctx.strokeStyle = 'rgba(255,255,255,.23)';
    ctx.lineWidth = 5;
    ctx.stroke();

    glassLip(ctx, geometry, width, true);
    if (options.focused) {
      jarContour(ctx, geometry, floor, {close: false, inset: -6});
      ctx.strokeStyle = 'rgba(164,71,106,.7)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(width / 2, jar.neckTop + 2, (jar.neckRight - jar.neckLeft) / 2 + 17, 17, 0, Math.PI, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  global.JellyRenderer = Object.freeze({drawBody, drawMini, drawScene});
})(globalThis);
