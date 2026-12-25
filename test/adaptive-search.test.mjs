import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptiveSearch, fitFrame, nativeRegions } from '../src/app/lib/adaptiveSearch.js';

function marker(id, x, y, size = 80) {
  return { id, family: 'TriOrb512', corners: [[x, y], [x + size, y], [x + size, y + size], [x, y + size]] };
}

test('keeps the camera aspect and never upscales native input', () => {
  assert.deepEqual(fitFrame(2160, 3840, 960), {width: 540, height: 960});
  const plan = adaptiveSearch(640, 480, 30);
  plan.complete(2, [marker(0, 50, 50)]);
  assert.deepEqual(plan.next(), {width: 640, height: 480, regions: []});
});

test('sustained load reduces search size and spare time recovers it with hysteresis', () => {
  const plan = adaptiveSearch(1920, 1080, 30);
  const update = (n, ms) => { for (let i = 0; i < n; i++) plan.complete(ms, []); };
  update(2, 40);
  assert.equal(plan.next().width, 960);
  update(1, 40);
  assert.equal(plan.next().width, 800);
  update(10, 3);
  assert.equal(plan.next().width, 800);
  update(140, 3);
  assert.equal(plan.next().width, 1440);
  update(80, 100);
  assert.equal(plan.next().width, 480);
});

test('native crops stay in frame, retain identity, and expire immediately', () => {
  const plan = adaptiveSearch(1920, 1080, 60);
  plan.complete(14, [marker(0, 1, 1), marker(4, 1839, 999)]);
  const [a, b] = plan.next().regions;
  assert.deepEqual([a.x, a.y, a.id, a.family], [0, 0, 0, 'TriOrb512']);
  assert.deepEqual([b.x + b.width, b.y + b.height], [1920, 1080]);
  plan.complete(12, []);
  assert.deepEqual(plan.next().regions, []);
});

test('dense scenes rotate crops and bound work even for oversized or invalid rectangles', () => {
  const tags = Array.from({length: 7}, (_, id) => marker(id, 10 + 100 * id, 50));
  const plan = adaptiveSearch(1920, 1080, 30);
  plan.complete(15, tags);
  assert.deepEqual(plan.next().regions.map(r => r.id), [0, 1, 2]);
  assert.deepEqual(plan.next().regions.map(r => r.id), [3, 4, 5]);
  const large = [marker(1, 0, 0, 401), marker(2, NaN, 0), marker(3, 0, 0, 400), ...tags];
  assert.deepEqual(nativeRegions(large, 1920, 1080, 0).map(r => r.id), [3]);
});
