import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const workerSource = readFileSync(new URL('../src/app/workers/detectorWorker.js', import.meta.url), 'utf8');

function mockRuntime(prefix, log, detections, regionDetections = []) {
  const module = { HEAPU8: new Uint8Array(2048) };
  const resultPointer = 4;
  const resultOffset = 64;
  const inputPointer = 16;
  let results;
  function write(tags) {
    results = new TextEncoder().encode(JSON.stringify(tags));
    module.HEAPU8.set(results, resultOffset);
    return resultPointer;
  }

  module.getValue = pointer => {
    if (pointer === resultPointer) return results.length;
    assert.equal(pointer, resultPointer + 4);
    return resultOffset;
  };
  module.cwrap = name => {
    const functions = {
      [`${prefix}_init`]: () => 1,
      [`${prefix}_set_focal_px`]: focal => {
        log.push([prefix, 'focal', focal]);
        return 1;
      },
      [`${prefix}_set_detector_options`]: decimation => log.push([prefix, 'decimation', decimation]),
      [`${prefix}_set_detector_families`]: mask => log.push([prefix, 'families', mask]),
      [`${prefix}_set_families`]: mask => {
        log.push([prefix, 'families', mask]);
        return 1;
      },
      [`${prefix}_set_img_buffer`]: () => inputPointer,
      [`${prefix}_detect`]: () => {
        log.push([prefix, 'detect', module.HEAPU8[inputPointer]]);
        return write(detections);
      },
      [`${prefix}_detect_region`]: (mask, focal, cx, cy) => {
        log.push([prefix, 'region', mask, focal, cx, cy, module.HEAPU8[inputPointer]]);
        if (regionDetections === null) throw new Error('crop failed');
        return write(regionDetections);
      },
      [`${prefix}_reset`]: () => log.push([prefix, 'reset']),
    };
    assert.ok(functions[name], `unexpected ABI symbol ${name}`);
    return functions[name];
  };
  return module;
}

function detection(family, x = 1, id = 42, hamming = 0) {
  return {
    id,
    family,
    hamming,
    corners: [{ x, y: 2 }, { x: x + 2, y: 2 }, { x: x + 2, y: 4 }, { x, y: 4 }],
  };
}

function createWorker({
  delaySquareTag = Promise.resolve(),
  regionDetections = [],
  squareDetections = [detection('DICT_4X4_1000')],
  aprilDetections = [detection('tag25h9', 65)],
} = {}) {
  const log = [];
  const scriptLoads = [];
  const errors = [];
  const replies = new Map();
  const agent = {
    location: { href: 'https://example.test/Instanttagmonitor/assets/worker.js' },
    postMessage(message) {
      replies.get(message.frame)(JSON.parse(JSON.stringify(message)));
      replies.delete(message.frame);
    },
  };
  function importScripts(url) {
    scriptLoads.push(new URL(url).pathname);
    if (new URL(url).pathname.endsWith('/square_tag_wasm.js')) {
      agent.SquareTagWasm = async () => {
        await delaySquareTag;
        return mockRuntime('st', log, squareDetections, regionDetections);
      };
    } else {
      assert.ok(url.endsWith('/apriltag_wasm.js'));
      agent.AprilTagWasm = async () => mockRuntime('atagjs', log, aprilDetections);
    }
  }
  runInNewContext(workerSource, {
    self: agent,
    importScripts,
    URL,
    TextDecoder,
    console: { error: (...args) => errors.push(args) },
  }, { filename: 'detectorWorker.js' });
  function detect(frame, families, overrides = {}) {
    const response = new Promise(resolve => replies.set(frame, resolve));
    agent.onmessage({ data: {
      type: 'detect', width: 1, height: 1, frame, generation: 3,
      grayscale: new Uint8Array([frame]).buffer,
      settings: { families, performanceProfile: 'balanced' },
      ...overrides,
    } });
    return response;
  }
  function reset() {
    agent.onmessage({ data: { type: 'reset' } });
  }
  return { detect, reset, log, scriptLoads, errors };
}

