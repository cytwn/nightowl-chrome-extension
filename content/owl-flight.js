/**
 * NightOwl Flight Engine — 1:1 pure-math JS port of owl_flight.py with dynamic owlSize scaling (72..260px).
 * Zero DOM / browser dependencies; runs identically in Chrome content scripts and Node unit tests.
 */
(function (root) {
  'use strict';

  const BASE_OWL_SIZE = 130;
  const MIN_OWL_SIZE = 72;
  const MAX_OWL_SIZE = 260;

  const FLY_UP = '05_fly_up';
  const FLY_DOWN = '05_fly_down';
  const FLY_GLIDE = '14_fly_glide';
  const FLY_FRONT = '15_fly_front';
  const FLY_FLARE = '16_fly_flare';
  const SIT = '01_idle';
  const BLINK = '09_blink';

  const FLY_POSES = Object.freeze([FLY_UP, FLY_DOWN, FLY_GLIDE, FLY_FRONT, FLY_FLARE]);
  const NO_MIRROR = new Set([FLY_FRONT]);

  // Eye alignment anchors (fraction of sprite square) — exact match to owl_flight.py
  const FLY_ANCHOR = Object.freeze({
    [FLY_UP]: [0.543, 0.432],
    [FLY_DOWN]: [0.599, 0.355],
    [FLY_GLIDE]: [0.561, 0.444],
    [FLY_FRONT]: [0.499, 0.458],
    [FLY_FLARE]: [0.539, 0.403],
  });
  const SIT_EYE = Object.freeze([0.5, 0.33]);

  const FLY_SCALE = 1.2;
  const FLY_FIX = Object.freeze({
    [FLY_UP]: 0.262 / 0.255,
    [FLY_DOWN]: 1.0,
    [FLY_GLIDE]: 1.385,
    [FLY_FRONT]: 1.40,
    [FLY_FLARE]: 1.18,
  });

  const V_CRUISE = Object.freeze([245.0, 280.0]);
  const SLOPE_GAIN = 0.10;
  const V_MAX = 310.0;
  const V_TAKEOFF = 55.0;
  const V_LAND = 28.0;
  const ACCEL = 230.0;
  const DECEL = 190.0;
  const FLAP_PERIOD = 0.46;
  const TAKEOFF_PERIOD = 0.34;
  const TAKEOFF_FLAPS = 3;
  const FLAPS = Object.freeze([3, 4]);
  const GLIDE = Object.freeze([1.4, 2.4]);
  const CLIMB_VY = -45.0;
  const DIVE_VY = 55.0;
  const TURN_TIME = 0.75;
  const TURN_COOLDOWN = 0.0;
  const TURN_MIN_RUN = 0.6;
  const PEEK_MIN_RUN = 30.0;
  const BANK_GAIN = 0.06;
  const MAX_BANK = 12.0;
  const CROUCH_TIME = 0.24;
  const LIFT_TIME = 0.30;
  const LAND_TIME = 0.30;
  const SETTLE_TIME = 0.38;
  const BASE_FLARE_DIST = 85.0;
  const PERCH_TIME = 1.9;
  const MAX_TILT = 14.0;
  const TILT_LAG = 0.35;
  const BASE_MARGIN = Object.freeze([120, 125, 120, 100]);
  const BASE_OVERSHOOT = 20;

  const ROUTES = Object.freeze(['arc', 'figure8', 'wave', 'spiral', 'perch', 'edge']);
  const ROUTE_NAMES = Object.freeze({
    arc: '大弧線巡航',
    figure8: '8 字盤旋',
    wave: '波浪滑翔',
    spiral: '盤旋上升',
    perch: '停一下看看',
    edge: '繞螢幕一圈',
  });

  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  }

  function clampOwlSize(size) {
    const n = Number(size);
    if (!Number.isFinite(n)) return BASE_OWL_SIZE;
    return clamp(Math.round(n), MIN_OWL_SIZE, MAX_OWL_SIZE);
  }

  function sizeScale(owlSize) {
    return clampOwlSize(owlSize) / BASE_OWL_SIZE;
  }

  function dist(a, b) {
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  }

  /**
   * Deterministic PRNG (Mulberry32) compatible with helper methods uniform/randint/choice.
   */
  function createRng(seed) {
    let state = (seed === undefined ? (Date.now() ^ (Math.random() * 0x100000000)) : seed) >>> 0;
    function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      random: next,
      uniform(a, b) {
        return a + (b - a) * next();
      },
      randint(a, b) {
        return a + Math.floor(next() * (b - a + 1));
      },
      choice(arr) {
        return arr[Math.floor(next() * arr.length)];
      },
    };
  }

  // ---- Centripetal Catmull-Rom Spline ----

  function crPoint(p0, p1, p2, p3, u) {
    const tj = (ti, a, b) => ti + Math.pow(Math.max(dist(a, b), 1e-3), 0.5);
    const t0 = 0.0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);
    const t = t1 + (t2 - t1) * u;

    const lerp = (a, b, ta, tb) => {
      const k = (t - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    };

    const a1 = lerp(p0, p1, t0, t1);
    const a2 = lerp(p1, p2, t1, t2);
    const a3 = lerp(p2, p3, t2, t3);
    const b1 = lerp(a1, a2, t0, t2);
    const b2 = lerp(a2, a3, t1, t3);
    return lerp(b1, b2, t1, t2);
  }

  function smooth(points, perSeg = 24) {
    const pts = [];
    for (let i = 0; i < points.length; i++) {
      if (i === 0 || dist(points[i], points[i - 1]) > 1.0) {
        pts.push(points[i]);
      }
    }
    if (pts.length < 2) {
      return pts.length === 1 ? [pts[0], pts[0]] : [[0, 0], [0, 0]];
    }
    const ext = [pts[0], ...pts, pts[pts.length - 1]];
    const out = [pts[0]];
    for (let i = 1; i < ext.length - 2; i++) {
      for (let k = 1; k <= perSeg; k++) {
        out.push(crPoint(ext[i - 1], ext[i], ext[i + 1], ext[i + 2], k / perSeg));
      }
    }
    return out;
  }

  function bisectRight(arr, x) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (x < arr[mid]) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  class Path {
    constructor(pts) {
      this.p = pts;
      this.acc = [0.0];
      for (let i = 0; i < pts.length - 1; i++) {
        this.acc.push(this.acc[this.acc.length - 1] + dist(pts[i], pts[i + 1]));
      }
      this.length = this.acc[this.acc.length - 1];
    }

    at(s) {
      const clampedS = clamp(s, 0.0, this.length);
      const i = clamp(bisectRight(this.acc, clampedS) - 1, 0, this.p.length - 2);
      const seg = (this.acc[i + 1] - this.acc[i]) || 1e-9;
      const f = (clampedS - this.acc[i]) / seg;
      const [ax, ay] = this.p[i];
      const [bx, by] = this.p[i + 1];
      const tx = (bx - ax) / seg;
      const ty = (by - ay) / seg;
      return [ax + (bx - ax) * f, ay + (by - ay) * f, tx, ty];
    }
  }

  // ---- Bounds & Routes (scaled dynamically with owlSize) ----

  function scaledMargin(area, owlSize = BASE_OWL_SIZE) {
    const scale = sizeScale(owlSize);
    const [al, at, ar, ab] = area;
    const vw = Math.max(1, ar - al);
    const vh = Math.max(1, ab - at);
    // Keep margins proportional to owlSize, capped at 24% of viewport so large owls never invert box
    const ml = Math.min(BASE_MARGIN[0] * scale, vw * 0.24);
    const mt = Math.min(BASE_MARGIN[1] * scale, vh * 0.24);
    const mr = Math.min(BASE_MARGIN[2] * scale, vw * 0.24);
    const mb = Math.min(BASE_MARGIN[3] * scale, vh * 0.24);
    return [ml, mt, mr, mb];
  }

  function innerBox(area, owlSize = BASE_OWL_SIZE) {
    const [l, t, r, b] = area;
    const [ml, mt, mr, mb] = scaledMargin(area, owlSize);
    const il = l + ml;
    const it = t + mt;
    const ir = Math.max(il + 40, r - mr);
    const ib = Math.max(it + 40, b - mb);
    return [il, it, ir, ib];
  }

  function clampPt(p, box) {
    const [l, t, r, b] = box;
    return [clamp(p[0], l, r), clamp(p[1], t, b)];
  }

  function pickRoute(rng, last = null) {
    const candidates = ROUTES.filter((r) => r !== last);
    return rng.choice(candidates);
  }

  function planRoute(kind, area, start, rng, owlSize = BASE_OWL_SIZE) {
    const scale = sizeScale(owlSize);
    const box = innerBox(area, owlSize);
    const [l, t, r, b] = box;
    const W = r - l;
    const H = b - t;
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const d = rng.choice([-1, 1]);
    const [sx, sy] = start;
    const toward = sx < cx ? 1 : -1;

    const ring = (points) => [start, ...points.map((p) => clampPt(p, box)), start];

    if (kind === 'arc') {
      const ex = cx + rng.uniform(-0.06, 0.06) * W;
      const ey = cy + rng.uniform(-0.08, 0.04) * H;
      const rx = W * rng.uniform(0.36, 0.45);
      const ry = H * rng.uniform(0.30, 0.40);
      const a0 = Math.atan2((sy - ey) / (ry || 1), (sx - ex) / (rx || 1));
      const pts = [];
      for (let k = 1; k < 10; k++) {
        pts.push([
          ex + rx * Math.cos(a0 + (d * 2 * Math.PI * k) / 10),
          ey + ry * Math.sin(a0 + (d * 2 * Math.PI * k) / 10),
        ]);
      }
      return [ring(pts)];
    }

    if (kind === 'figure8') {
      const a = W * rng.uniform(0.26, 0.34);
      const bb = H * rng.uniform(0.20, 0.27);
      const fx = cx + rng.uniform(-0.05, 0.05) * W;
      const fy = cy - rng.uniform(0.0, 0.08) * H;
      const curve = [];
      for (let k = 0; k < 16; k++) {
        const u = (2 * Math.PI * k) / 16;
        curve.push([fx + a * Math.sin(u), fy + bb * Math.sin(2 * u)]);
      }
      let k0 = 0;
      let bestDist = Infinity;
      for (let k = 0; k < 16; k++) {
        const dk = dist(curve[k], start);
        if (dk < bestDist) {
          bestDist = dk;
          k0 = k;
        }
      }
      const pts = [];
      for (let k = 0; k < 17; k++) {
        pts.push(curve[((k0 + d * k) % 16 + 16) % 16]);
      }
      return [ring(pts)];
    }

    if (kind === 'wave') {
      const far = sx > cx ? l : r;
      const y1 = t + rng.uniform(0.08, 0.30) * H;
      const y2 = t + rng.uniform(0.58, 0.85) * H;
      const amp = H * rng.uniform(0.07, 0.11);
      const x0 = clamp(sx, l, r);
      const xs = [];
      for (let k = 0; k < 7; k++) {
        xs.push(x0 + ((far - x0) * k) / 6);
      }
      const out = [];
      for (let k = 1; k < 7; k++) {
        out.push([xs[k], y1 + (k % 2 ? amp : -amp)]);
      }
      const turn = [[far, (y1 + y2) / 2]];
      const back = [];
      for (let k = 6; k > 0; k--) {
        back.push([xs[k], y2 + (k % 2 ? -amp : amp)]);
      }
      return [ring([...out, ...turn, ...back])];
    }

    if (kind === 'spiral') {
      const maxR = Math.max(40, Math.min(W * 0.32, H * 0.28));
      const r0 = Math.min(rng.uniform(150, 190) * Math.min(scale, 1.3), maxR);
      const rise = Math.min(rng.uniform(170, 230) * Math.min(scale, 1.25), H * 0.45);
      const cBox = [
        Math.min(l + r0, cx),
        Math.min(t + r0 + rise, cy),
        Math.max(r - r0, cx),
        Math.max(b - r0, cy),
      ];
      const c0 = clampPt(
        [sx + toward * rng.uniform(170, 250) * Math.min(scale, 1.2), sy - rng.uniform(170, 230) * Math.min(scale, 1.2)],
        cBox
      );
      const th = Math.atan2(sy - c0[1], sx - c0[0]);
      const loop = [];
      for (let k = 1; k <= 16; k++) {
        const rad = r0 * (1 - (0.3 * k) / 16);
        const cyk = c0[1] - (rise * k) / 16;
        loop.push([
          c0[0] + rad * Math.cos(th + (d * 2 * Math.PI * k) / 8),
          cyk + rad * Math.sin(th + (d * 2 * Math.PI * k) / 8),
        ]);
      }
      const lastPt = loop[loop.length - 1];
      const mid = [(lastPt[0] + sx) / 2 + toward * 120, (lastPt[1] + sy) / 2 - 40];
      return [ring([...loop, mid])];
    }

    if (kind === 'perch') {
      const lo = l + 0.12 * W;
      const hi = r - 0.12 * W;
      const cands = [];
      for (let i = 0; i < 30; i++) {
        const x = rng.uniform(lo, hi);
        if (Math.abs(x - sx) >= 0.35 * W) cands.push(x);
      }
      const px = cands.length ? cands[0] : (sx > cx ? l + 0.2 * W : r - 0.2 * W);
      const perch = clampPt([px, t + rng.uniform(0.10, 0.40) * H], box);
      const m1 = clampPt([(sx + perch[0]) / 2, Math.min(sy, perch[1]) - rng.uniform(0.10, 0.20) * H], box);
      const m2 = clampPt([(sx + perch[0]) / 2, Math.max(sy, perch[1]) - rng.uniform(-0.05, 0.10) * H], box);
      return [[start, m1, perch], [perch, m2, start]];
    }

    if (kind === 'edge') {
      const e = rng.uniform(0, Math.min(60 * scale, W * 0.1, H * 0.1));
      const el = l + e;
      const et = t + e;
      const er = r - e;
      const eb = b - e;
      const loop = [
        [el, et], [(el + er) / 2, et], [er, et], [er, (et + eb) / 2],
        [er, eb], [(el + er) / 2, eb], [el, eb], [el, (et + eb) / 2],
      ];
      let k0 = 0;
      let bestDist = Infinity;
      for (let k = 0; k < 8; k++) {
        const dk = dist(loop[k], start);
        if (dk < bestDist) {
          bestDist = dk;
          k0 = k;
        }
      }
      const pts = [];
      for (let k = 1; k < 9; k++) {
        pts.push(loop[((k0 + d * k) % 8 + 8) % 8]);
      }
      return [ring(pts)];
    }

    throw new Error(`Unknown flight route: ${kind}`);
  }

  function hopLegs(start, end, owlSize = BASE_OWL_SIZE, area = null) {
    const scale = sizeScale(owlSize);
    const d = dist(start, end);
    let midY = (start[1] + end[1]) / 2 - Math.max(110.0 * scale, 0.22 * d);
    let midX = (start[0] + end[0]) / 2;
    if (area) {
      const box = innerBox(area, owlSize);
      [midX, midY] = clampPt([midX, midY], box);
    }
    return [[start, [midX, midY], end]];
  }

  // ---- Frame & Layer helpers ----

  function placement(layer, mirror) {
    if (FLY_ANCHOR[layer.pose]) {
      const [ax, ay] = FLY_ANCHOR[layer.pose];
      return {
        size: layer.size * FLY_FIX[layer.pose],
        ax,
        ay,
        mirror: Boolean(mirror) && !NO_MIRROR.has(layer.pose),
      };
    }
    return { size: layer.size, ax: SIT_EYE[0], ay: SIT_EYE[1], mirror: false };
  }

  function ease(u) {
    const c = clamp(u, 0.0, 1.0);
    return c * c * (3 - 2 * c);
  }

  function mix(a, b, k) {
    const ck = clamp(k, 0.0, 1.0);
    if (ck <= 0.0) return a.slice();
    if (ck >= 1.0) return b.slice();
    if (ck < 0.5) {
      return [...a, ...b.map((l) => ({ pose: l.pose, alpha: l.alpha * 2 * ck, size: l.size }))];
    }
    return [...b, ...a.map((l) => ({ pose: l.pose, alpha: l.alpha * 2 * (1 - ck), size: l.size }))];
  }

  function blend(a, b, k, sizeA, sizeB) {
    return mix([{ pose: a, alpha: 1.0, size: sizeA }], [{ pose: b, alpha: 1.0, size: sizeB }], k);
  }

  function frontWeight(t, dur) {
    const a0 = 0.165;
    const a1 = 0.30;
    const b0 = dur - 0.30;
    const b1 = dur - 0.165;
    if (t < a0 || t > b1) return 0.0;
    if (t < a1) return ease((t - a0) / (a1 - a0));
    if (t <= b0) return 1.0;
    return 1.0 - ease((t - b0) / (b1 - b0));
  }

  function crossings(p0, p1, mark) {
    const k = Math.floor(p0 - mark) + 1;
    return mark + k <= p1;
  }

  // ---- Flight State Machine ----

  class Flight {
    constructor(legs, rng, opts = {}) {
      const sitSize = clampOwlSize(opts.sitSize ?? BASE_OWL_SIZE);
      const scale = sizeScale(sitSize);
      const flySize = opts.flySize ?? sitSize * FLY_SCALE;
      const area = opts.area ?? null;
      const box = area ? innerBox(area, sitSize) : null;
      const overshoot = BASE_OVERSHOOT * Math.min(scale, 1.4);

      this.scale = scale;
      this.flareDist = BASE_FLARE_DIST * scale;
      this.paths = legs.map((leg) => {
        let pts = smooth(leg);
        if (box) {
          const [al, at, ar, ab] = area;
          const clampBox = [
            Math.max(al + sitSize * 0.35, box[0] - overshoot),
            Math.max(at + sitSize * 0.35, box[1] - overshoot),
            Math.min(ar - sitSize * 0.35, box[2] + overshoot),
            Math.min(ab - sitSize * 0.35, box[3] + overshoot),
          ];
          pts = [pts[0], ...pts.slice(1, -1).map((p) => clampPt(p, clampBox)), pts[pts.length - 1]];
        }
        return new Path(pts);
      });

      this.rng = rng || createRng();
      this.sit = Number(sitSize);
      this.fly = Number(flySize);
      this.kFly = this.fly / this.sit;
      this.startPose = opts.startPose ?? SIT;
      this.startSize = Number(opts.startSize ?? sitSize);
      this.endPose = opts.endPose ?? SIT;
      this.endSize = Number(opts.endSize ?? sitSize);
      this.cruise = opts.cruise ?? this.rng.uniform(V_CRUISE[0], V_CRUISE[1]);
      this.landTime = opts.landTime ?? LAND_TIME;
      this.wind = [
        this.rng.uniform(0, 2 * Math.PI),
        this.rng.uniform(0, 2 * Math.PI),
        this.rng.uniform(0, 2 * Math.PI),
        this.rng.uniform(0, 2 * Math.PI),
      ];
      this.leg = 0;
      this.T = 0.0;
      this.t = 0.0;
      this.phase = (opts.crouch ?? true) ? 'crouch' : 'lift';
      const p0 = this.paths[0].at(0);
      this.x = p0[0];
      this.y = p0[1];
      this.s = 0.0;
      this.v = 0.0;
      this.vx = 0.0;
      this.vy = 0.0;
      this.tilt = 0.0;
      this.facing = this._legFacing(0);
      this._resetWings(true);
      this.sy = 1.0;
      this.bob = 0.0;
      this.maxSpeed = 0.0;
      this.turns = 0;
      this.frame = this._sitFrame(this.startPose, this.startSize);
    }

    _legFacing(legIdx) {
      const p = this.paths[legIdx];
      const x0 = p.at(0)[0];
      const look = Math.min(140.0 * this.scale, p.length);
      const ahead = p.at(look);
      let dx = ahead[0] - x0;
      if (Math.abs(dx) < 20) dx = ahead[2];
      return dx < 0 ? -1 : 1;
    }

    _resetWings(takeoff) {
      this.wmode = 'flap';
      this.phi = takeoff ? 0.0 : 0.75;
      this.w = 0.5 + 0.5 * Math.cos(2 * Math.PI * this.phi);
      this.flapsLeft = takeoff ? TAKEOFF_FLAPS : this.rng.randint(FLAPS[0], FLAPS[1]);
      this.takeoffLeft = takeoff ? TAKEOFF_FLAPS : 0;
      this.period = FLAP_PERIOD;
      this.glideLeft = 0.0;
      this.glidePending = false;
      this.flare = false;
      this.flareK = 0.0;
      this.turnU = null;
      this.turnDur = TURN_TIME;
      this.turnFlip = true;
      this.turnTo = this.facing || 1;
      this.turnCool = 0.0;
      this.heading = null;
      this.bank = 0.0;
    }

    _startGlide(seconds) {
      this.wmode = 'glide';
      this.glidePending = false;
      this.glideLeft = Math.max(this.glideLeft, seconds);
    }

    _wings(dt) {
      const climbing = this.vy < CLIMB_VY;
      const diving = this.vy > DIVE_VY;
      if (this.flare) {
        this.flareK = Math.min(1.0, this.flareK + dt / 0.28);
        this.w += (0.5 - this.w) * Math.min(1.0, dt / 0.12);
        return;
      }
      if (this.wmode === 'glide') {
        this.glideLeft -= dt;
        if ((this.glideLeft <= 0 || this.vy < CLIMB_VY - 25) && this.turnU === null) {
          this.wmode = 'flap';
          this.phi = 0.75;
          this.flapsLeft = this.rng.randint(FLAPS[0], FLAPS[1]);
        }
        const tau = this.turnU !== null ? 0.10 : 0.15;
        this.w += (0.5 - this.w) * Math.min(1.0, dt / tau);
        return;
      }
      const period = this.takeoffLeft > 0 ? TAKEOFF_PERIOD : this.period;
      const p0 = this.phi;
      const p1 = this.phi + dt / period;
      if (crossings(p0, p1, 0.5)) {
        this.flapsLeft -= 1;
        if (this.takeoffLeft > 0) this.takeoffLeft -= 1;
        this.period = FLAP_PERIOD * this.rng.uniform(0.93, 1.08);
        if (this.flapsLeft <= 0) {
          if (climbing) this.flapsLeft = 1;
          else this.glidePending = true;
        }
      }
      this.phi = p1 % 1.0;
      if (this.glidePending && crossings(p0, p1, 0.75)) {
        this._startGlide(this.rng.uniform(GLIDE[0], GLIDE[1]) * (diving ? 1.3 : 1.0));
        this.w = 0.5;
        return;
      }
      this.w = 0.5 + 0.5 * Math.cos(2 * Math.PI * this.phi);
    }

    _wingLayers(size) {
      const w = this.w;
      const up = [{ pose: FLY_UP, alpha: 1.0, size }];
      const level = [{ pose: FLY_GLIDE, alpha: 1.0, size }];
      const down = [{ pose: FLY_DOWN, alpha: 1.0, size }];
      if (w >= 0.78) return up;
      if (w > 0.62) return mix(level, up, (w - 0.62) / 0.16);
      if (w >= 0.38) return level;
      if (w > 0.22) return mix(down, level, (w - 0.22) / 0.16);
      return down;
    }

    _flyLayers(size) {
      let lay = this._wingLayers(size);
      if (this.flareK > 0) {
        lay = mix(lay, [{ pose: FLY_FLARE, alpha: 1.0, size }], ease(this.flareK));
      }
      if (this.turnU !== null) {
        lay = mix(lay, [{ pose: FLY_FRONT, alpha: 1.0, size }], this._frontW());
      }
      return lay;
    }

    _bob(dt) {
      let target;
      if (this.flare) target = 0.0;
      else if (this.wmode === 'glide') target = 0.018 * this.fly * Math.sin((2 * Math.PI * this.T) / 2.3);
      else target = -0.042 * this.fly * Math.sin(2 * Math.PI * this.phi);
      if (dt > 0) {
        this.bob += (target - this.bob) * Math.min(1.0, dt / 0.06);
      }
      return this.bob;
    }

    _frontW() {
      return this.turnU !== null ? frontWeight(this.turnU * this.turnDur, this.turnDur) : 0.0;
    }

    _runLength(path, s0, sign, limit = 420.0, step = 15.0) {
      let d = 0.0;
      while (d < limit && s0 + d < path.length) {
        if (path.at(s0 + d)[2] * sign <= 0.05) break;
        d += step;
      }
      return d;
    }

    _exitSide() {
      const path = this.paths[this.leg];
      const tx = path.at(this.s)[2];
      if (Math.abs(tx) < 0.25) return [this.facing, false];
      const cur = tx > 0 ? 1 : -1;
      const run = this._runLength(path, this.s, cur);
      const toEnd = this.s + run >= path.length - 1;
      return [cur, run >= Math.max(150.0, Math.max(this.v, 60.0) * TURN_MIN_RUN) || toEnd];
    }

    _updateTurn(dt) {
      if (this.turnU !== null) {
        const t0 = this.turnU * this.turnDur;
        const t1 = t0 + dt;
        const holdEnd = this.turnDur - 0.30;
        if (t0 <= holdEnd && holdEnd < t1 && this.phase === 'fly') {
          const [side, settled] = this._exitSide();
          if (!settled && this.turnDur < 3.0) {
            this.turnDur += t1 - holdEnd + 1e-6;
          } else {
            this.turnTo = side;
            this.facing = side;
          }
        }
        this.turnU = t1 / this.turnDur;
        if (this.turnU >= 0.5 && this.turnFlip) {
          this.facing = this.turnTo;
        }
        if (this.turnU >= 1.0) {
          this.turnU = null;
          this.turnCool = TURN_COOLDOWN;
        }
        return;
      }

      this.turnCool = Math.max(0.0, this.turnCool - dt);
      if (this.turnCool > 0 || this.flare || this.phase !== 'fly' || dt <= 0) return;

      const path = this.paths[this.leg];
      const remaining = path.length - this.s;
      if (remaining < 25) return;

      const v = Math.max(this.v, 60.0);
      const want = -this.facing;
      let dRev = null;
      let d = 0.0;
      while (d <= v * 0.55) {
        if (path.at(this.s + d)[2] * want > 0.05) {
          dRev = d;
          break;
        }
        d += 8.0;
      }
      if (dRev === null) return;

      const run = 8.0 + this._runLength(path, this.s + dRev + 8.0, want);
      const toEnd = this.s + dRev + run >= path.length - 1;
      if (!toEnd && remaining < this.flareDist * 0.5 + this.v * TURN_TIME * 0.5) return;

      let flip;
      let dur;
      let lead;
      if (run >= Math.max(150.0, v * TURN_MIN_RUN) || (toEnd && run >= PEEK_MIN_RUN)) {
        flip = true;
        dur = Math.max(0.65, Math.min(TURN_TIME, (run / v) * 0.9));
        lead = dur / 2;
      } else if (run >= PEEK_MIN_RUN) {
        flip = false;
        dur = Math.max(0.65, Math.min(1.4, run / v + 0.6));
        lead = 0.30;
      } else {
        return;
      }

      if (dRev / v > lead) return;
      this.turnFlip = flip;
      this.turnDur = dur;
      this.turnU = 0.0;
      this.turnTo = want;
      this.turns += 1;
      this._startGlide(this.turnDur + this.rng.uniform(0.4, 1.0));
    }

    _tiltTarget(dt) {
      const pitch = (Math.atan2(this.vy, Math.abs(this.vx) + 1.0) * 180) / Math.PI * 0.5;
      const nose = (this.flare ? -4.0 : clamp(pitch, -MAX_TILT, MAX_TILT)) * this.facing;
      if (this.v > 20 && dt > 0) {
        const h = Math.atan2(this.vy, this.vx);
        if (this.heading === null) this.heading = h;
        const diff = (((h - this.heading + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
        this.heading = h;
        const want = clamp(((diff / dt) * 180 / Math.PI) * BANK_GAIN, -MAX_BANK, MAX_BANK);
        this.bank += (want - this.bank) * (1 - Math.exp(-dt / 0.25));
      }
      const fw = this._frontW();
      return (1 - fw) * nose + fw * this.bank;
    }

    _tiltTo(target, dt) {
      this.tilt += (target - this.tilt) * (1 - Math.exp(-dt / TILT_LAG));
    }

    _sitFrame(pose, size, sy = 1.0, phase = '') {
      return {
        x: this.x,
        y: this.y,
        layers: [{ pose, alpha: 1.0, size }],
        tilt: this.tilt,
        sx: 1.0,
        sy,
        mirror: false,
        phase: phase || this.phase,
        speed: 0.0,
        done: false,
      };
    }

    _wind() {
      const k = Math.min(1.0, this.v / 120.0) * Math.sqrt(this.scale);
      const p = this.wind;
      const dx = (3.0 * Math.sin(1.13 * this.T + p[0]) + 1.6 * Math.sin(2.71 * this.T + p[1])) * k;
      const dy = 2.2 * Math.sin(1.57 * this.T + p[2]) * k;
      const wtilt = 1.4 * Math.sin(0.83 * this.T + p[3]) * Math.min(1.0, this.v / 120.0);
      return [dx, dy, wtilt];
    }

    step(dt) {
      let rem = dt;
      while (rem > 1e-9) {
        const d = Math.min(rem, 1 / 30);
        this.frame = this._step(d);
        rem -= d;
      }
      return this.frame;
    }

    _move(dt) {
      const path = this.paths[this.leg];
      const remaining = path.length - this.s;
      const [, , tx0, ty0] = path.at(this.s);
      const cap = Math.sqrt(V_LAND * V_LAND + 2 * DECEL * Math.max(0.0, remaining));
      const target = Math.min(this.cruise * (1 + SLOPE_GAIN * ty0), cap, V_MAX);
      if (this.v < target) this.v = Math.min(target, this.v + ACCEL * dt);
      else this.v = Math.max(target, this.v - DECEL * 1.6 * dt);
      this.s = Math.min(path.length, this.s + this.v * dt);
      const [nx, ny, tx, ty] = path.at(this.s);
      this.vx = tx * this.v;
      this.vy = ty * this.v;
      this.x = nx;
      this.y = ny;
      this.maxSpeed = Math.max(this.maxSpeed, this.v);
      if (remaining < this.flareDist) this.flare = true;
    }

    _flyingFrame(dt, layers = null) {
      this._updateTurn(dt);
      if (layers === null) this._wings(dt);
      const target = this._tiltTarget(dt);
      const [wdx, wdy, wtilt] = this._wind();
      this._tiltTo(target + wtilt, dt);
      const lay = layers !== null ? layers : this._flyLayers(this.fly);
      return {
        x: this.x + wdx,
        y: this.y + this._bob(dt) + wdy,
        layers: lay,
        tilt: this.tilt,
        sx: 1.0,
        sy: this.sy,
        mirror: this.facing < 0,
        phase: this.phase,
        speed: this.v,
        done: false,
      };
    }

    _next(phase) {
      this.phase = phase;
      this.t = 0.0;
    }

    _step(dt) {
      this.T += dt;
      this.t += dt;
      const ph = this.phase;

      if (ph === 'crouch') {
        const u = this.t / CROUCH_TIME;
        this.sy = 1 - 0.09 * ease(u);
        this._tiltTo(0.0, dt);
        if (u >= 1) this._next('lift');
        return this._sitFrame(this.startPose, this.startSize, this.sy);
      }

      if (ph === 'lift') {
        const u = Math.min(1.0, this.t / LIFT_TIME);
        if (this.v < V_TAKEOFF) this.v = V_TAKEOFF;
        this._move(dt);
        this.sy = 0.91 + 0.09 * ease(u) + 0.04 * Math.sin(Math.PI * u);
        const k = ease(u);
        const sitSz = this.startSize + (this.fly / this.kFly - this.startSize) * k;
        this._wings(dt);
        const lay = mix(
          [{ pose: this.startPose, alpha: 1.0, size: sitSz }],
          this._wingLayers(sitSz * this.kFly),
          k
        );
        const fr = this._flyingFrame(0.0, lay);
        if (u >= 1) {
          this.sy = 1.0;
          this._next('fly');
        }
        return fr;
      }

      if (ph === 'fly') {
        this._move(dt);
        const fr = this._flyingFrame(dt);
        if (this.s >= this.paths[this.leg].length - 0.5) {
          this.v = 0.0;
          this._next('land');
        }
        return fr;
      }

      if (ph === 'land') {
        const last = this.leg === this.paths.length - 1;
        const pose = last ? this.endPose : SIT;
        const size = last ? this.endSize : this.sit;
        const dur = last ? this.landTime : LAND_TIME;
        const u = Math.min(1.0, this.t / dur);
        const k = ease(u);
        const eq = this.fly / this.kFly + (size - this.fly / this.kFly) * k;
        let lay = blend(FLY_FLARE, pose, k, eq * this.kFly, eq);
        if (this.turnU !== null) {
          this._updateTurn(dt);
          lay = mix(lay, [{ pose: FLY_FRONT, alpha: 1.0, size: eq * this.kFly }], this._frontW() * (1 - k));
        }
        this._tiltTo(0.0, dt * 3);
        const fr = {
          x: this.x,
          y: this.y,
          layers: lay,
          tilt: this.tilt,
          sx: 1.0,
          sy: 1.0,
          mirror: this.facing < 0,
          phase: ph,
          speed: 0.0,
          done: false,
        };
        if (u >= 1) this._next('settle');
        return fr;
      }

      if (ph === 'settle') {
        const last = this.leg === this.paths.length - 1;
        const pose = last ? this.endPose : SIT;
        const size = last ? this.endSize : this.sit;
        const u = Math.min(1.0, this.t / SETTLE_TIME);
        const sy = 1 - 0.08 * Math.sin(Math.PI * Math.min(1.0, u * 1.4)) * (1 - u) + 0.015 * Math.sin(Math.PI * u);
        this.tilt = 0.0;
        if (u >= 1) this._next(last ? 'done' : 'perch');
        return this._sitFrame(pose, size, sy);
      }

      if (ph === 'perch') {
        const u = this.t;
        const pose = u >= 0.55 && u < 0.70 ? BLINK : SIT;
        const look = u >= 0.9 && u < 1.9 ? 6.0 * Math.sin((2 * Math.PI * (u - 0.9)) / 1.0) : 0.0;
        this.tilt = look;
        if (u >= PERCH_TIME) {
          this.tilt = 0.0;
          this.leg += 1;
          this.s = 0.0;
          this.v = 0.0;
          const pNext = this.paths[this.leg].at(0);
          this.x = pNext[0];
          this.y = pNext[1];
          this.facing = this._legFacing(this.leg);
          this._resetWings(true);
          this.startPose = SIT;
          this.startSize = this.sit;
          this._next('crouch');
        }
        return {
          x: this.x,
          y: this.y,
          layers: [{ pose, alpha: 1.0, size: this.sit }],
          tilt: this.tilt,
          sx: 1.0,
          sy: 1.0,
          mirror: false,
          phase: ph,
          speed: 0.0,
          done: false,
        };
      }

      const f = this._sitFrame(this.endPose, this.endSize, 1.0, 'done');
      f.tilt = 0.0;
      f.done = true;
      return f;
    }

    totalLength() {
      return this.paths.reduce((sum, p) => sum + p.length, 0);
    }
  }

  /**
   * High-level convenience builders matching owl_ui.py Flyer.fly_loop / hop_to / go_home.
   */
  function createLoopFlight({ start, area, owlSize = BASE_OWL_SIZE, pose = SIT, route = null, lastRoute = null, rng = null }) {
    const r = rng || createRng();
    const s = clampOwlSize(owlSize);
    const kind = route || pickRoute(r, lastRoute);
    const legs = planRoute(kind, area, start, r, s);
    const fl = new Flight(legs, r, {
      sitSize: s,
      flySize: s * FLY_SCALE,
      startPose: pose,
      endPose: pose,
      area,
    });
    return { flight: fl, route: kind };
  }

  function createHopToFlight({ start, end, endPose, owlSize = BASE_OWL_SIZE, endSize = 240, startPose = SIT, area = null, rng = null }) {
    const r = rng || createRng();
    const s = clampOwlSize(owlSize);
    const legs = hopLegs(start, end, s, area);
    return new Flight(legs, r, {
      sitSize: s,
      flySize: s * FLY_SCALE,
      startPose,
      endPose,
      endSize,
      cruise: V_MAX,
      landTime: 0.8,
      area,
    });
  }

  function createGoHomeFlight({ start, end, startPose, startSize, owlSize = BASE_OWL_SIZE, endPose = SIT, area = null, rng = null }) {
    const r = rng || createRng();
    const s = clampOwlSize(owlSize);
    const legs = hopLegs(start, end, s, area);
    return new Flight(legs, r, {
      sitSize: s,
      flySize: s * FLY_SCALE,
      startPose,
      startSize,
      endPose,
      cruise: V_MAX,
      area,
    });
  }

  const api = {
    BASE_OWL_SIZE,
    MIN_OWL_SIZE,
    MAX_OWL_SIZE,
    FLY_UP,
    FLY_DOWN,
    FLY_GLIDE,
    FLY_FRONT,
    FLY_FLARE,
    SIT,
    BLINK,
    FLY_POSES,
    NO_MIRROR,
    FLY_ANCHOR,
    SIT_EYE,
    FLY_SCALE,
    FLY_FIX,
    V_CRUISE,
    V_MAX,
    ROUTES,
    ROUTE_NAMES,
    clampOwlSize,
    sizeScale,
    createRng,
    smooth,
    Path,
    scaledMargin,
    innerBox,
    pickRoute,
    planRoute,
    hopLegs,
    placement,
    mix,
    blend,
    frontWeight,
    Flight,
    createLoopFlight,
    createHopToFlight,
    createGoHomeFlight,
  };

  root.NightOwlFlight = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
