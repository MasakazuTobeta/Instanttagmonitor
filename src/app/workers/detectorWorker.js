const APRILTAG_BASE_URL = new URL('../vendor/apriltag/', self.location.href);
const SQUARE_TAG_BASE_URL = new URL('../vendor/squaretag/', self.location.href);
// Keep the WASM and its glue on the same ABI when upgrading an installed PWA.
function squareAsset(name) {
  const url = new URL(name, SQUARE_TAG_BASE_URL);
  url.searchParams.set('abi', 'triorb-arc-v3');
  return url.href;
}

const textDecoder = new TextDecoder();
const APRILTAG_FAMILIES = [
  'tag36h11', 'tag25h9', 'tag16h5', 'tagCircle21h7', 'tagCircle49h12',
  'tagStandard41h12', 'tagStandard52h13',
];
// Short payloads have fewer bits to distinguish their codes from background patterns.
const EXACT_IN_MULTI_FAMILY = new Set(['tag16h5', 'tagCircle21h7']);
const ARUCO_FAMILIES = [4, 5, 6, 7].flatMap(size =>
  [50, 100, 250, 1000].map(count => `DICT_${size}X${size}_${count}`),
);
const ARC_SIDES = { TriOrb512: 6, TriOrb_Arc_5x5: 5, TriOrb_Arc_7x7: 7 };
const FAMILIES = [...APRILTAG_FAMILIES, ...ARUCO_FAMILIES, ...Object.keys(ARC_SIDES)];
const FAMILY_MASKS = Object.fromEntries(FAMILIES.map((family, index) => [family, 1 << index]));
FAMILY_MASKS.TriOrb_Arc_6x6 = FAMILY_MASKS.TriOrb512;
const ARC_MASK = Object.keys(ARC_SIDES).reduce((mask, family) => mask | FAMILY_MASKS[family], 0);
const SQUARE_TAG_MASK = FAMILY_MASKS.tag36h11 | ARC_MASK | ARUCO_FAMILIES.reduce(
  (mask, family) => mask | FAMILY_MASKS[family], 0,
);

function loadRuntime(baseUrl, file, globalName, prefix) {
  let promise;
  return () => {
    promise ??= (async () => {
      importScripts(new URL(file, baseUrl).toString());
      const factory = self[globalName];
      if (typeof factory !== 'function') {
        throw new Error(`${globalName} was not loaded`);
      }
      const module = await factory({
        locateFile: path => new URL(path, baseUrl).toString(),
      });
      const init = module.cwrap(`${prefix}_init`, 'number', []);
      init();
      return {
        module,
        familyMask: null,
        profile: null,
        setFamilies: module.cwrap(`${prefix}_set_detector_families`, 'number', ['number']),
        setImageBuffer: module.cwrap(`${prefix}_set_img_buffer`, 'number', ['number', 'number', 'number']),
        detect: module.cwrap(`${prefix}_detect`, 'number', []),
        setOptions: module.cwrap(`${prefix}_set_detector_options`, 'number',
          ['number', 'number', 'number', 'number', 'number', 'number', 'number']),
      };
    })();
    return promise;
  };
}

const loadAprilTag = loadRuntime(APRILTAG_BASE_URL, 'apriltag_wasm.js', 'AprilTagWasm', 'atagjs');
let squareTagPromise;
function loadSquareTag() {
  squareTagPromise ??= (async () => {
    importScripts(squareAsset('square_tag_wasm.js'));
    if (typeof self.SquareTagWasm !== 'function') {
      throw new Error('SquareTagWasm was not loaded');
    }
    const module = await self.SquareTagWasm({
      locateFile: squareAsset,
    });
    if (module.cwrap('st_init', 'number', [])() !== 1) {
      throw new Error('Square-tag detector initialization failed');
    }
    return {
      module,
      squareTag: true,
      familyMask: null,
      setFocal: module.cwrap('st_set_focal_px', 'number', ['number']),
      setFamilies: module.cwrap('st_set_families', 'number', ['number']),
      setImageBuffer: module.cwrap('st_set_img_buffer', 'number', ['number', 'number', 'number']),
      detect: module.cwrap('st_detect', 'number', []),
      reset: module.cwrap('st_reset', null, []),
    };
  })();
  return squareTagPromise;
}

