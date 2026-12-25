import codes from '../../native/triorb512.json' with { type: 'json' };
import { isTagId, validSize } from './triOrbPreferences.js';

const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const radius = 0.39;
const control = radius * (1 - 4 * (Math.SQRT2 - 1) / 3);

function edgeIndex(x, y, direction) {
  return (8 * y + x) * 4 + direction;
}

// Trace each boundary clockwise around the white cells, omitting shared edges.
function boundaries(code) {
  const white = (x, y) => x >= 1 && x <= 6 && y >= 1 && y <= 6 && code[(y - 1) * 6 + x - 1] === '1';
  const edges = [];
  function add(x, y, direction) {
    edges[edgeIndex(x, y, direction)] = { x, y, direction };
  }
  for (let y = 1; y <= 6; y++) {
    for (let x = 1; x <= 6; x++) {
      if (!white(x, y)) continue;
      if (!white(x, y - 1)) add(x, y, 0);
      if (!white(x + 1, y)) add(x + 1, y, 1);
      if (!white(x, y + 1)) add(x + 1, y + 1, 2);
      if (!white(x - 1, y)) add(x, y + 1, 3);
    }
  }
  return edges;
}

function offset(x, y, direction, distance) {
  const [dx, dy] = directions[direction];
  return `${+(x + dx * distance).toFixed(4)} ${+(y + dy * distance).toFixed(4)}`;
}

function contour(edges, start) {
  let edge = start;
  let path = '';
  do {
    edge.visited = true;
    const { direction } = edge;
    const [dx, dy] = directions[direction];
    const x = edge.x + dx;
    const y = edge.y + dy;
    const right = edges[edgeIndex(x, y, (direction + 1) % 4)];
    const left = edges[edgeIndex(x, y, (direction + 3) % 4)];
    edge = right ?? left ?? edges[edgeIndex(x, y, direction)];
    if (edge.direction === direction) continue;

    path += path ? 'L' : 'M';
    if (right && left) {
      // Diagonally touching cells must retain their exact measurement junction.
      path += `${x} ${y}`;
    } else {
      path += offset(x, y, direction, -radius);
      path += `C${offset(x, y, direction, -control)} ${offset(x, y, edge.direction, control)} ${offset(x, y, edge.direction, radius)}`;
    }
  } while (edge !== start);
  return path + 'Z';
}

// White payload inside a black 8 × 8 square. Use the even-odd fill rule for holes.
export function arcPath(id) {
  if (!isTagId(id)) throw new RangeError('Invalid TriOrb ID');
  const edges = boundaries(codes[id]);
  let path = '';
  for (const edge of edges) {
    if (edge && !edge.visited) path += contour(edges, edge);
  }
  return path;
}

export function arcSvg(id, sideMm) {
  if (!validSize(sideMm)) throw new RangeError('Invalid TriOrb side length');
  const sheet = sideMm * 10 / 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sheet}mm" height="${sheet}mm" viewBox="-1 -1 10 10">` +
    '<rect x="-1" y="-1" width="10" height="10" fill="white"/><rect width="8" height="8" fill="#000"/>' +
    `<path d="${arcPath(id)}" fill="white" fill-rule="evenodd"/></svg>`;
}