test('worker preserves order when reset arrives during WASM loading', { timeout: 1000 }, async () => {
  let finishLoading;
  const delaySquareTag = new Promise(resolve => { finishLoading = resolve; });
  const worker = createWorker({ delaySquareTag });
  const first = worker.detect(1, ['DICT_4X4_1000', 'tag25h9']);
  worker.reset();
  const second = worker.detect(2, ['DICT_4X4_1000'], { generation: 4 });
  finishLoading();

  const [mixed, square] = await Promise.all([first, second]);
  assert.deepEqual(worker.scriptLoads, [
    '/Instanttagmonitor/vendor/squaretag/square_tag_wasm.js',
    '/Instanttagmonitor/vendor/apriltag/apriltag_wasm.js',
  ]);
  assert.deepEqual(worker.log, [
    ['st', 'families', 1 << 10],
    ['st', 'detect', 1],
    ['atagjs', 'decimation', 2],
    ['atagjs', 'families', 1 << 1],
    ['atagjs', 'detect', 1],
    ['st', 'reset'],
    ['st', 'detect', 2],
  ]);
  assert.equal(mixed.backend, 'wasm');
  assert.deepEqual(mixed.detections.map(({ tagType, family }) => [tagType, family]), [
    ['ArUco', 'DICT_4X4_1000'],
    ['AprilTag', 'tag25h9'],
  ]);
  assert.equal(square.generation, 4);
  assert.deepEqual(square.detections[0].corners, [[1, 2], [3, 2], [3, 4], [1, 4]]);
  assert.equal(worker.errors.length, 0);
});

test('worker rejects mismatched Gray8 buffers before loading any runtime', { timeout: 1000 }, async () => {
  const worker = createWorker();
  const response = await worker.detect(1, ['tag36h11'], { width: 2 });
  assert.equal(response.backend, 'unavailable');
  assert.deepEqual(response.detections, []);
  assert.match(response.error, /Invalid grayscale frame/);
  assert.deepEqual(worker.scriptLoads, []);
  assert.equal(worker.errors.length, 1);
  const next = await worker.detect(2, ['tag36h11']);
  assert.equal(next.backend, 'wasm');
  assert.deepEqual(worker.log, [['st', 'families', 1], ['st', 'detect', 2]]);
});

test('all mode chooses the smallest matching ArUco capacity at each position', { timeout: 1000 }, async () => {
  const rotatedAlias = detection('DICT_4X4_1000', 1.05);
  rotatedAlias.corners.push(rotatedAlias.corners.shift());
  const worker = createWorker({
    squareDetections: [
      rotatedAlias,
      detection('DICT_4X4_50', 22),
      detection('DICT_4X4_1000', 42, 999),
      detection('DICT_4X4_50', 1),
      detection('DICT_4X4_1000', 22),
    ],
  });
  const reply = await worker.detect(1, 'all');
  const aruco = reply.detections
    .filter(marker => marker.tagType === 'ArUco')
    .sort((a, b) => a.corners[0][0] - b.corners[0][0]);
  assert.deepEqual(aruco.map(({ family, id, corners }) => [family, id, corners[0][0]]), [
    ['DICT_4X4_50', 42, 1],
    ['DICT_4X4_50', 42, 22],
    ['DICT_4X4_1000', 999, 42],
  ]);
  assert.ok(reply.detections.some(marker => marker.family === 'tag25h9'));
});

test('a dense square suppresses only coarser readings of the same border', async () => {
  const alias = detection('DICT_4X4_1000', 1.12, 560);
  alias.corners.push(alias.corners.shift());
  const worker = createWorker({
    squareDetections: [
      alias, detection('tag36h11', 1, 0), detection('DICT_4X4_1000', 8, 560),
      detection('DICT_6X6_50', 20, 3), detection('DICT_6X6_50', 30, 3),
    ],
    aprilDetections: [detection('tag16h5', 20, 27), detection('tagCircle21h7', 30, 2)],
  });
  const reply = await worker.detect(1, 'all');
  assert.deepEqual(reply.detections.map(tag => [tag.family, tag.id]), [
    ['tag36h11', 0], ['DICT_4X4_1000', 560], ['DICT_6X6_50', 3],
    ['DICT_6X6_50', 3], ['tagCircle21h7', 2],
  ]);
});

test('all corner starts and both windings match the same physical square', async () => {
  const aliases = [];
  for (const reverse of [false, true]) {
    for (let start = 0; start < 4; start++) {
      const alias = detection('tag16h5', 1.15, 1);
      if (reverse) alias.corners.reverse();
      alias.corners.push(...alias.corners.splice(0, start));
      aliases.push(alias);
    }
  }
  const worker = createWorker({
    squareDetections: [detection('TriOrb512', 1, 21)],
    aprilDetections: aliases,
  });
  const reply = await worker.detect(1, 'all');
  assert.deepEqual(reply.detections.map(tag => [tag.family, tag.id, tag.corners]), [
    ['TriOrb512', 21, [[1, 2], [3, 2], [3, 4], [1, 4]]],
  ]);
});

test('reversed quads must match all four corners and preserve other instances', async () => {
  const nearby = detection('tag16h5', 1, 7);
  nearby.corners[0].x -= 0.21;
  nearby.corners.reverse();
  const touching = detection('tag16h5', 3, 7);
  touching.corners.reverse();
  const worker = createWorker({
    squareDetections: [detection('TriOrb512', 1, 13)],
    aprilDetections: [nearby, touching, detection('tag16h5', 20, 7)],
  });
  const reply = await worker.detect(1, 'all');
  assert.deepEqual(reply.detections.map(tag => [tag.family, tag.corners[0][0]]), [
    ['TriOrb512', 1], ['tag16h5', 1], ['tag16h5', 3], ['tag16h5', 20],
  ]);
});

