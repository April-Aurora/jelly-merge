(function (global) {
  'use strict';

  const BASE_GRAVITY = 1060;
  const SENSOR_TIMEOUT = 4000;
  const UPDATE_INTERVAL = 1000 / 30;
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const vector = value => value && ['x', 'y', 'z'].every(axis => Number.isFinite(value[axis]))
    ? {x: value.x, y: value.y, z: value.z} : null;
  const magnitude = value => Math.hypot(value.x, value.y, value.z);

  // Keep the handset-tested downhill convention separate from linear inertia.
  // Their signs differ: reusing the inertial projection reversed this phone's
  // gravity. Native gravity and browser proper acceleration are not universal
  // synonyms, so this convention still needs verification on the target phone.
  function gravityProject(value, angle) {
    const radians = angle * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    return {x: value.x * c - value.y * s, y: -value.x * s - value.y * c};
  }

  // Linear acceleration describes the moving container. Jelly gets the
  // opposite impulse, expressed with canvas y downward after screen rotation.
  function inertialProject(value, angle) {
    const radians = angle * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    return {x: -value.x * c + value.y * s, y: value.x * s + value.y * c};
  }

  class JellyMotion {
    constructor(options = {}) {
      this.onGravity = options.onGravity || function () {};
      this.onShake = options.onShake || function () {};
      this.onState = options.onState || function () {};
      this.isPlaying = options.isPlaying || (() => true);
      this._status = 'off';
      this._enabled = false;
      this._token = 0;
      this._pendingEnable = null;
      this._interval = null;
      this._timeout = null;
      this._listening = false;
      this._orientationTarget = null;
      this._onMotion = event => this._motion(event);
      this._onVisibility = () => this._resetSample(this._now());
      this._onOrientation = () => this._resetSample(this._now());
      this._resetSample(0);
    }

    get active() { return this._enabled && this._status === 'active'; }
    get status() { return this._status; }

    _now() { return global.performance && global.performance.now ? global.performance.now() : Date.now(); }

    _state(status, message) {
      this._status = status;
      this.onState(status, message || '');
    }

    async enable() {
      if (this._pendingEnable) return this._pendingEnable;
      if (this._enabled) return true;
      // _enable invokes requestPermission before its first await, preserving the
      // click's transient activation rather than requesting from a later task.
      const task = this._enable();
      this._pendingEnable = task;
      try { return await task; }
      finally { if (this._pendingEnable === task) this._pendingEnable = null; }
    }

    async _enable() {
      const token = ++this._token;
      if (!global.isSecureContext) {
        this._state('unavailable', '重力感应需要在支持的手机浏览器中通过安全页面打开。');
        return false;
      }
      const MotionEvent = global.DeviceMotionEvent;
      if (!MotionEvent || typeof global.addEventListener !== 'function') {
        this._state('unavailable', '这个浏览器不支持重力感应，请换手机浏览器打开。');
        return false;
      }
      this._enabled = true;
      try {
        if (typeof MotionEvent.requestPermission === 'function') {
          this._state('requesting', '请允许浏览器使用动作与方向。');
          const permission = await MotionEvent.requestPermission();
          if (token !== this._token || !this._enabled) return false;
          if (permission !== 'granted') {
            this._enabled = false;
            this._state('denied', '没有获得动作权限。你可以在浏览器设置中允许后再试。');
            return false;
          }
        }
        if (token !== this._token || !this._enabled) return false;
        this._resetSample(this._now());
        global.addEventListener('devicemotion', this._onMotion, {passive: true});
        global.addEventListener('orientationchange', this._onOrientation, {passive: true});
        if (global.document) global.document.addEventListener('visibilitychange', this._onVisibility);
        const orientation = global.screen && global.screen.orientation;
        if (orientation && typeof orientation.addEventListener === 'function') {
          orientation.addEventListener('change', this._onOrientation);
          this._orientationTarget = orientation;
        }
        this._listening = true;
        this._state('waiting', '等手机传来第一条重力数据。');
        this._interval = global.setInterval(() => this._tick(), UPDATE_INTERVAL);
        this._timeout = global.setTimeout(() => {
          if (token !== this._token || !this._enabled || this.active) return;
          this._enabled = false;
          this._cleanup();
          this._state('unavailable', '没有收到重力数据，请换手机浏览器打开。');
        }, SENSOR_TIMEOUT);
        return true;
      } catch (error) {
        if (token !== this._token || !this._enabled) return false;
        this._enabled = false;
        this._cleanup();
        if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
          this._state('denied', '动作权限没有开启，请通过按钮允许浏览器使用。');
        } else {
          this._state('error', '重力感应没有开启成功，请重新点击试试。');
        }
        return false;
      }
    }

    _cleanup() {
      if (this._interval != null) global.clearInterval(this._interval);
      if (this._timeout != null) global.clearTimeout(this._timeout);
      this._interval = this._timeout = null;
      if (this._listening) {
        global.removeEventListener('devicemotion', this._onMotion);
        global.removeEventListener('orientationchange', this._onOrientation);
        if (global.document) global.document.removeEventListener('visibilitychange', this._onVisibility);
        if (this._orientationTarget) this._orientationTarget.removeEventListener('change', this._onOrientation);
      }
      this._orientationTarget = null;
      this._listening = false;
    }

    disable() {
      this._token++;
      this._enabled = false;
      this._pendingEnable = null;
      this._cleanup();
      this._resetSample(this._now());
      this.onGravity(0, BASE_GRAVITY);
      this._state('off', '重力感应已关闭。');
    }

    dispose() { this.disable(); }

    _resetSample(now) {
      this._sensorGravity = null;
      this._filteredGravity = null;
      this._pendingGravity = null;
      this._sentGravity = null;
      this._sampleTime = null;
      this._readingTime = -Infinity;
      this._lastOutput = -Infinity;
      this._lastShake = -Infinity;
      this._lastImpulseLinear = null;
      this._shakeArmed = false;
      this._resumeUntil = now + 220;
      this._playing = false;
      this._hasLinear = null;
      this._zDirection = 1;
    }

    _gate(now) {
      const playing = !(global.document && global.document.hidden) && !!this.isPlaying();
      if (playing !== this._playing) {
        this._resetSample(now);
        this._playing = playing;
      }
      return playing;
    }

    _screenAngle() {
      const angle = global.screen && global.screen.orientation && global.screen.orientation.angle;
      if (Number.isFinite(angle)) return angle;
      return Number.isFinite(global.orientation) ? global.orientation : 0;
    }

    _motion(event) {
      if (!this._enabled || !this._listening) return;
      const including = vector(event.accelerationIncludingGravity);
      // Null is unavailable, never a stationary zero. A nonzero complete vector
      // also avoids claiming hardware support from empty all-zero events.
      if (!including || magnitude(including) < .2 || magnitude(including) > 100) return;
      const now = this._now();
      const playing = this._gate(now);
      if (!this.active) {
        if (this._timeout != null) global.clearTimeout(this._timeout);
        this._timeout = null;
        this._state('active', '重力感应已开启，轻轻倾斜或摇一摇手机。');
      }
      if (!playing) return;
      const gap = this._sampleTime == null ? 0 : now - this._sampleTime;
      if (gap > 260) {
        this._resetSample(now);
        this._playing = true;
      }
      const dt = this._sampleTime == null ? 1 / 60 : clamp((now - this._sampleTime) / 1000, .001, .1);
      this._sampleTime = now;
      this._readingTime = now;
      const linear = vector(event.acceleration);
      if (this._hasLinear !== null && this._hasLinear !== !!linear) {
        this._sensorGravity = null;
        this._shakeArmed = false;
        this._resumeUntil = now + 220;
      }
      this._hasLinear = !!linear;
      let gravity, movement;
      if (linear) {
        gravity = {x: including.x - linear.x, y: including.y - linear.y, z: including.z - linear.z};
        movement = linear;
      } else {
        if (!this._sensorGravity) this._sensorGravity = {...including};
        const blend = 1 - Math.exp(-dt / .42);
        for (const axis of ['x', 'y', 'z']) this._sensorGravity[axis] += (including[axis] - this._sensorGravity[axis]) * blend;
        gravity = this._sensorGravity;
        movement = {x: including.x - gravity.x, y: including.y - gravity.y, z: including.z - gravity.z};
      }
      const projected = gravityProject(gravity, this._screenAngle());
      let gx = clamp(projected.x * 108, -1300, 1300);
      let gy = clamp(projected.y * 108, -1300, 1300);
      const length = Math.hypot(gx, gy);
      if (length > 1600) { gx *= 1600 / length; gy *= 1600 / length; }
      if (!this._filteredGravity) this._filteredGravity = {x: gx, y: gy};
      const blend = 1 - Math.exp(-dt / .16);
      this._filteredGravity.x += (gx - this._filteredGravity.x) * blend;
      this._filteredGravity.y += (gy - this._filteredGravity.y) * blend;
      this._pendingGravity = {
        x: Math.abs(this._filteredGravity.x) < 24 ? 0 : this._filteredGravity.x,
        y: Math.abs(this._filteredGravity.y) < 24 ? 0 : this._filteredGravity.y
      };

      const strength = magnitude(movement);
      if (strength < 2.5) this._shakeArmed = true;
      if (now < this._resumeUntil || strength < 5 || now - this._lastShake < 180) return;
      const previous = this._lastImpulseLinear;
      const reversed = previous && movement.x * previous.x + movement.y * previous.y + movement.z * previous.z < -.45 * strength * magnitude(previous);
      if (!this._shakeArmed && !reversed) return;
      const inertial = inertialProject(movement, this._screenAngle());
      let vx = inertial.x * 15, vy = inertial.y * 15;
      if (Math.abs(movement.z) > Math.hypot(movement.x, movement.y)) {
        this._zDirection *= -1;
        vx += this._zDirection * Math.min(85, Math.abs(movement.z) * 8);
        vy -= Math.sign(movement.z) * Math.min(100, Math.abs(movement.z) * 10);
      }
      vx = clamp(vx, -180, 180); vy = clamp(vy, -180, 180);
      const impulseLength = Math.hypot(vx, vy);
      if (impulseLength > 250) { vx *= 250 / impulseLength; vy *= 250 / impulseLength; }
      this._lastShake = now;
      this._shakeArmed = false;
      this._lastImpulseLinear = {...movement};
      this.onShake(vx, vy);
    }

    _tick() {
      if (!this._enabled) return;
      const now = this._now();
      if (!this._gate(now) || !this.active || !this._pendingGravity || now - this._readingTime > 250) return;
      if (now - this._lastOutput < UPDATE_INTERVAL - .01) return;
      const next = this._pendingGravity, previous = this._sentGravity;
      if (previous && Math.hypot(next.x - previous.x, next.y - previous.y) < 8) return;
      this._sentGravity = {...next};
      this._lastOutput = now;
      this.onGravity(next.x, next.y);
    }
  }

  global.JellyMotion = JellyMotion;
})(globalThis);