function markerSize({ family, id }, settings) {
  const key = family === 'TriOrb512' ? id : `${family}:${id}`;
  return settings?.sizesMm?.[key] ?? settings?.sideMm;
}

function triOrbPosition(detection, settings) {
  const { translation, refined, poseErrorPx } = detection;
  if (!Array.isArray(translation) || translation.length !== 3 ||
      !translation.every(Number.isFinite) || translation[2] <= 0 ||
      !Number.isFinite(poseErrorPx) || poseErrorPx < 0) return undefined;

  const sideMm = markerSize(detection, settings);
  if (!Number.isFinite(sideMm) || sideMm <= 0) return undefined;
  const [xMm, yMm, zMm] = translation.map(value => value * sideMm);
  return { xMm, yMm, zMm, distanceMm: Math.hypot(xMm, yMm, zMm), sideMm, refined, poseErrorPx };
}

function configureFocalLength(detector, job) {
  const angle = job.settings.triorb?.calibrating ? 0 : job.settings.triorb?.fovDeg;
  const focalPx = Number.isFinite(angle) && angle > 0 && angle < 180
    ? Math.max(job.width, job.height) / (2 * Math.tan(angle * Math.PI / 360))
    : 0;
  if (detector.setFocal(focalPx) !== 1) throw new Error('TriOrb camera configuration failed');
}

function readDetections(detector, job, requireExactShortCodes = false) {
  const pointer = detector.setImageBuffer(job.width, job.height, job.width);
  if (!pointer) {
    throw new Error('Detector could not allocate the grayscale frame');
  }
  detector.module.HEAPU8.set(new Uint8Array(job.grayscale), pointer);
  const result = detector.detect();
  if (!result) {
    throw new Error('Tag detection failed');
  }
  const length = detector.module.getValue(result, 'i32');
  if (!length) {
    if (detector.squareTag) {
      throw new Error('Square-tag detection failed');
    }
    return [];
  }
  const json = detector.module.getValue(result + 4, 'i32');
  const bytes = new Uint8Array(detector.module.HEAPU8.buffer, json, length);
  const detections = JSON.parse(textDecoder.decode(bytes));
  return detections
    .filter(({ family, hamming }) =>
      !requireExactShortCodes || !EXACT_IN_MULTI_FAMILY.has(family) || hamming === 0,
    )
    .map(detection => {
      const { family, id, corners } = detection;
      const isArc = Object.hasOwn(ARC_SIDES, family);
      return {
        family, id,
        tagType: isArc ? 'TriOrb' : family.startsWith('DICT_') ? 'ArUco' : 'AprilTag',
        needsSize: isArc && !markerSize(detection, job.settings.triorb),
        position: isArc ? triOrbPosition(detection, job.settings.triorb) : undefined,
        corners: corners.map(corner => [corner.x, corner.y]),
      };
    });
}

function configureFamilies(detector, mask) {
  if (mask !== detector.familyMask) {
    const status = detector.setFamilies(mask);
    if (detector.squareTag && status !== 1) {
      throw new Error('Square-tag family configuration failed');
    }
    detector.familyMask = mask;
  }
}

function sameQuadrilateral(first, second, tolerance = 0.05) {
  const squaredDistance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const shortestSideSquared = Math.min(...[first, second].flatMap(corners =>
    corners.map((point, index) => squaredDistance(point, corners[(index + 1) % 4])),
  ));
  const toleranceSquared = tolerance ** 2 * shortestSideSquared;
  // Detectors can start at different corners and trace the same border in opposite directions.
  const matches = (start, step) => first.every((point, index) =>
    squaredDistance(point, second[(start + step * index + 4) % 4]) <= toleranceSquared,
  );
  return second.some((corner, start) =>
    squaredDistance(first[0], corner) <= toleranceSquared && (matches(start, 1) || matches(start, -1)),
  );
}

