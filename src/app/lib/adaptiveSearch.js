// Long edge in pixels. Keep full-frame searches frequent even on dense scenes.
const LEVELS = [480, 640, 800, 960, 1120, 1280, 1440];
const START = LEVELS.indexOf(960);
const REGION_LIMIT = 3;
const MAX_SIDE = 640;

export function fitFrame(width, height, longEdge) {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// Allow time for preview and input, even when the camera runs below 30 Hz.
// Wait longer before increasing resolution so occasional fast frames don't
// keep invalidating the video detector's history.
export function adaptiveSearch(width, height, fps) {
  const budget = 800 / Math.min(60, Math.max(30, fps || 30));
  const largest = LEVELS.findIndex(size => size >= Math.max(width, height));
  const ceiling = largest < 0 ? LEVELS.length - 1 : largest;
  let level = Math.min(START, ceiling);
  let slow = 0;
  let fast = 0;
  let average;
  let previous = [];
  let cursor = 0;

  return {
    next() {
      const size = fitFrame(width, height, LEVELS[level]);
      const native = size.width === width && size.height === height;
      const regions = native ? [] : nativeRegions(previous, width, height, cursor);
      cursor += Math.max(1, regions.length);
      return { ...size, regions };
    },
    complete(elapsed, detections) {
      previous = detections;
      if (!Number.isFinite(elapsed) || elapsed <= 0) return;
      average = average === undefined ? elapsed : 0.75 * average + 0.25 * elapsed;
      slow = average > budget ? slow + 1 : 0;
      fast = average < budget * 0.52 ? fast + 1 : 0;
      if (slow >= 3 && level > 0) level--;
      else if (fast >= 15 && level < ceiling) level++;
      else return;
      slow = fast = 0;
      average = undefined;
    },
  };
}

// Previous corners only propose a crop. The worker must read the current ID
// again. Rotate the starting tag so a crowded scene can't starve later IDs.
export function nativeRegions(tags, width, height, start) {
  const regions = [];
  let pixels = MAX_SIDE ** 2;
  for (let i = 0; i < tags.length && regions.length < REGION_LIMIT; i++) {
    const { family, id, corners } = tags[(start + i) % tags.length];
    if (!family || corners.length !== 4) continue;
    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);
    const left = Math.min(...xs), right = Math.max(...xs);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    const span = Math.max(right - left, bottom - top);
    if (!(span > 0) || left < 0 || top < 0 || right >= width || bottom >= height) continue;
    // Quantize to limit changes in the detector's scratch buffer sizes.
    const side = Math.ceil(Math.max(96, span * 1.6) / 32) * 32;
    if (side > MAX_SIDE) continue;
    const w = Math.min(side, width), h = Math.min(side, height);
    if (w * h > pixels) continue;
    const x = Math.max(0, Math.min(width - w, Math.round((left + right - w) / 2)));
    const y = Math.max(0, Math.min(height - h, Math.round((top + bottom - h) / 2)));
    regions.push({ x, y, width: w, height: h, family, id });
    pixels -= w * h;
  }
  return regions;
}
