/** Map geometry prepared in a worker: typed arrays ready for the GPU and for fast pointer lookups. */
export type MapGeometry = {
  homeCount: number;
  /** Home outline vertices in metres (x, y pairs). */
  positions: Float32Array;
  /** Which home each vertex belongs to, used to colour it by status. */
  vertexHome: Uint32Array;
  triangles: Uint32Array;
  edges: Uint32Array;
  ringStart: Uint32Array;
  homeRingStart: Uint32Array;
  /** Per home: x0, y0, x1, y1. */
  box: Float32Array;
  /** Per home: a point inside the footprint. */
  centre: Float32Array;
  /** Road segments x0, y0, x1, y1 and their kind (0 street, 1 restricted, 2 rail). */
  segments: Float32Array;
  segKinds: Float32Array;
  grid: { minX: number; minY: number; cell: number; cols: number; rows: number; starts: Uint32Array; items: Uint32Array };
  /** Draw ranges per tile: triangles and edges in index units, segments per kind (3 × tiles) in instances. */
  tiles: { minX: number; minY: number; size: number; cols: number; rows: number; tri: Uint32Array; edge: Uint32Array; seg: Uint32Array };
};

export function loadGeometry(url: string, signal: AbortSignal): Promise<MapGeometry> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/mapWorker.ts', import.meta.url), { type: 'module' });
    const stop = () => { worker.terminate(); reject(new DOMException('Aborted', 'AbortError')); };
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = (event: MessageEvent<{ geometry?: MapGeometry; error?: string }>) => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      if (event.data.geometry) resolve(event.data.geometry);
      else reject(new Error(event.data.error ?? 'The map could not load.'));
    };
    worker.onerror = () => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      reject(new Error('The map could not load. Please try again.'));
    };
    worker.postMessage({ url: new URL(url, location.href).href });
  });
}

const HOMES_MAGIC = 0x31484354;

/** Building IDs (stable across imports) and addresses, loaded after the map is on screen. */
export async function loadHomeAttributes(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Addresses could not load (${response.status}).`);
  const buffer = await response.arrayBuffer();
  const [magic, count, idBytes, textBytes] = new Uint32Array(buffer, 0, 4);
  if (magic !== HOMES_MAGIC) throw new Error('Address file is not in the expected format.');
  const ids = new Uint8Array(buffer, 16, idBytes);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 16 + idBytes, textBytes));
  // Line starts, plus one past the end, so address i is text.slice(starts[i], starts[i + 1] - 1).
  const starts = new Uint32Array(count + 1);
  for (let i = 0, k = 1; i < text.length && k < count; i++) if (text.charCodeAt(i) === 10) starts[k++] = i + 1;
  starts[count] = text.length + 1;
  return { ids, text, starts };
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
export function uuidAt(ids: Uint8Array, index: number) {
  const o = index * 16;
  let s = '';
  for (let i = 0; i < 16; i++) {
    s += HEX[ids[o + i]];
    if (i === 3 || i === 5 || i === 7 || i === 9) s += '-';
  }
  return s;
}
