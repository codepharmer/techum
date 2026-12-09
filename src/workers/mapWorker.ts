/// <reference lib="webworker" />
/** Downloads and unpacks a town map off the main thread, so the page never freezes while loading. */
import earcut from 'earcut';
import type { MapGeometry } from '../lib/mapData';

const MAP_MAGIC = 0x314d4354;
const GRID_CELL = 64;

function align(offset: number) { return (offset + 3) & ~3; }

function decode(buffer: ArrayBuffer): MapGeometry {
  const head = new Uint32Array(buffer, 0, 8);
  if (head[0] !== MAP_MAGIC) throw new Error('This map file is not in the expected format.');
  const [, homeCount, ringCount, vertexCount, roadCount, roadPoints] = head;
  let at = 32;
  const centres = new Int32Array(buffer, at, homeCount * 2); at += homeCount * 8;
  const homeRings = new Uint16Array(buffer, at, homeCount); at = align(at + homeCount * 2);
  const ringSizes = new Uint16Array(buffer, at, ringCount); at = align(at + ringCount * 2);
  const ringHoles = new Uint8Array(buffer, at, ringCount); at = align(at + ringCount);
  const steps = new Int16Array(buffer, at, vertexCount * 2); at = align(at + vertexCount * 4);
  const roadStarts = new Int32Array(buffer, at, roadCount * 2); at += roadCount * 8;
  const roadSizes = new Uint16Array(buffer, at, roadCount); at = align(at + roadCount * 2);
  const roadKinds = new Uint8Array(buffer, at, roadCount); at = align(at + roadCount);
  const roadSteps = new Int16Array(buffer, at, (roadPoints - roadCount) * 2);

  // Homes: absolute metre coordinates, bounding boxes and one ring list per home.
  const positions = new Float32Array(vertexCount * 2);
  const vertexHome = new Uint32Array(vertexCount);
  const ringStart = new Uint32Array(ringCount + 1);
  const homeRingStart = new Uint32Array(homeCount + 1);
  const box = new Float32Array(homeCount * 4);
  const centre = new Float32Array(homeCount * 2);
  let v = 0, r = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let h = 0; h < homeCount; h++) {
    const cx = centres[h * 2], cy = centres[h * 2 + 1];
    centre[h * 2] = cx / 10; centre[h * 2 + 1] = cy / 10;
    homeRingStart[h] = r;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < homeRings[h]; k++, r++) {
      ringStart[r] = v;
      let px = cx, py = cy;
      for (let j = 0; j < ringSizes[r]; j++, v++) {
        px += steps[v * 2]; py += steps[v * 2 + 1];
        const x = px / 10, y = py / 10;
        positions[v * 2] = x; positions[v * 2 + 1] = y; vertexHome[v] = h;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x0 === Infinity) { x0 = x1 = centre[h * 2]; y0 = y1 = centre[h * 2 + 1]; }
    box[h * 4] = x0; box[h * 4 + 1] = y0; box[h * 4 + 2] = x1; box[h * 4 + 3] = y1;
    if (x0 < minX) minX = x0; if (y0 < minY) minY = y0; if (x1 > maxX) maxX = x1; if (y1 > maxY) maxY = y1;
  }
  homeRingStart[homeCount] = r; ringStart[ringCount] = v;

  // Triangles for filling, edges for outlines. Most buildings are simple convex quads.
  const triangles = new Uint32Array((vertexCount + 2 * ringCount) * 3);
  const edges = new Uint32Array(vertexCount * 2);
  let t = 0, e = 0;
  for (let ring = 0; ring < ringCount;) {
    let end = ring + 1;
    while (end < ringCount && ringHoles[end]) end++;
    const first = ringStart[ring], last = ringStart[end];
    for (let k = ring; k < end; k++) {
      const a = ringStart[k], b = ringStart[k + 1];
      for (let i = a; i < b; i++) { edges[e++] = i; edges[e++] = i + 1 < b ? i + 1 : a; }
    }
    const n = last - first;
    if (end === ring + 1 && n === 3) {
      triangles[t++] = first; triangles[t++] = first + 1; triangles[t++] = first + 2;
    } else if (end === ring + 1 && n === 4 && convexQuad(positions, first)) {
      triangles[t++] = first; triangles[t++] = first + 1; triangles[t++] = first + 2;
      triangles[t++] = first; triangles[t++] = first + 2; triangles[t++] = first + 3;
    } else if (n >= 3) {
      const holes: number[] = [];
      for (let k = ring + 1; k < end; k++) holes.push(ringStart[k] - first);
      const ox = positions[first * 2], oy = positions[first * 2 + 1];
      const local = new Float64Array(n * 2);
      for (let i = 0; i < n; i++) {
        local[i * 2] = positions[(first + i) * 2] - ox; local[i * 2 + 1] = positions[(first + i) * 2 + 1] - oy;
      }
      const found = earcut(local, holes.length ? holes : undefined);
      for (let i = 0; i < found.length; i++) triangles[t++] = first + found[i];
    }
    ring = end;
  }

  // A coarse grid finds the home under the pointer without scanning every building.
  const cols = Math.max(1, Math.ceil((maxX - minX) / GRID_CELL) + 1);
  const rows = Math.max(1, Math.ceil((maxY - minY) / GRID_CELL) + 1);
  const counts = new Uint32Array(cols * rows + 1);
  const cellRange = (h: number) => [
    Math.floor((box[h * 4] - minX) / GRID_CELL), Math.floor((box[h * 4 + 1] - minY) / GRID_CELL),
    Math.floor((box[h * 4 + 2] - minX) / GRID_CELL), Math.floor((box[h * 4 + 3] - minY) / GRID_CELL),
  ];
  for (let h = 0; h < homeCount; h++) {
    const [a, b, c, d] = cellRange(h);
    for (let y = b; y <= d; y++) for (let x = a; x <= c; x++) counts[y * cols + x + 1]++;
  }
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
  const cellItems = new Uint32Array(counts[counts.length - 1]);
  const fill = counts.slice(0, -1);
  for (let h = 0; h < homeCount; h++) {
    const [a, b, c, d] = cellRange(h);
    for (let y = b; y <= d; y++) for (let x = a; x <= c; x++) cellItems[fill[y * cols + x]++] = h;
  }

  // Road segments, drawn as instanced quads: restricted paths first, then streets, then rail.
  const segCount = roadPoints - roadCount;
  const segments = new Float32Array(segCount * 4);
  const segKinds = new Float32Array(segCount);
  const order = [1, 0, 2];
  let s = 0;
  for (const kind of order) {
    let p = 0;
    for (let k = 0; k < roadCount; k++) {
      let x = roadStarts[k * 2], y = roadStarts[k * 2 + 1];
      const size = roadSizes[k];
      if (roadKinds[k] !== kind) { p += size - 1; continue; }
      for (let j = 1; j < size; j++, p++) {
        const nx = x + roadSteps[p * 2], ny = y + roadSteps[p * 2 + 1];
        segments[s * 4] = x / 10; segments[s * 4 + 1] = y / 10;
        segments[s * 4 + 2] = nx / 10; segments[s * 4 + 3] = ny / 10;
        segKinds[s++] = kind;
        x = nx; y = ny;
      }
    }
  }

  return {
    homeCount, positions, vertexHome, triangles: triangles.slice(0, t), edges: edges.slice(0, e),
    ringStart, homeRingStart, box, centre, segments: segments.subarray(0, s * 4), segKinds: segKinds.subarray(0, s),
    grid: { minX, minY, cell: GRID_CELL, cols, rows, starts: counts, items: cellItems },
  };
}