test('short AprilTag codes require an exact match when multiple families are selected', async () => {
  const worker = createWorker({
    squareDetections: [detection('DICT_4X4_1000', 50)],
    aprilDetections: [
      detection('tag16h5', 5, 0, 1),
      detection('tag16h5', 10, 1),
      detection('tagCircle21h7', 15, 2, 1),
      detection('tagCircle21h7', 20, 3),
      detection('tag25h9', 25, 4, 1),
    ],
  });
  const multi = await worker.detect(1, 'all');
  assert.deepEqual(multi.detections.map(({ id }) => id), [42, 1, 3, 4]);

  // Supply only the configured family's native results in single-family mode.
  const single = createWorker({ aprilDetections: [detection('tag16h5', 5, 0, 1)] });
  assert.deepEqual((await single.detect(1, ['tag16h5'])).detections.map(({ id }) => id), [0]);
});

test('TriOrb 512 uses camera intrinsics and scales each marker by its printed side', async () => {
  const markers = [16, 256, 511, 0].map((id, index) => ({
    ...detection('TriOrb512', index * 5, id),
    translation: [-1, 2, 2], poseErrorPx: 0.12, refined: true,
  }));
  const worker = createWorker({
    squareDetections: [...markers, detection('DICT_4X4_1000', 10, 513)],
    aprilDetections: [],
  });
  const triorb = { sizesMm: { 16: 120, 256: 64, 511: 48 }, sideMm: 80, fovDeg: 90 };
  const response = await worker.detect(1, 'all', {
    settings: { families: 'all', triorb },
    width: 2, height: 4, grayscale: new Uint8Array(8).buffer,
  });
  assert.deepEqual(response.detections.map(d => d.position.sideMm), [120, 64, 48, 80]);
  assert.equal(response.detections[2].tagType, 'TriOrb');
  assert.deepEqual(response.detections[2].position, {
    xMm: -48, yMm: 96, zMm: 96, distanceMm: 144, sideMm: 48, refined: true, poseErrorPx: 0.12,
  });
  assert.ok(Math.abs(worker.log.find(row => row[1] === 'focal')[2] - 2) < 1e-9);
  const only = await worker.detect(2, ['TriOrb512'], {
    settings: { families: ['TriOrb512'], triorb: { ...triorb, sizesMm: {}, sideMm: 100 } },
  });
  assert.equal(only.detections[0].position.zMm, 200);
  assert.deepEqual(worker.log.filter(row => row[1] === 'families').at(-1), ['st', 'families', 1 << 23]);
});

test('TriOrb keeps its ID without a usable pose and loads only the square runtime', async () => {
  const worker = createWorker({
    squareDetections: [
      detection('TriOrb512', 5, 0),
      { ...detection('TriOrb512', 15, 1), translation: [1, 1, -1], poseErrorPx: 0 },
    ],
  });
  const response = await worker.detect(1, ['TriOrb512'], {
    settings: { families: ['TriOrb512'], triorb: { sideMm: 80, fovDeg: 65 } },
  });
  assert.deepEqual(response.detections.map(d => [d.id, d.position]), [[0, undefined], [1, undefined]]);
  assert.deepEqual(worker.scriptLoads, ['/Instanttagmonitor/vendor/squaretag/square_tag_wasm.js']);
});

test('registered sizes override common size and missing sizes keep only the tag', async () => {
  const tags = [0, 320, 511].map((id, i) => ({
    ...detection('TriOrb512', i * 20, id), translation: [0, 0, 5], poseErrorPx: 0.1,
  }));
  const worker = createWorker({ squareDetections: tags });
  const triorb = { sizesMm: {0: 42, 511: 56}, sideMm: null, fovDeg: 70 };
  const settings = { families: ['TriOrb512'], triorb };
  const results = await worker.detect(1, null, { settings });
  assert.deepEqual(results.detections.map(d => d.position?.zMm), [210, undefined, 280]);
  assert.deepEqual(results.detections.map(d => d.needsSize), [false, true, false]);
  triorb.calibrating = true;
  await worker.detect(2, null, { settings });
  assert.deepEqual(worker.log.filter(row => row[1] === 'focal').at(-1), ['st', 'focal', 0]);
});

