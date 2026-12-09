/** Shortest walks come from precomputed files or the server; sliders only compare the distances. */
import { HOME_COUNT, META, PLACES, type Cat, type Door, type Place } from '../data/city';
import type { NeedId } from '../data/needs';
import { api } from './api';

export type NearestResult = { meters: Float32Array; places: Int32Array };

const byKey = new Map<string, NearestResult>();
const byList = new WeakMap<Place[], NearestResult>();
const keyOfList = new WeakMap<Place[], string>();

function groupKey(places: Place[]) {
  let key = keyOfList.get(places);
  if (key === undefined) {
    key = places.map((p) => p.id).sort().join(',');
    keyOfList.set(places, key);
  }
  return key;
}

export function clearWalkCache() { byKey.clear(); byCat = null; }

function store(places: Place[], result: NearestResult) {
  if (byKey.size >= 40) byKey.delete(byKey.keys().next().value!);
  byKey.set(groupKey(places), result);
  byList.set(places, result);
}

/** The loaded result for exactly this list of counted places, if any. */
export function walksFor(places: Place[]): NearestResult | undefined {
  let result = byList.get(places);
  if (!result) {
    result = byKey.get(groupKey(places));
    if (result) byList.set(places, result);
  }
  return result;
}

const NONE: NearestResult = { meters: new Float32Array(0), places: new Int32Array(0) };

export function nearestFrom(door: Door, places: Place[]): { place: Place | null; meters: number } {
  const result = places.length ? walksFor(places) : NONE;
  const meters = result?.meters[door.index];
  const index = result?.places[door.index] ?? -1;
  return { place: index >= 0 ? PLACES[index] : null, meters: meters === undefined ? Infinity : meters };
}

let byCat: Map<string, Place[]> | null = null;
export function placesFor(need: NeedId): Place[] {
  if (!byCat) {
    byCat = new Map();
    for (const p of PLACES) {
      const list = byCat.get(p.cat);
      if (list) list.push(p); else byCat.set(p.cat, [p]);
    }
  }
  return byCat.get(need) ?? [];
}
export function placeCounts(p: Place, counted: Record<string, boolean>) {
  return counted[p.id] ?? counted[`cat:${p.cat}`] ?? p.guess;
}
export function countedPlaces(need: NeedId, counted: Record<string, boolean>): Place[] {
  return placesFor(need).filter((p) => placeCounts(p, counted));
}
export const minutes = (meters: number, speed: number) =>
  Number.isFinite(meters) ? Math.max(1, Math.ceil(meters / speed)) : Infinity;
const groupCache = new WeakMap<Place[], Place[][]>();
/** Places with the same name and address (a park's entrances) count as one choice. Cached per town. */
export function placeGroups(need: NeedId): Place[][] {
  const places = placesFor(need);
  let groups = groupCache.get(places);
  if (!groups) {
    const byName = new Map<string, Place[]>();
    for (const p of places) {
      const key = p.name + '|' + p.addr;
      const list = byName.get(key);
      if (list) list.push(p); else byName.set(key, [p]);
    }
    groups = [...byName.values()];
    groupCache.set(places, groups);
  }
  return groups;
}

// ---------- loading ----------

/** Walk files requested while the map is still downloading, so colours appear with the map. */
const early = new Map<string, Promise<ArrayBuffer>>();

/**
 * Start downloading each listed need's default walk file now. Only when nothing has been
 * changed from the defaults: edited lists are matched to files once the places have loaded.
 */
export function prefetchWalks(town: { walks?: Partial<Record<Cat, { all?: string; default?: string }>> },
  needs: NeedId[], counted: Record<string, boolean>, signal: AbortSignal) {
  if (Object.keys(counted).some((key) => !key.startsWith('cat:'))) return;
  for (const need of needs) {
    const files = town.walks?.[need as Cat];
    const override = counted[`cat:${need}`];
    const file = override === false ? undefined : override === true ? files?.all : files?.default ?? files?.all;
    if (!file || early.has(file)) continue;
    const request = fetch(`/data/${file}`, { signal }).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    });
    request.catch(() => early.delete(file));
    early.set(file, request);
  }
}

async function walkFile(file: string, signal: AbortSignal) {
  const started = early.get(file);
  early.delete(file);
  if (started) {
    try { return await started; } catch { /* fall through to a fresh request */ }
  }
  const r = await fetch(`/data/${file}`, { signal });
  if (!r.ok) throw new Error(`Walks could not load (${r.status}). Please try again.`);
  return r.arrayBuffer();
}

const WALK_MAGIC = 0x31574354;

function decodeWalks(buffer: ArrayBuffer): NearestResult {
  const [magic, count, , width] = new Uint32Array(buffer, 0, 4);
  if (magic !== WALK_MAGIC) throw new Error('Walk file is not in the expected format.');
  const raw = new Uint16Array(buffer, 16, count);
  const meters = new Float32Array(count);
  for (let i = 0; i < count; i++) meters[i] = raw[i] === 65535 ? Infinity : raw[i];
  const offset = (16 + count * 2 + 3) & ~3;
  const places = new Int32Array(count);
  if (width === 2) {
    const src = new Uint16Array(buffer, offset, count);
    for (let i = 0; i < count; i++) places[i] = src[i] === 65535 ? -1 : src[i];
  } else places.set(new Int32Array(buffer, offset, count));
  return { meters, places };
}

function fromApi(result: { meters: number[]; places: number[] }): NearestResult {
  return { meters: Float32Array.from(result.meters, (m) => (m < 0 ? Infinity : m)), places: Int32Array.from(result.places) };
}

/** A precomputed file covers each category's default list and its full list. */
function staticFile(need: NeedId, places: Place[]) {
  const files = META.walks?.[need as Cat];
  if (!files) return null;
  const all = placesFor(need);
  if (files.all && places.length === all.length) return files.all;
  if (files.default && places.every((p) => p.guess) && places.length === all.filter((p) => p.guess).length) return files.default;
  return null;
}

/** Load every missing group at once: static files from the CDN, the rest from the API in parallel. */
export async function loadWalks(groups: [NeedId, Place[]][], signal: AbortSignal, onLoaded: () => void) {
  const missing = groups.filter(([, places]) => places.length && !walksFor(places));
  const fromServer: [NeedId, Place[]][] = [];
  const jobs: Promise<void>[] = [];
  for (const [need, places] of missing) {
    const file = staticFile(need, places);
    if (!file) { fromServer.push([need, places]); continue; }
    jobs.push(walkFile(file, signal).then((buffer) => {
      const result = decodeWalks(buffer);
      if (result.meters.length < HOME_COUNT) throw new Error('Walk file does not match this map. Reload the page.');
      store(places, result);
      onLoaded();
    }));
  }
  // Large towns ask for one group per request so each response stays small.
  const batches = META.homes > 50_000 ? fromServer.map((g) => [g]) : fromServer.length ? [fromServer] : [];
  for (const batch of batches) {
    const body = { version: META.version, groups: Object.fromEntries(batch.map(([id, ps]) => [id, ps.map((p) => p.id)])) };
    jobs.push(api<{ groups: Record<string, { meters: number[]; places: number[] }> }>(`/api/towns/${META.id}/analysis`, {
      method: 'POST', body: JSON.stringify(body), signal,
    }).then((result) => {
      for (const [id, places] of batch) store(places, fromApi(result.groups[id]));
      onLoaded();
    }));
  }
  await Promise.all(jobs);
}
