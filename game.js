(function () {
  'use strict';
  const P = window.JellyPhysics, R = window.JellyRenderer;
  if (!P || !R) return;
  const $ = id => document.getElementById(id);
  const canvas = $('game-canvas'), ctx = canvas.getContext('2d');
  if (!ctx) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const stored = key => { try { return localStorage.getItem(key); } catch (_) { return null; } };
  const persist = (key, value) => { try { localStorage.setItem(key, String(value)); } catch (_) {} };
  let best = Math.max(0, Number(stored('jelly-merge-best')) || 0);
  let sound = stored('jelly-merge-muted') !== 'true';
  let audio, lastSound = 0, audioDisabled = false;
  let state = 'playing', score = 0, maxLevel = 0, current = 0, next = 0;
  let lastSpawn = 0, spawnStreak = 2;
  let aimX = 210, cooldown = 0, dangerTime = 0, hasDropped = false;
  let lastFrame = 0, elapsed = 0, comboTime = 0, lastMerge = -10, chain = 0;
  let pointer = null, focusReturn = null, particles = [], floats = [];
  let announcedLevel = 0;
  let motionMessageTimer = null;

  function activateAudio() {
    if (!sound || audioDisabled) return;
    try {
      if (!audio) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) { audioDisabled = true; return; }
        audio = new Audio();
      }
      if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch (_) { audioDisabled = true; }
  }

  function note(frequency, length, volume, bend) {
    if (!sound || !audio || audio.state !== 'running') return;
    try {
      const t = audio.currentTime, oscillator = audio.createOscillator(), gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, t);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(50, bend || frequency * .5), t + length);
      gain.gain.setValueAtTime(.001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + .008);
      gain.gain.exponentialRampToValueAtTime(.001, t + length);
      oscillator.connect(gain); gain.connect(audio.destination);
      oscillator.start(t); oscillator.stop(t + length + .02);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    } catch (_) {}
  }

  function announce(message) { $('announcement').textContent = message; }

  const world = new P.World({
    onMerge(event) {
      score += event.points;
      if (score > best) { best = score; persist('jelly-merge-best', best); }
      const newMax = Math.min(P.TYPES.length - 1, event.level);
      if (newMax > maxLevel) maxLevel = newMax;
      chain = elapsed - lastMerge < 1.35 ? chain + 1 : 1;
      lastMerge = elapsed;
      if (chain > 1 || event.level === P.TYPES.length) {
        $('combo').textContent = event.level === P.TYPES.length ? '太阳糖，甜蜜满分！' : `${chain} 连啵！`;
        $('combo').classList.add('visible'); comboTime = 1.25;
      }
      floats.push({x:event.x,y:event.y,text:`+${event.points}`,age:0});
      if (!motion.matches) {
        const color = P.TYPES[newMax].color;
        for (let i = 0; i < 11; i++) {
          const a = Math.random() * Math.PI * 2, speed = 35 + Math.random() * 80;
          particles.push({x:event.x,y:event.y,vx:Math.cos(a)*speed,vy:Math.sin(a)*speed-35,age:0,color,r:1.5+Math.random()*2.5});
        }
      }
      $('score').textContent = score;
      $('best-score').textContent = best;
      note(280 + newMax * 62, .25, .055, 600 + newMax * 95);
      if (newMax > announcedLevel) {
        announcedLevel = newMax;
        announce(`合成了${P.TYPES[newMax].name}，得分 ${score}。`);
      }
    },
    onImpact(event) {
      if (elapsed - lastSound < .09 || event.speed < 100) return;
      lastSound = elapsed;
      note(130 + event.body.level * 20 + Math.min(event.speed, 600) * .1, .115, .024, 70);
    }
  });

  function motionMessage(message, duration = 4200) {
    if (motionMessageTimer !== null) clearTimeout(motionMessageTimer);
    $('motion-message').textContent = message;
    $('motion-message').hidden = !message;
    if (message && duration) motionMessageTimer = setTimeout(() => {
      $('motion-message').hidden = true;
      motionMessageTimer = null;
    }, duration);
  }

  const motionController = window.JellyMotion ? new window.JellyMotion({
    onGravity(x, y) { world.setGravity(x, y); },
    onShake(vx, vy) { if (state === 'playing' && !document.hidden) world.shake(vx, vy); },
    isPlaying() { return state === 'playing' && !document.hidden; },
    onState(status, message) {
      const pending = status === 'requesting';
      const enabled = status === 'active' || status === 'waiting';
      $('motion-button').disabled = pending;
      $('motion-button').setAttribute('aria-pressed', String(enabled));
      $('motion-button').setAttribute('aria-label', pending ? '正在请求重力权限' : enabled ? '关闭重力感应' : '开启重力感应');
      if (status === 'active') motionMessage('重力感应已开启，倾斜或摇晃手机试试。');
      else if (status === 'waiting') motionMessage('轻轻倾斜手机，正在接收重力感应…', 0);
      else if (status === 'off') motionMessage('重力感应已关闭。', 2200);
      else if (status !== 'requesting') motionMessage(message || '当前浏览器无法使用重力感应。', 6000);
    }
  }) : null;

  function randomLevel() {
    const weights = maxLevel < 2 ? [.50, .36, .14] :
      maxLevel < 4 ? [.42, .32, .22, .04] : [.34, .30, .27, .09];
    const choices = weights.map((weight, level) => ({weight, level}))
      .filter(choice => spawnStreak < 2 || choice.level !== lastSpawn);
    let draw = Math.random() * choices.reduce((sum, choice) => sum + choice.weight, 0);
    let selected = choices[choices.length - 1].level;
    for (const choice of choices) {
      draw -= choice.weight;
      if (draw < 0) { selected = choice.level; break; }
    }
    spawnStreak = selected === lastSpawn ? spawnStreak + 1 : 1;
    lastSpawn = selected;
    return selected;
  }

  function drawPreview(target, level, size, locked) {
    R.drawMini(target, level, {size, locked});
    target.setAttribute('aria-label', P.TYPES[level].name);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(P.WIDTH * dpr); canvas.height = Math.round(P.HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (P.JAR && P.boundsAt) {
      const rows = [];
      for (let y = P.JAR.neckTop; y < P.FLOOR; y += 6) rows.push(y);
      rows.push(P.FLOOR);
      const edge = (y, side) => `${(P.boundsAt(y)[side] / P.WIDTH * 100).toFixed(3)}% ${(y / P.HEIGHT * 100).toFixed(3)}%`;
      const points = rows.map(y => edge(y, 'left')).concat(rows.slice().reverse().map(y => edge(y, 'right')));
      $('jar').style.setProperty('--jar-clip', `polygon(${points.join(',')})`);
    }
  }

  function setAim(value) {
    const radius = P.TYPES[current].r + 2;
    const left = P.JAR ? P.JAR.neckLeft : P.WALL;
    const right = P.JAR ? P.JAR.neckRight : P.WIDTH - P.WALL;
    aimX = clamp(Number(value), left + radius, right - radius);
  }

  function drop() {
    if (state !== 'playing' || cooldown > 0) return false;
    activateAudio();
    hasDropped = true;
    $('empty-hint').classList.add('is-gone');
    $('empty-hint').setAttribute('aria-hidden', 'true');
    world.add(current, aimX, 56, {vy:36,angle:(Math.random()-.5)*.3,omega:(Math.random()-.5)*.9});
    current = next; next = randomLevel(); cooldown = .42;
    setAim(aimX);
    return true;
  }

  function syncControls() {
    $('sound-button').setAttribute('aria-pressed', String(!sound));
    $('sound-button').setAttribute('aria-label', sound ? '关闭音效' : '开启音效');
    $('pause-button').setAttribute('aria-pressed', String(state === 'paused'));
    $('pause-button').setAttribute('aria-label', state === 'paused' ? '继续游戏' : '暂停游戏');
    $('pause-button').disabled = state === 'restart' || state === 'over';
    $('restart-button').disabled = state === 'restart';
    const disabled = state !== 'playing';
    canvas.setAttribute('aria-disabled', String(disabled));
  }

  function showOverlay(mode) {
    if (state === 'over' && mode !== 'restart') return;
    focusReturn = document.activeElement;
    state = mode;
    const content = {
      paused:['休息一下','果冻也陪你歇一会儿。','继续碰一碰',null],
      restart:['重新装一罐？','这一罐的果冻会清空，最好成绩会留下。','重新开始','继续这一局'],
      over:['这罐装满啦','', '再来一罐',null]
    }[mode];
    $('overlay-title').textContent = content[0];
    $('overlay-text').textContent = mode === 'over' ? `收获了 ${score} 分，合成到${P.TYPES[maxLevel].name}。\n这次，让它们靠得更近一点。` : content[1];
    $('overlay-primary').textContent = content[2];
    $('overlay-secondary').hidden = !content[3];
    $('overlay-secondary').textContent = content[3] || '';
    $('overlay').hidden = false;
    drawPreview($('overlay-jelly'), mode === 'paused' ? Math.max(3,maxLevel) : maxLevel, 130);
    syncControls();
    $('overlay-primary').focus({preventScroll:true});
    if (mode === 'over') announce(`这一罐装满了。最终得分 ${score}。`);
  }

  function resume() {
    if (state === 'over') return;
    state = 'playing'; $('overlay').hidden = true; syncControls();
    if (focusReturn && focusReturn.isConnected) focusReturn.focus({preventScroll:true});
    else canvas.focus({preventScroll:true});
    lastFrame = performance.now();
  }

  function reset() {
    world.clear(); score = 0; maxLevel = 0; announcedLevel = 0;
    current = 0; next = 0; lastSpawn = 0; spawnStreak = 2;
    cooldown = 0; dangerTime = 0; hasDropped = false;
    chain = 0; lastMerge = -10; comboTime = 0; elapsed = 0; particles = []; floats = [];
    $('score').textContent = 0; $('best-score').textContent = best;
    $('empty-hint').classList.remove('is-gone'); $('empty-hint').setAttribute('aria-hidden','false'); $('danger-hint').hidden = true;
    $('combo').classList.remove('visible'); $('overlay').hidden = true;
    state = 'playing'; setAim(210); syncControls();
    announce('新的一罐，开始碰一碰。');
    lastFrame = performance.now();
  }

  function checkDanger(dt) {
    // The loss line measures a pile against downward gravity. Turning the jar
    // upward or sideways is deliberate mixing, not a permanently full jar.
    if (world.gravity.y <= Math.abs(world.gravity.x) * .5) {
      dangerTime = 0;
      $('danger-hint').hidden = true;
      return;
    }
    const crowded = world.bodies.some(body => {
      if (body.age <= 1.2 || Math.abs(body.vy) >= 90) return false;
      const cos = Math.cos(body.angle), sin = Math.sin(body.angle);
      return body.nodes.some(node => body.y + node.x * sin + node.y * cos < P.DANGER);
    });
    dangerTime = crowded ? dangerTime + dt : Math.max(0, dangerTime - dt * 2);
    $('danger-hint').hidden = dangerTime < .35;
    if (dangerTime >= 2.2) showOverlay('over');
  }

  function renderEffects() {
    ctx.save();
    if (!motion.matches) for (const particle of particles) {
      ctx.globalAlpha = Math.max(0, 1 - particle.age / .65) * .75;
      ctx.fillStyle = particle.color; ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center'; ctx.font = '600 20px Georgia, serif'; ctx.fillStyle = '#8b3657';
    for (const item of floats) {
      ctx.globalAlpha = Math.min(1, Math.max(0, 1 - item.age / .85) * 2);
      ctx.fillText(item.text, item.x, item.y - (motion.matches ? 0 : item.age * 38));
    }
    ctx.restore();
  }

  function frame(timestamp) {
    const dt = Math.min(.05, Math.max(0, (timestamp - (lastFrame || timestamp)) / 1000));
    lastFrame = timestamp;
    if (state === 'playing') {
      elapsed += dt; cooldown = Math.max(0, cooldown - dt);
      world.step(dt); checkDanger(dt);
      for (const item of particles) { item.age += dt; item.x += item.vx * dt; item.y += item.vy * dt; item.vy += 190 * dt; }
      for (const item of floats) item.age += dt;
      particles = particles.filter(p => p.age < .65); floats = floats.filter(p => p.age < .85);
      if (comboTime > 0) { comboTime -= dt; if (comboTime <= 0) $('combo').classList.remove('visible'); }
    }
    R.drawScene(ctx, world, {time:elapsed,aimX,currentLevel:current,showAim:state === 'playing',dropReady:cooldown === 0,danger:clamp(dangerTime/2.2,0,1),reducedMotion:motion.matches,focused:document.activeElement === canvas});
    renderEffects();
    requestAnimationFrame(frame);
  }

  function eventAim(event) {
    const rect = canvas.getBoundingClientRect();
    setAim((event.clientX - rect.left) / rect.width * P.WIDTH);
  }
  function hitJar(event) {
    if (!P.JAR || !P.boundsAt) return true;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * P.WIDTH;
    const y = (event.clientY - rect.top) / rect.height * P.HEIGHT;
    if (y < P.JAR.neckTop - 16 || y > P.FLOOR + 8) return false;
    const edge = P.boundsAt(y);
    return x >= edge.left - 8 && x <= edge.right + 8;
  }
  canvas.addEventListener('pointermove', event => { if (state === 'playing') eventAim(event); });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || state !== 'playing' || pointer !== null || !hitJar(event)) return;
    event.preventDefault(); activateAudio(); pointer = event.pointerId;
    canvas.focus({preventScroll:true}); canvas.setPointerCapture(pointer); eventAim(event);
  });
  canvas.addEventListener('pointerup', event => {
    if (pointer !== event.pointerId) return;
    eventAim(event); pointer = null; drop();
  });
  canvas.addEventListener('pointercancel', () => { pointer = null; });
  canvas.addEventListener('lostpointercapture', () => { pointer = null; });
  $('sound-button').addEventListener('click', () => { sound = !sound; persist('jelly-merge-muted', !sound); activateAudio(); syncControls(); if (sound) note(500,.12,.03,350); });
  $('motion-button').addEventListener('click', () => {
    if (!motionController) { motionMessage('重力感应未加载，请重新打开游戏。'); return; }
    if (motionController.active || motionController.status === 'waiting') motionController.disable();
    else motionController.enable();
  });
  $('pause-button').addEventListener('click', () => { if (state === 'paused') resume(); else if (state === 'playing') showOverlay('paused'); });
  $('restart-button').addEventListener('click', () => { if (hasDropped && state !== 'over') showOverlay('restart'); else reset(); });
  $('overlay-primary').addEventListener('click', () => { if (state === 'paused') resume(); else { reset(); canvas.focus({preventScroll:true}); } });
  $('overlay-secondary').addEventListener('click', resume);
  document.addEventListener('keydown', event => {
    if (event.repeat && (event.code === 'KeyP' || event.key === 'Escape')) { event.preventDefault(); return; }
    if (state !== 'playing') {
      if ((event.key === 'Escape' || event.code === 'KeyP') && state !== 'over') { event.preventDefault(); resume(); }
      if (event.key === 'Tab' && !$('overlay').hidden) {
        const first = $('overlay-primary'), last = $('overlay-secondary').hidden ? first : $('overlay-secondary');
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
      return;
    }
    if (event.code === 'KeyP' || event.key === 'Escape') { event.preventDefault(); showOverlay('paused'); return; }
    if (event.target.tagName === 'BUTTON' || event.target.tagName === 'INPUT') return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault(); setAim(aimX + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 35 : 12));
    }
    if (event.code === 'Space') { event.preventDefault(); if (!event.repeat) drop(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'playing' && hasDropped) showOverlay('paused'); });
  window.addEventListener('resize', resize);

  resize(); reset();
  window.JellyGame = Object.freeze({
    get state() { return state; },
    get score() { return score; },
    get maxLevel() { return maxLevel; },
    get current() { return current; },
    get next() { return next; },
    get danger() { return dangerTime; },
    world, drop, reset, setAim,
    pause() { if (state === 'playing') showOverlay('paused'); }
  });
  requestAnimationFrame(frame);
})();
