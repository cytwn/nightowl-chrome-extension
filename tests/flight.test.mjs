import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const flight = require('../content/owl-flight.js');

const SIZES = [72, 130, 260];
const VIEWPORTS = [
  [0, 0, 1280, 800],
  [0, 0, 1920, 1080],
  [0, 0, 960, 640],
];

function simulate(fl, maxSteps = 4000, dt = 1 / 60) {
  const frames = [];
  let frame = fl.step(0);
  frames.push(frame);
  for (let i = 0; i < maxSteps && !frame.done; i++) {
    frame = fl.step(dt);
    frames.push(frame);
  }
  return frames;
}

test('pickRoute never repeats the previous route', () => {
  const rng = flight.createRng(42);
  let prev = null;
  for (let i = 0; i < 60; i++) {
    const next = flight.pickRoute(rng, prev);
    assert.ok(flight.ROUTES.includes(next), `valid route: ${next}`);
    assert.notEqual(next, prev, 'must not repeat last route');
    prev = next;
  }
});

test('all 6 flight routes complete, return to start, respect speed cap, and stay inside viewport across owlSizes 72/130/260', () => {
  for (const owlSize of SIZES) {
    for (const area of VIEWPORTS) {
      const [al, at, ar, ab] = area;
      const box = flight.innerBox(area, owlSize);
      assert.ok(box[2] > box[0], `innerBox width positive for size=${owlSize}`);
      assert.ok(box[3] > box[1], `innerBox height positive for size=${owlSize}`);

      const start = [ar - Math.max(80, owlSize * 0.6), ab - Math.max(90, owlSize * 0.65)];

      for (const route of flight.ROUTES) {
        const rng = flight.createRng(1000 + owlSize + flight.ROUTES.indexOf(route));
        const { flight: fl, route: picked } = flight.createLoopFlight({
          start,
          area,
          owlSize,
          route,
          rng,
        });
        assert.equal(picked, route);

        const frames = simulate(fl);
        const last = frames[frames.length - 1];
        assert.equal(last.done, true, `route ${route} at size ${owlSize} must finish`);
        assert.ok(fl.maxSpeed <= flight.V_MAX + 1e-6, `maxSpeed ${fl.maxSpeed} <= ${flight.V_MAX}`);

        // Must land right back at start eye position
        const errEnd = Math.hypot(last.x - start[0], last.y - start[1]);
        assert.ok(errEnd < 2.0, `route ${route} size=${owlSize} returned to start (err=${errEnd.toFixed(2)})`);

        // Must stay inside viewport bounds with reasonable visual margin
        for (const f of frames) {
          assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y), 'finite coords');
          assert.ok(f.x >= al && f.x <= ar, `x=${f.x} within [${al}, ${ar}] for ${route} size=${owlSize}`);
          assert.ok(f.y >= at && f.y <= ab, `y=${f.y} within [${at}, ${ab}] for ${route} size=${owlSize}`);
          assert.ok(f.layers.length >= 1, 'at least one render layer');
          for (const l of f.layers) {
            const pl = flight.placement(l, f.mirror);
            assert.ok(pl.size > 0 && Number.isFinite(pl.size), 'valid layer size');
          }
        }
      }
    }
  }
});

test('hopTo and goHome arc flights transition poses and sizes cleanly across owlSizes 72/130/260', () => {
  const area = [0, 0, 1440, 900];
  for (const owlSize of SIZES) {
    const start = [1280, 760];
    const center = [720, 324];
    const bigSize = 240;

    const hop = flight.createHopToFlight({
      start,
      end: center,
      endPose: '08_bedtime_v2',
      owlSize,
      endSize: bigSize,
      area,
      rng: flight.createRng(77 + owlSize),
    });
    const hopFrames = simulate(hop);
    const hopLast = hopFrames[hopFrames.length - 1];
    assert.equal(hopLast.done, true);
    assert.ok(Math.hypot(hopLast.x - center[0], hopLast.y - center[1]) < 2.0);
    assert.equal(hopLast.layers[0].pose, '08_bedtime_v2');
    assert.equal(hopLast.layers[0].size, bigSize);

    const home = flight.createGoHomeFlight({
      start: [hopLast.x, hopLast.y],
      end: start,
      startPose: '08_bedtime_v2',
      startSize: bigSize,
      owlSize,
      endPose: '01_idle',
      area,
      rng: flight.createRng(99 + owlSize),
    });
    const homeFrames = simulate(home);
    const homeLast = homeFrames[homeFrames.length - 1];
    assert.equal(homeLast.done, true);
    assert.ok(Math.hypot(homeLast.x - start[0], homeLast.y - start[1]) < 2.0);
    assert.equal(homeLast.layers[0].pose, '01_idle');
    assert.equal(homeLast.layers[0].size, owlSize);
  }
});

test('proportional scaling clamps owlSize to 72..260 and scales fly sizes & margins proportionally', () => {
  assert.equal(flight.clampOwlSize(30), 72);
  assert.equal(flight.clampOwlSize(130), 130);
  assert.equal(flight.clampOwlSize(500), 260);
  assert.equal(flight.clampOwlSize('bad'), 130);

  const area = [0, 0, 1920, 1080];
  const mSmall = flight.scaledMargin(area, 72);
  const mStd = flight.scaledMargin(area, 130);
  const mBig = flight.scaledMargin(area, 260);

  assert.ok(mSmall[0] < mStd[0] && mStd[0] < mBig[0], 'horizontal margin grows with owlSize');
  assert.ok(mSmall[1] < mStd[1] && mStd[1] < mBig[1], 'vertical margin grows with owlSize');

  // Verify eye placement & no-mirror rule on 15_fly_front
  const frontPl = flight.placement({ pose: flight.FLY_FRONT, alpha: 1, size: 156 }, true);
  assert.equal(frontPl.mirror, false, '15_fly_front must never mirror');
  assert.ok(Math.abs(frontPl.size - 156 * flight.FLY_FIX[flight.FLY_FRONT]) < 1e-6);

  const glidePl = flight.placement({ pose: flight.FLY_GLIDE, alpha: 1, size: 156 }, true);
  assert.equal(glidePl.mirror, true, 'side flight sprites must mirror when facing left');
});
