import assert from 'node:assert/strict';
import test from 'node:test';
import codes from '../src/native/triorb512.json' with { type: 'json' };
import { arcPath, arcSvg } from '../src/app/lib/triOrbArc.js';

test('the black side sets the physical size, with one clear module on each edge', () => {
  for (const [id, side, sheet] of [[0, 1, 1.25], [16, 120, 150], [256, 64, 80], [511, 10000, 12500]]) {
    const svg = arcSvg(id, side);
    assert.ok(svg.includes(`width="${sheet}mm" height="${sheet}mm" viewBox="-1 -1 10 10"`));
    assert.ok(svg.includes('<rect x="-1" y="-1" width="10" height="10" fill="white"/>'));
    assert.ok(svg.includes('<rect width="8" height="8" fill="#000"/>'));
    assert.ok(svg.includes(`<path d="${arcPath(id)}" fill="white" fill-rule="evenodd"/>`));
  }
});

test('only valid numeric IDs and side lengths are accepted', () => {
  for (const id of [-1, 512, 1.2, NaN, '0', null]) {
    assert.throws(() => arcPath(id), RangeError);
    assert.throws(() => arcSvg(id, 80), RangeError);
  }
  for (const side of [0, -1, 10001, NaN, Infinity, '80', undefined]) {
    assert.throws(() => arcSvg(0, side), RangeError);
  }
});

// A 0.39-cell arc cannot reach a cell-center scan line. Count the straight
// boundary crossings on each row to recover the payload under even-odd fill.
function readPayload(path) {
  const cells = Array(36).fill(0);
  for (const contour of path.split('Z').filter(Boolean)) {
    const vertices = contour.split(/[MLC]/).slice(1).map(p => p.split(' ').slice(-2).map(Number));
    let [prevX, prevY] = vertices.at(-1);
    for (const [x, y] of vertices) {
      if (prevX === x) {
        for (let row = 1; row <= 6; row++) {
          if ((prevY > row + 0.5) === (y > row + 0.5)) continue;
          for (let col = x; col <= 6; col++) cells[(row - 1) * 6 + col - 1] ^= 1;
        }
      }
      [prevX, prevY] = [x, y];
    }
  }
  return cells.join('');
}

test('all 512 Arc tags preserve cell centers and unrounded diagonal junctions', () => {
  assert.equal(codes.length, 512);
  codes.forEach((bits, id) => {
    const path = arcPath(id);
    assert.equal(readPayload(path), bits, `ID ${id}`);
    for (let i = 0; i < 29; i++) {
      if (i % 6 === 5 || bits[i] !== bits[i + 7] ||
          bits[i + 1] !== bits[i + 6] || bits[i] === bits[i + 1]) continue;
      const junction = new RegExp(`[ML]${2 + i % 6} ${2 + Math.floor(i / 6)}(?=[MLZ])`, 'g');
      assert.equal(path.match(junction)?.length, 2, `ID ${id}, junction ${i}`);
    }
  });
  assert.ok(arcPath(0).startsWith('M1.61 1C1.8254 1 2 1.1746 2 1.39'));
});
