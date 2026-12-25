import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { samples } = JSON.parse(readFileSync(new URL('../test/square-tag-samples.json', import.meta.url)));
const arcCodes = {};
const arucoFamilies = Object.keys(samples).filter(family => family.startsWith('DICT_'));
const masks = Object.fromEntries(arucoFamilies.map((family, index) => [family, 1 << (7 + index)]));
masks.tag36h11 = 1;
for (const [family, file, side, count, bit] of [
  ['TriOrb512', 'triorb512', 6, 512, 23],
  ['TriOrb_Arc_5x5', 'triorb5', 5, 256, 24],
  ['TriOrb_Arc_7x7', 'triorb7', 7, 2048, 25],
]) {
  const codes = JSON.parse(readFileSync(new URL(`../src/native/${file}.json`, import.meta.url)));
  assert.equal(codes.length, count);
  arcCodes[family] = codes;
  samples[family] = [count - 1, side, BigInt(`0b${codes.at(-1)}`).toString(16)];
  masks[family] = 1 << bit;
}

const width = 640;
const height = 480;
const stride = width + 8;

function makeFrame(...markers) {
  const frame = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    frame.fill(255, y * stride, y * stride + width);
  }

  for (const { family, left, top, rotate = false, cellPixels = 16, bitErrors = 0, id } of markers) {
    const [, side, hex] = samples[family];
    const gridSide = side + 2;
    let pattern = arcCodes[family] && id !== undefined
      ? BigInt(`0b${arcCodes[family][id]}`)
      : BigInt(`0x${hex}`);
    for (let i = 0; i < bitErrors; i++) pattern ^= 1n << BigInt(i * (side + 1));
    for (let y = 0; y < gridSide; y++) {
      for (let x = 0; x < gridSide; x++) {
        const border = x === 0 || x === gridSide - 1 || y === 0 || y === gridSide - 1;
        const cell = (y - 1) * side + x - 1;
        if (!border && ((pattern >> BigInt(side * side - 1 - cell)) & 1n) !== 0n) {
          continue;
        }

        let col = x;
        let row = y;
        for (let turn = 0; turn < Number(rotate); turn++) [col, row] = [gridSide - 1 - row, col];
        for (let dy = 0; dy < cellPixels; dy++) {
          const offset = (top + row * cellPixels + dy) * stride + left + col * cellPixels;
          frame.fill(0, offset, offset + cellPixels);
        }
      }
    }
  }
  return frame;
}

function verifyMarker(detection, marker) {
  const [id, side] = samples[marker.family];
  assert.equal(detection.family, marker.family);
  assert.equal(detection.id, marker.id ?? id);
  assert.equal(detection.corners.length, 4);
  const { left, top, rotate, cellPixels = 16 } = marker;
  const right = left + (side + 2) * cellPixels;
  const bottom = top + (side + 2) * cellPixels;
  const corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
  detection.corners.forEach(({ x, y }, index) => {
    const [expectedX, expectedY] = corners[(index + Number(rotate ?? false)) % 4];
    assert.ok(
      Math.hypot(x - expectedX, y - expectedY) < 3,
      `${marker.family} corner ${index} was (${x}, ${y}), expected (${expectedX}, ${expectedY})`,
    );
  });
}

