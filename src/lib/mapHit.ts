/** Find the home under a point using the worker-built grid, so hover never scans every building. */
import { GEO } from '../data/city';

function insideHome(h: number, x: number, y: number) {
  const { positions: p, ringStart, homeRingStart } = GEO;
  let inside = false;
  for (let r = homeRingStart[h]; r < homeRingStart[h + 1]; r++) {
    const a = ringStart[r], b = ringStart[r + 1];
    for (let i = a, j = b - 1; i < b; j = i++) {
      const xi = p[i * 2], yi = p[i * 2 + 1], xj = p[j * 2], yj = p[j * 2 + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** The home whose footprint contains the point, else the nearest box within `tol` metres. */
export function hitHome(x: number, y: number, tol: number): number | null {
  const g = GEO?.grid;
  if (!g) return null;
  const c0 = Math.max(0, Math.floor((x - tol - g.minX) / g.cell)), c1 = Math.min(g.cols - 1, Math.floor((x + tol - g.minX) / g.cell));
  const r0 = Math.max(0, Math.floor((y - tol - g.minY) / g.cell)), r1 = Math.min(g.rows - 1, Math.floor((y + tol - g.minY) / g.cell));
  const box = GEO.box;
  let best: number | null = null, bestD = Infinity, bestArea = Infinity;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cell = r * g.cols + c;
      for (let i = g.starts[cell]; i < g.starts[cell + 1]; i++) {
        const h = g.items[i];
        const x0 = box[h * 4], y0 = box[h * 4 + 1], x1 = box[h * 4 + 2], y1 = box[h * 4 + 3];
        let d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
        if (d > tol) continue;
        if (d === 0 && insideHome(h, x, y)) d = -1;
        const area = (x1 - x0) * (y1 - y0);
        if (d < bestD || (d === bestD && area < bestArea)) { best = h; bestD = d; bestArea = area; }
      }
    }
  }
  return best;
}
