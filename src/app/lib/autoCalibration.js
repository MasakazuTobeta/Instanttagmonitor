// The focal length is expressed in pixels for the current video track.
const REQUIRED = 10;
const MAX_VIEWS = 24;
const MIN_EDGE_PX = 48;
const MIN_PERSPECTIVE_PX = 5;
const MIN_VIEW_DEG = 3;
const MIN_SPAN_DEG = 18;
const DEG = Math.PI / 180;

const subtract = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const fieldOfView = (focal, span) => 2 * Math.atan(span / (2 * focal)) / DEG;
const changeAngle = 'タグを斜めから映してください';

function measure(corners, width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      !Array.isArray(corners) || corners.length !== 4 ||
      !corners.every(p => Array.isArray(p) && p.length === 2 &&
        p.every(Number.isFinite) && p[0] >= 0 && p[0] < width && p[1] >= 0 && p[1] < height)) {
    return { hint: 'タグの四隅を画面に収めてください' };
  }

  const center = [(width - 1) / 2, (height - 1) / 2];
  const [a, b, c, d] = corners.map(p => subtract(p, center));
  const edges = [subtract(b, a), subtract(c, b), subtract(d, c), subtract(a, d)];
  if (!edges.every((e, i) => cross(e, edges[(i + 1) % 4]) > 0)) {
    return { hint: 'タグの四隅を画面に収めてください' };
  }
  const sides = edges.map(e => Math.hypot(...e));
  if (Math.min(...sides) < MIN_EDGE_PX) return { hint: 'タグにもう少し近づいてください' };

  // Unit square homography with H[2,2] = 1. Solve the two perspective
  // coefficients from the fourth correspondence, then form its first two columns.
  const bc = subtract(b, c);
  const dc = subtract(d, c);
  const delta = subtract(subtract(c, d), subtract(b, a));
  const g = cross(delta, dc) / cross(bc, dc);
  const h = cross(bc, delta) / cross(bc, dc);
  const gradient = Math.hypot(g, h) / (1 + (g + h) / 2);
  if (gradient * Math.max(...sides) < MIN_PERSPECTIVE_PX) return { hint: changeAngle };

  const u = [b[0] * (1 + g) - a[0], b[1] * (1 + g) - a[1]];
  const v = [d[0] * (1 + h) - a[0], d[1] * (1 + h) - a[1]];
  // [u, f*g] and [v, f*h] are orthogonal and have equal length. Solve
  // both constraints for f² and discard views where the constraints disagree.
  const lhs = [2 * g * h, g * g - h * h];
  const rhs = [-2 * dot(u, v), dot(v, v) - dot(u, u)];
  const squared = dot(lhs, rhs) / dot(lhs, lhs);
  const focal = Math.sqrt(squared);
  const fov = fieldOfView(focal, Math.max(width, height));
  if (!(fov >= 10 && fov <= 150) ||
      Math.abs(cross(lhs, rhs)) > 0.2 * dot(lhs, rhs)) {
    return { hint: '動きをゆっくりにしてタグを大きく映してください' };
  }

  const n = [focal * (u[1] * h - g * v[1]), focal * (g * v[0] - u[0] * h), cross(u, v)];
  const length = Math.hypot(...n);
  const normal = n.map(x => x / length);
  if (normal[2] > Math.cos(18 * DEG)) return { hint: changeAngle };
  if (normal[2] < Math.cos(70 * DEG)) return { hint: '少し正面に戻してください' };
  return { normal, logFocal: Math.log(focal) };
}

function differsBy(a, b, degrees) {
  const [x, y, z] = a.normal;
  return x * b.normal[0] + y * b.normal[1] + z * b.normal[2] < Math.cos(degrees * DEG);
}

function median(views) {
  const values = views.map(view => view.logFocal).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[values.length - 1 - mid]) / 2;
}

export function createCalibration() {
  const views = [];
  let count = 0;
  let fovDeg = null;
  const status = hint => ({ count, required: REQUIRED, hint, fovDeg });

  return {
    observe(corners, width, height) {
      if (fovDeg !== null) return status('画角を推定しました');
      const view = measure(corners, width, height);
      if (view.hint) return status(view.hint);

      // Only the plane normal indicates a new tilt. Moving closer or rolling
      // the marker within its own plane must not fill the sample window.
      const duplicate = views.findIndex(other => !differsBy(view, other, MIN_VIEW_DEG));
      if (duplicate >= 0) return status('別の方向からタグを映してください');
      views.push(view);
      if (views.length > MAX_VIEWS) views.shift();

      // A log scale gives the same relative tolerance across camera lenses.
      const center = median(views);
      const inliers = views.filter(v => Math.abs(v.logFocal - center) <= Math.log(1.08));
      count = Math.min(inliers.length, REQUIRED - 1);
      if (inliers.length < REQUIRED || inliers.length < 0.6 * views.length) {
        return status('上下左右に少しずつ撮影角度を変えてください');
      }
      const spread = inliers.some(a => inliers.some(b => differsBy(a, b, MIN_SPAN_DEG)));
      if (!spread) return status('もう少し大きく角度を変えてください');

      count = REQUIRED;
      fovDeg = fieldOfView(Math.exp(median(inliers)), Math.max(width, height));
      return status('画角を推定しました');
    },
  };
}