async function verify(module) {
  const init = module.cwrap('st_init', 'number', []);
  const setFamilies = module.cwrap('st_set_families', 'number', ['number']);
  const setFocal = module.cwrap('st_set_focal_px', 'number', ['number']);
  const setImage = module.cwrap('st_set_img_buffer', 'number', ['number', 'number', 'number']);
  const detect = module.cwrap('st_detect', 'number', []);
  const detectRegion = module.cwrap('st_detect_region', 'number', ['number', 'number', 'number', 'number']);
  const reset = module.cwrap('st_reset', null, []);
  assert.equal(init(), 1, 'initialize square-tag runtime');

  const decoder = new TextDecoder();
  function readDetections(header = detect()) {
    assert.ok(header > 0, 'detections must return a result header');
    const length = module.getValue(header, 'i32');
    const start = module.getValue(header + 4, 'i32');
    assert.ok(length > 0 && start > 0 && start + length <= module.HEAPU8.length, 'expected serialized detections');
    const results = JSON.parse(decoder.decode(module.HEAPU8.subarray(start, start + length)));
    assert.ok(Array.isArray(results));
    return results;
  }

  function detectFrame(markers) {
    const pointer = setImage(width, height, stride);
    assert.ok(pointer > 0, 'a valid pitched Gray8 frame must provide a buffer');
    module.HEAPU8.set(makeFrame(...markers), pointer);
    return readDetections();
  }

  function verifyFrame(...markers) {
    const detections = detectFrame(markers);
    assert.equal(detections.length, markers.length, `unexpected detections for ${markers.map(marker => marker.family)}`);
    for (const marker of markers) {
      const match = detections.find(detection => detection.family === marker.family);
      assert.ok(match, `expected ${marker.family}, received ${JSON.stringify(detections)}`);
      verifyMarker(match, marker);
    }
  }

  for (const family of Object.keys(samples)) {
    assert.equal(setFamilies(masks[family]), 1, `select ${family}`);
    verifyFrame({ family, left: 104, top: 126 });
    verifyFrame({ family, left: 128, top: 138, rotate: true });
    verifyFrame();
  }

  const triOrbMarker = { family: 'TriOrb512', id: 16, left: 256, top: 176 };
  assert.equal(setFamilies(masks.TriOrb512), 1);
  const [noCamera] = detectFrame([triOrbMarker]);
  assert.equal(noCamera.translation, undefined, 'pose is opt-in');
  for (const value of [NaN, -1, Infinity]) assert.equal(setFocal(value), 0);
  assert.equal(setFocal(640), 1);
  const cases = [
    triOrbMarker,
    { ...triOrbMarker, id: 256, left: 96, top: 272, rotate: true },
    { ...triOrbMarker, id: 511, left: 400, top: 88, cellPixels: 8 },
    { ...triOrbMarker, id: 0, cellPixels: 3 },
  ];
  for (const marker of cases) {
    const [tag] = detectFrame([marker]);
    verifyMarker(tag, marker);
    const side = (marker.cellPixels ?? 16) * 8;
    const expected = [(marker.left + side / 2 - width / 2) / side,
                      (marker.top + side / 2 - height / 2) / side, 640 / side];
    assert.equal(tag.refined, side >= 32);
    assert.ok(tag.poseErrorPx >= 0 && tag.poseErrorPx < 1, JSON.stringify(tag));
    expected.forEach((value, axis) => assert.ok(Math.abs(tag.translation[axis] - value) < 0.02 * expected[2],
      `axis ${axis} expected ${value}, got ${JSON.stringify(tag)}`));
  }
  // A cropped observation must use the optical center of the original camera.
  for (const family of Object.keys(samples)) {
    const mask = masks[family];
    assert.equal(setFamilies(mask), 1);
    const marker = { family, left: 40, top: 40, cellPixels: 12 };
    const pointer = setImage(192, 192, stride);
    module.HEAPU8.set(makeFrame(marker).subarray(0, 192 * stride), pointer);
    const [tag] = readDetections(detectRegion(mask, 640, -40.5, 159.5));
    verifyMarker(tag, marker);
    if (arcCodes[family]) {
      const side = (samples[family][1] + 2) * marker.cellPixels;
      const center = 39.5 + side / 2;
      const expected = [center + 40.5, center - 159.5, 640];
      expected.forEach((value, axis) =>
        assert.ok(Math.abs(tag.translation[axis] * side - value) < 4, JSON.stringify(tag)));
    }
    assert.equal(module.getValue(detectRegion(mask, 640, NaN, 0), 'i32'), 0);
    assert.equal(module.getValue(detectRegion(0, 640, 0, 0), 'i32'), 0);
    verifyFrame({ family, left: 104, top: 126 });
  }

  // Exercise near-frontoparallel poses, including the IPPE half-turn singularity.
  assert.equal(setFocal(600), 1);
  const smallSide = 160;
  for (const [family, codes] of Object.entries(arcCodes)) {
    assert.equal(setFamilies(masks[family]), 1);
    const buffer = setImage(smallSide, smallSide, stride);
    assert.ok(buffer > 0);
    const sidePx = (samples[family][1] + 2) * 12;
    const margin = (smallSide - sidePx) / 2;
    for (let id = 0; id < codes.length; id++) {
      for (let rotate = 0; rotate < 4; rotate++) {
        const marker = { family, id, rotate, left: margin, top: margin, cellPixels: 12 };
        module.HEAPU8.set(makeFrame(marker).subarray(0, smallSide * stride), buffer);
        const results = readDetections();
        assert.equal(results.length, 1, `${family} ID ${id}, rotation ${rotate}`);
        const [tag] = results;
        verifyMarker(tag, marker);
        assert.ok(tag.translation && Math.abs(tag.translation[2] - 600 / sidePx) < 0.1,
          `${family} pose for ID ${id}, rotation ${rotate}: ${JSON.stringify(tag)}`);
        assert.ok(tag.refined, `unrefined ${family} ID ${id}, rotation ${rotate}`);
      }
    }
  }
  const arcMask = Object.keys(arcCodes).reduce((mask, family) => mask | masks[family], 0);
  assert.equal(setFamilies(arcMask), 1);
  verifyFrame(...Object.keys(arcCodes).map((family, index) => ({
    ...triOrbMarker, family, left: 48 + index * 190,
  })));
  assert.equal(setFamilies(masks.TriOrb512), 1);
  assert.equal(setFocal(320), 1);
  assert.ok(Math.abs(detectFrame([triOrbMarker])[0].translation[2] - 2.5) < 0.05);
  assert.equal(setFocal(0), 1);
  assert.equal(detectFrame([triOrbMarker])[0].translation, undefined);
  verifyFrame({ ...triOrbMarker, bitErrors: 1 });
  assert.equal(detectFrame([{ ...triOrbMarker, bitErrors: 2 }]).length, 0);

  for (let frame = 0; frame < 14; frame++) {
    verifyFrame({ ...triOrbMarker, left: 192 + frame * 4, cellPixels: 9, id: frame < 7 ? 16 : 511 });
  }
  verifyFrame();
  reset();
  verifyFrame({ ...triOrbMarker, id: 0, cellPixels: 3 });
  for (const family of [...arucoFamilies, 'tag36h11']) {
    assert.deepEqual(detectFrame([{ family, left: 128, top: 144 }]), [], `unexpected TriOrb match for ${family}`);
  }

  const aprilTag = { family: 'tag36h11', left: 96, top: 150 };
  const aruco = { family: 'DICT_4X4_1000', left: 320, top: 160 };
  assert.equal(setFamilies(masks[aprilTag.family] | masks[aruco.family]), 1);
  verifyFrame(aprilTag, aruco);
  const mixedMarker = { ...triOrbMarker, left: 472 };
  assert.equal(setFamilies(masks.tag36h11 | masks[aruco.family] | masks.TriOrb512), 1);
  verifyFrame(aprilTag, aruco, mixedMarker);
  assert.equal(setFamilies(masks.tag36h11 | masks[aruco.family]), 1);
  assert.ok(!detectFrame([mixedMarker]).some(tag => tag.family === 'TriOrb512'));
  reset();
  const resetHeader = detect();
  assert.ok(resetHeader > 0);
  assert.equal(module.getValue(resetHeader, 'i32'), 0, 'reset clears the submitted frame');
  verifyFrame(aprilTag, aruco);
  verifyFrame(aprilTag);
  verifyFrame();

  assert.equal(setFamilies(masks[aruco.family]), 1);
  const arucoOnly = detectFrame([aprilTag, aruco]);
  assert.equal(arucoOnly.length, 1);
  verifyMarker(arucoOnly[0], aruco);
  assert.equal(setFamilies(masks[aprilTag.family] | masks[aruco.family]), 1);

  for (const [invalidWidth, invalidHeight, invalidStride] of [
    [0, height, stride],
    [width, 0, stride],
    [width, height, width - 1],
    [2 ** 30, height, 2 ** 30],
  ]) {
    verifyFrame(aprilTag, aruco);
    assert.equal(setImage(invalidWidth, invalidHeight, invalidStride), 0);
    const header = detect();
    assert.ok(header > 0, 'invalid input must still return a result header');
    assert.equal(module.getValue(header, 'i32'), 0, 'discard stale results after invalid input');
    assert.equal(module.getValue(header + 4, 'i32'), 0);
  }

  const fullMask = Object.values(masks).reduce((result, mask) => result | mask, 0);
  assert.equal(setFamilies(fullMask), 1, 'select all square-tag families');
  // Small markers with distinct physical locations must survive the all-family scan.
  for (const size of [4, 5, 6, 7]) {
    const family = `DICT_${size}X${size}_50`;
    const marker = { family, left: 120, top: 140, cellPixels: 5 };
    const results = detectFrame([marker, { ...marker, left: 320 }]);
    const hits = results.filter(tag => tag.family === family && tag.id === samples[family][0]);
    assert.equal(hits.length, 2, `small repeated ${family}`);
  }
  // Larger dictionaries have smaller correction budgets for these payload sizes.
  for (const [family, bitErrors] of [['DICT_6X6_50', 3], ['DICT_7X7_50', 5]]) {
    for (const mask of [masks[family], fullMask]) {
      assert.equal(setFamilies(mask), 1);
      const results = detectFrame([{ family, left: 100, top: 100, bitErrors }]);
      const id = samples[family][0];
      assert.ok(results.some(tag => tag.family === family && tag.id === id));
      assert.ok(!results.some(tag => tag.family === family.replace('_50', '_1000') && tag.id === id));
    }
  }
  const sharedMarker = { family: 'DICT_4X4_50', left: 96, top: 120 };
  const repeatedMarker = { ...sharedMarker, left: 240 };
  const exclusiveMarker = { ...aruco, left: 400 };
  const allDetections = detectFrame([sharedMarker, repeatedMarker, exclusiveMarker]);
  for (const family of arucoFamilies.filter(name => name.startsWith('DICT_4X4_'))) {
    const copies = allDetections.filter(detection => detection.family === family && detection.id === 49);
    assert.equal(copies.length, 2, `${family} keeps both instances of the shared marker`);
  }
  const exclusive = allDetections.find(detection => detection.family === exclusiveMarker.family && detection.id === 999);
  assert.ok(exclusive, 'the largest dictionary must still detect its exclusive ID in all mode');
  verifyMarker(exclusive, exclusiveMarker);
  verifyFrame();

  assert.equal(setFamilies(1 << 30), 0, 'reject unknown family mask');

  console.log(`Verified ${Object.keys(samples).length} square tag families, TriOrb positioning, rotation, removal, reset, and invalid Gray8 inputs.`);
}

const assetDir = fileURLToPath(new URL('../public/vendor/squaretag/', import.meta.url));
const temporaryDir = mkdtempSync(path.join(tmpdir(), 'square-tag-verification-'));
try {
  const modulePath = path.join(temporaryDir, 'square_tag_wasm.cjs');
  copyFileSync(path.join(assetDir, 'square_tag_wasm.js'), modulePath);
  const factory = createRequire(import.meta.url)(modulePath);
  const wasmBinary = readFileSync(path.join(assetDir, 'square_tag_wasm.wasm'));
  await verify(await factory({ wasmBinary }));
} finally {
  rmSync(temporaryDir, { recursive: true, force: true });
}