test('Arc families sharing an ID use independent dimensions and mask bits', async () => {
  const families = ['TriOrb512', 'TriOrb_Arc_5x5', 'TriOrb_Arc_7x7'];
  const squareDetections = families.map((family, i) => ({
    ...detection(family, i * 20, 16), translation: [0, 0, 5], poseErrorPx: 0.1,
  }));
  const worker = createWorker({ squareDetections });
  const triorb = { sizesMm: {16: 42, 'TriOrb_Arc_7x7:16': 70}, sideMm: null, fovDeg: 70 };
  const reply = await worker.detect(1, families, { settings: { families, triorb } });
  assert.deepEqual(reply.detections.map(d => d.position?.zMm), [210, undefined, 350]);
  assert.deepEqual(reply.detections.map(d => d.needsSize), [false, true, false]);
  assert.deepEqual(worker.log.find(row => row[1] === 'families'), ['st', 'families', 7 << 23]);
  await worker.detect(2, ['TriOrb_Arc_6x6']);
  assert.deepEqual(worker.log.filter(row => row[1] === 'families').at(-1), ['st', 'families', 1 << 23]);
});

function adaptiveFrame(regions = []) {
  return {
    sourceWidth: 32, sourceHeight: 24, width: 16, height: 12,
    grayscale: new Uint8Array(16 * 12).buffer, regions,
    settings: { performanceProfile: 'full', families: ['TriOrb512'], triorb: { sideMm: 60, fovDeg: 90 } },
  };
}

const crop = {
  family: 'TriOrb512', id: 42, x: 8, y: 6, width: 12, height: 10,
  grayscale: new Uint8Array(12 * 10).fill(7).buffer,
};

test('adaptive search maps pixel centers to video and prefers a fresh matching crop', async () => {
  const coarse = detection('TriOrb512');
  coarse.corners = [{ x: 4, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 6 }, { x: 4, y: 6 }];
  const fine = detection('TriOrb512');
  fine.corners = [{ x: 1, y: 2 }, { x: 5, y: 2 }, { x: 5, y: 6 }, { x: 1, y: 6 }];
  const worker = createWorker({ squareDetections: [coarse], regionDetections: [fine] });
  const global = await worker.detect(1, null, adaptiveFrame());
  assert.deepEqual(global.detections[0].corners[0], [8.5, 8.5]);
  const result = await worker.detect(2, null, adaptiveFrame([crop, crop]));
  assert.equal(result.detections.length, 1);
  assert.deepEqual(result.detections[0].corners, [[9, 8], [13, 8], [13, 12], [9, 12]]);
  const [, , mask, focal, cx, cy, pixel] = worker.log.find(row => row[1] === 'region');
  assert.equal(mask, 1 << 23);
  assert.ok(Math.abs(focal - 16) < 1e-6);
  assert.deepEqual([cx, cy, pixel], [7.5, 5.5, 7]);
});

test('native search only recovers a verified ID within a valid active-family crop', async () => {
  const worker = createWorker({
    squareDetections: [], regionDetections: [detection('TriOrb512'), detection('TriOrb_Arc_7x7')],
  });
  const result = await worker.detect(1, null, adaptiveFrame([crop]));
  assert.deepEqual(result.detections.map(d => [d.family, d.id]), [['TriOrb512', 42]]);
  for (const change of [{ id: 5 }, { family: 'TriOrb_Arc_7x7' }, { width: 4 }, { x: 24 }]) {
    const missing = await worker.detect(2, null, adaptiveFrame([{ ...crop, ...change }]));
    assert.deepEqual(missing.detections, []);
  }
  assert.equal(worker.log.filter(row => row[1] === 'region').length, 2);
  const invalid = await worker.detect(3, null, { ...adaptiveFrame([crop]), sourceWidth: 8 });
  assert.equal(invalid.backend, 'unavailable');
});

test('a failed optional crop leaves the whole-frame detections available', async () => {
  const worker = createWorker({ squareDetections: [detection('TriOrb512')], regionDetections: null });
  const result = await worker.detect(1, null, adaptiveFrame([null, crop]));
  assert.equal(result.backend, 'wasm');
  assert.equal(result.detections.length, 1);
  assert.equal(worker.errors.length, 1);
});

test('a verified finer crop wins a grid alias but does not revive a replaced same-grid ID', async () => {
  const frame = adaptiveFrame([crop]);
  frame.settings.families = 'all';
  const fine = detection('TriOrb512');
  fine.corners = [{ x: 1, y: 2 }, { x: 5, y: 2 }, { x: 5, y: 6 }, { x: 1, y: 6 }];
  for (const [family, expected] of [['DICT_4X4_50', 42], ['TriOrb512', 37], ['TriOrb_Arc_7x7', 37]]) {
    const coarse = detection(family, 4, 37);
    coarse.corners = [{ x: 4, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 6 }, { x: 4, y: 6 }];
    const worker = createWorker({ squareDetections: [coarse], aprilDetections: [], regionDetections: [fine] });
    const result = await worker.detect(1, null, frame);
    assert.deepEqual(result.detections.map(d => d.id), [expected]);
  }
});
