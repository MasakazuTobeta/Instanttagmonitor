import TriOrb_Arc_5x5 from '../../native/triorb5.json' with { type: 'json' };
import TriOrb512 from '../../native/triorb512.json' with { type: 'json' };
import TriOrb_Arc_7x7 from '../../native/triorb7.json' with { type: 'json' };
import { arcFamilies, isTagId, validSize } from './triOrbPreferences.js';

const codes = { TriOrb_Arc_5x5, TriOrb512, TriOrb_Arc_7x7 };

const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const radius = 0.39;
const control = radius * (1 - 4 * (Math.SQRT2 - 1) / 3);

const stride = Math.max(...Object.values(arcFamilies).map(family => family.side)) + 2;

function edgeIndex(x, y, direction) {
  return (stride * y + x) * 4 + direction;
}

// Trace each boundary clockwise around the white cells, omitting shared edges.
function boundaries(code, side) {
  const white = (x, y) => x >= 1 && x <= side && y >= 1 && y <= side && code[(y - 1) * side + x - 1] === '1';
  const edges = [];
  function add(x, y, direction) {
    edges[edgeIndex(x, y, direction)] = { x, y, direction };
  }
  for (let y = 1; y <= side; y++) {
    for (let x = 1; x <= side; x++) {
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

// White payload inside a black border. Use the even-odd fill rule for holes.
export function arcPath(id, family = 'TriOrb512') {
  if (!isTagId(id, family)) throw new RangeError('Invalid TriOrb ID');
  const edges = boundaries(codes[family][id], arcFamilies[family].side);
  let path = '';
  for (const edge of edges) {
    if (edge && !edge.visited) path += contour(edges, edge);
  }
  return path;
}

export function arcSvg(id, sideMm, family = 'TriOrb512') {
  if (!validSize(sideMm)) throw new RangeError('Invalid TriOrb side length');
  const path = arcPath(id, family);
  const grid = arcFamilies[family].side + 2;
  const extent = grid + 2;
  const sheet = sideMm * extent / grid;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sheet}mm" height="${sheet}mm" viewBox="-1 -1 ${extent} ${extent}">` +
    `<rect x="-1" y="-1" width="${extent}" height="${extent}" fill="white"/><rect width="${grid}" height="${grid}" fill="#000"/>` +
    `<path d="${path}" fill="white" fill-rule="evenodd"/></svg>`;
}
