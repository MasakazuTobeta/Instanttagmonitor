import assert from 'node:assert/strict';
import test from 'node:test';
import { createCalibration } from '../src/app/lib/autoCalibration.js';

const DEG = Math.PI / 180;

// Project a real square using independent 3D rotations and a pinhole camera.
function square({
  width = 960, height = 540, fov = 65, tilt = 35, direction = 0, roll = 0,
  depth = 4, tx = 0, ty = 0, noise = () => 0,
} = {}) {
  const focal = Math.max(width, height) / (2 * Math.tan(fov * DEG / 2));
  const cos = angle => Math.cos(angle * DEG);
  const sin = angle => Math.sin(angle * DEG);
  return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => {
    const u = cos(roll) * x - sin(roll) * y;
    const v = sin(roll) * x + cos(roll) * y;
    const px = tx + cos(direction) * cos(tilt) * u - sin(direction) * v;
    const py = ty + sin(direction) * cos(tilt) * u + cos(direction) * v;
    const z = depth - sin(tilt) * u;
    return [
      (width - 1) / 2 + focal * px / z + noise(),
      (height - 1) / 2 + focal * py / z + noise(),
    ];
  });
}

test('recovers long-side field of view with different lenses, orientations and poses', () => {
  for (const [width, height, fov, depth] of [[960, 540, 65, 4], [720, 1280, 48, 7], [1920, 1080, 95, 3]]) {
    const session = createCalibration();
    let state = session.observe(null, width, height);
    assert.ok(state.required >= 8 && state.required <= 12);
    for (let i = 0; i < state.required; i++) {
      const corners = square({ width, height, fov, depth, tx: 0.15, ty: -0.1,
        tilt: 30 + i, direction: 30 * i, roll: i * 23 });
      state = session.observe(corners, width, height);
      assert.equal(state.count, i + 1);
      if (state.count < state.required) assert.equal(state.fovDeg, null);
    }
    assert.ok(Math.abs(state.fovDeg - fov) < 1e-6);
    assert.equal(session.observe(null, width, height).fovDeg, state.fovDeg);
  }
});

test('rejects invalid, frontal, affine, tiny and steeply foreshortened markers', () => {
  const session = createCalibration();
  const corners = square();
  for (const points of [null, [], corners.slice(0, 3), [null, ...corners.slice(1)],
    [[NaN, 20], ...corners.slice(1)], [[-1, 100], ...corners.slice(1)],
    [corners[1], corners[0], ...corners.slice(2)], corners.toReversed(),
    [[100, 100], [200, 100], [220, 180], [120, 180]],
    square({ tilt: 0 }), square({ tilt: 8 }), square({ tilt: 75 }), square({ depth: 20 })]) {
    const state = session.observe(points, 960, 540);
    assert.equal(state.fovDeg, null);
    assert.equal(state.count, 0);
    assert.ok(state.hint.length > 0);
  }
});

test('repeated frames, pure in-plane rotation and movement at one tilt count once', () => {
  const session = createCalibration();
  for (let i = 0; i < 60; i++) {
    const state = session.observe(square({ roll: i * 6, tx: i / 200, depth: 4 + i / 100 }), 960, 540);
    assert.equal(state.count, 1);
    assert.equal(state.fovDeg, null);
  }
});

test('subpixel noise and isolated outliers do not derail the estimate', () => {
  const session = createCalibration();
  let seed = 1;
  function noise() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  }
  let state;
  for (let i = 0; i < 24; i++) {
    const corners = square({ fov: i % 4 === 0 ? 95 : 68, tilt: 25 + (i % 6) * 4,
      direction: 15 * i, tx: 0.1, ty: -0.2, roll: 13 * i, noise });
    state = session.observe(corners, 960, 540);
    if (state.fovDeg !== null) break;
  }
  assert.ok(Math.abs(state.fovDeg - 68) < 1.5, JSON.stringify(state));
});

test('a rolling sample window recovers after an inconsistent start', () => {
  const session = createCalibration();
  for (let i = 0; i < 36; i++) {
    const corners = square({ fov: i % 2 ? 50 : 80, direction: i * 10 });
    const state = session.observe(corners, 960, 540);
    assert.equal(state.fovDeg, null);
  }
  let state;
  for (let i = 0; i < 24; i++) {
    state = session.observe(square({ fov: 66, tilt: 48, direction: i * 15 }), 960, 540);
    if (state.fovDeg !== null) break;
  }
  assert.ok(Math.abs(state.fovDeg - 66) < 1e-6);
});

test('distinct but narrowly clustered tilts need a wider baseline', () => {
  const session = createCalibration();
  let state;
  for (const tilt of [30, 34, 38, 42]) {
    for (const direction of [-6, 0, 6]) {
      state = session.observe(square({ tilt, direction }), 960, 540);
      assert.equal(state.fovDeg, null);
    }
  }
  state = session.observe(square({ tilt: 40, direction: 90 }), 960, 540);
  assert.ok(Math.abs(state.fovDeg - 65) < 1e-6);
});