function removeDictionaryAliases(detections) {
  const result = [];
  for (const detection of detections) {
    const dictionary = /^DICT_([4-7])X\1_(50|100|250|1000)$/.exec(detection.family);
    if (!dictionary) {
      result.push(detection);
      continue;
    }
    const prefix = `DICT_${dictionary[1]}X${dictionary[1]}_`;
    const aliasIndex = result.findIndex(other => other.id === detection.id &&
      other.family.startsWith(prefix) && sameQuadrilateral(other.corners, detection.corners));
    if (aliasIndex < 0) {
      result.push(detection);
    } else if (Number(dictionary[2]) < Number(result[aliasIndex].family.slice(prefix.length))) {
      result[aliasIndex] = detection;
    }
  }
  // A finer grid can alias a coarser code when sampled at fewer cell centers.
  // Compare the physical border across rotations, never just the marker ID.
  const sides = result.map(({ family }) => {
    if (Object.hasOwn(ARC_SIDES, family)) return ARC_SIDES[family];
    if (family === 'tag36h11') return 6;
    if (family === 'tag25h9') return 5;
    if (family === 'tag16h5') return 4;
    return Number(/^DICT_([4-7])X/.exec(family)?.[1] ?? 0);
  });
  return result.filter((marker, i) => !sides[i] || !result.some((other, j) =>
    sides[j] > sides[i] && sameQuadrilateral(marker.corners, other.corners, 0.1),
  ));
}

async function detect(job) {
  const response = {type: 'result', frame: job.frame, generation: job.generation};
  try {
    const selected = job.settings.families === 'all' ? FAMILIES : job.settings.families;
    const mask = selected.reduce((result, family) => result | (FAMILY_MASKS[family] ?? 0), 0);
    if (!mask) {
      self.postMessage({...response, detections: [], backend: 'unavailable'});
      return;
    }
    if (!Number.isInteger(job.width) || !Number.isInteger(job.height) ||
        job.width < 1 || job.height < 1 || job.grayscale.byteLength !== job.width * job.height) {
      throw new Error('Invalid grayscale frame dimensions');
    }
    const squareMask = mask & SQUARE_TAG_MASK;
    const aprilMask = mask & ~SQUARE_TAG_MASK;
    const [square, april] = await Promise.all([
      squareMask ? loadSquareTag() : null,
      aprilMask ? loadAprilTag() : null,
    ]);
    const detections = [];
    if (square) {
      configureFamilies(square, squareMask);
      if (squareMask & ARC_MASK) configureFocalLength(square, job);
      detections.push(...readDetections(square, job));
    }
    if (april) {
      const profile = job.settings.performanceProfile;
      if (april.profile !== profile) {
        const decimate = profile === 'battery' ? 2.5 : (profile === 'precision' || profile === 'full') ? 1 : 2;
        april.setOptions(decimate, 0, 1, 1, 0, 0, 0);
        april.profile = profile;
      }
      configureFamilies(april, aprilMask);
      const multipleFamilies = (mask & (mask - 1)) !== 0;
      detections.push(...readDetections(april, job, multipleFamilies));
    }
    self.postMessage({...response, detections: removeDictionaryAliases(detections), backend: 'wasm'});
  } catch (error) {
    console.error('Tag detection failed.', error);
    self.postMessage({...response, detections: [], backend: 'unavailable',
      error: error instanceof Error ? error.message : String(error)});
  }
}

// Runtime loading is asynchronous. Serialize jobs so two frames cannot mutate
// the same native input buffer or video history while initialization completes.
let pending = Promise.resolve();
self.onmessage = event => {
  const job = event.data;
  if (job.type === 'reset') {
    pending = pending.then(async () => {
      if (squareTagPromise) {
        const square = await squareTagPromise;
        square.reset();
      }
    }).catch(error => console.error('Detector reset failed.', error));
  } else if (job.type === 'detect') {
    pending = pending.then(() => detect(job));
  }
};