function convexQuad(p: Float32Array, first: number) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = first + i, b = first + ((i + 1) & 3), c = first + ((i + 2) & 3);
    const cross = (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[b * 2 + 1]) - (p[b * 2 + 1] - p[a * 2 + 1]) * (p[c * 2] - p[b * 2]);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

self.onmessage = async (event: MessageEvent<{ url: string }>) => {
  try {
    const response = await fetch(event.data.url);
    if (!response.ok) throw new Error(`The map could not load (${response.status}). Please try again.`);
    const geometry = decode(await response.arrayBuffer());
    const transfer = [geometry.positions, geometry.vertexHome, geometry.triangles, geometry.edges, geometry.ringStart,
      geometry.homeRingStart, geometry.box, geometry.centre, geometry.grid.starts, geometry.grid.items]
      .map((a) => a.buffer);
    // Road arrays are views; copy them into their own buffers so they transfer cleanly.
    geometry.segments = geometry.segments.slice();
    geometry.segKinds = geometry.segKinds.slice();
    transfer.push(geometry.segments.buffer, geometry.segKinds.buffer);
    (self as unknown as Worker).postMessage({ geometry }, transfer as ArrayBuffer[]);
  } catch (error) {
    (self as unknown as Worker).postMessage({ error: error instanceof Error ? error.message : 'The map could not load.' });
  }
};
