/** The loaded town, replaced atomically before its UI is mounted. Coordinates are metres. */
import { uuidAt, type MapGeometry } from '../lib/mapData';

export type Point = [number, number];
export type Door = { index: number; key: string };
export type Cat = 'shul' | 'mikvah' | 'grocery' | 'food' | 'school' | 'bakery' | 'park'
  | 'pharmacy' | 'bus' | 'train' | 'library' | 'urgent' | 'hotel';
export type Building = {
  id: number; sourceId: string;
  x: number; y: number; w: number; h: number; cx: number; cy: number;
  door: Door; addr: string; inEruv: boolean | null;
};
export type Place = {
  id: string; cat: Cat; name: string; guess: boolean; door: Door;
  x: number; y: number; addr: string; phone?: string; web?: string; kind?: string; inView: boolean;
};
/** Street name, anchor x/y, angle in degrees, and the street's total length. */
export type Label = [string, number, number, number, number];
export type Town = {
  id: string; name: string; bbox: number[]; release: string; importedAt: string;
  version: string; homes: number; places: number;
  mapUrl: string; placesUrl: string; homesUrl: string;
  walks?: Partial<Record<Cat, { all?: string; default?: string }>>;
  eruv: { status: 'unknown' | 'sourced'; source: string | null };
};
/** Places as stored: doors are rebuilt from position, and default flags are left out. */
type StoredPlace = Omit<Place, 'door' | 'guess' | 'inView'> & { guess?: boolean; inView?: boolean };
export type PlacesFile = {
  meta: Town; world: { w: number; h: number }; places: StoredPlace[]; eruv: Point[]; labels: Label[]; homes: number;
};

export let WORLD = { w: 2200, h: 1500 };
export let GEO: MapGeometry;
export let HOME_COUNT = 0;
export let PLACES: Place[] = [];
export let LABELS: Label[] = [];
export let ERUV: Point[] = [];
export let PLACE_BY_ID = new Map<string, Place>();
export let TOWNS: string[] = [];
export let TOWN_LIST: Town[] = [];
export let META: Town;

let homeIds: Uint8Array | null = null;
// Addresses stay one string with line offsets; single addresses are sliced out when shown.
let addrText = '';
let addrStarts: Uint32Array = new Uint32Array(1);
let addrLower: string | null = null;
let homeIndex: Map<string, number> | null = null;
let attributesReady: Promise<void> = Promise.resolve();
let resolveAttributes = () => {};
let attributesVersion = 0;
const attributeListeners = new Set<() => void>();
const notifyAttributes = () => { attributesVersion++; attributeListeners.forEach((fn) => fn()); };
/** For useSyncExternalStore: re-render when addresses and IDs arrive. */
export const subscribeAttributes = (fn: () => void) => { attributeListeners.add(fn); return () => { attributeListeners.delete(fn); }; };
export const getAttributesVersion = () => attributesVersion;

export function setTowns(towns: Town[]) {
  TOWN_LIST = towns;
  TOWNS = towns.map((t) => t.name);
}

export function loadCity(file: PlacesFile, geometry: MapGeometry) {
  META = { ...file.meta, ...TOWN_LIST.find((t) => t.id === file.meta.id) };
  WORLD = file.world;
  GEO = geometry;
  HOME_COUNT = geometry.homeCount;
  // A place's origin index follows every home, in file order; its API key is its ID.
  // Filled in place (no copies), so a borough's 27,000 places add no extra garbage to collect.
  PLACES = file.places as Place[];
  file.places.forEach((p, i) => Object.assign(p, {
    guess: p.guess ?? false, inView: p.inView ?? true, door: { index: geometry.homeCount + i, key: `p:${p.id}` },
  }));
  LABELS = file.labels;
  ERUV = file.eruv;
  PLACE_BY_ID = new Map(PLACES.map((p) => [p.id, p]));
  homeIds = null; addrText = ''; addrStarts = new Uint32Array(1); addrLower = null; homeIndex = null;
  attributesReady = new Promise((resolve) => { resolveAttributes = resolve; });
  notifyAttributes();
}

/** IDs and addresses arrive just after the map; everything that needs them awaits this. */
export function setHomeAttributes(ids: Uint8Array, text: string, starts: Uint32Array) {
  homeIds = ids; addrText = text; addrStarts = starts; addrLower = null;
  resolveAttributes();
  notifyAttributes();
}
export const homeAttributesReady = () => attributesReady;
export const homeAttributesLoaded = () => homeIds !== null;

export function homeSourceId(i: number) { return homeIds ? uuidAt(homeIds, i) : ''; }
export function homeAddress(i: number) {
  return (i + 1 < addrStarts.length && addrText.slice(addrStarts[i], addrStarts[i + 1] - 1)) || 'Building';
}

/** Homes whose address contains `query` (lower case), searching one string instead of every home. */
export function searchAddresses(query: string, limit: number): number[] {
  if (!query || addrStarts.length < 2) return [];
  if (addrLower === null) {
    addrLower = addrText.toLowerCase();
    // Rare characters change length when lower-cased; offsets must still line up.
    if (addrLower.length !== addrText.length) addrLower = addrText.replace(/[^\n]/g, (c) => (c.toLowerCase().length === 1 ? c.toLowerCase() : c));
  }
  const found: number[] = [];
  let at = addrLower.indexOf(query);
  while (at >= 0 && found.length < limit) {
    let lo = 0, hi = addrStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (addrStarts[mid] <= at) lo = mid; else hi = mid - 1; }
    found.push(lo);
    at = addrLower.indexOf(query, addrStarts[lo + 1]);
  }
  return found;
}

/** Find a home by its stable source ID (needs the attributes file). */
export function homeIndexOf(sourceId: string): number | undefined {
  if (!homeIds) return undefined;
  if (!homeIndex) {
    homeIndex = new Map();
    for (let i = 0; i < HOME_COUNT; i++) homeIndex.set(uuidAt(homeIds, i), i);
  }
  return homeIndex.get(sourceId);
}

/** Stable key the API uses for a route origin or destination. */
export function originKey(index: number) {
  return index < HOME_COUNT ? `h:${homeSourceId(index)}` : PLACES[index - HOME_COUNT]?.door.key ?? '';
}

export function home(i: number): Building {
  const b = GEO.box;
  const x = b[i * 4], y = b[i * 4 + 1];
  const cx = GEO.centre[i * 2], cy = GEO.centre[i * 2 + 1];
  return {
    id: i, sourceId: homeSourceId(i), x, y, w: b[i * 4 + 2] - x, h: b[i * 4 + 3] - y, cx, cy,
    door: { index: i, key: homeIds ? `h:${homeSourceId(i)}` : '' },
    addr: homeAddress(i), inEruv: insideEruv(cx, cy),
  };
}

/** The real footprint as an SVG path, for the hover and selection outlines. */
export function homePath(i: number) {
  const { positions: p, ringStart, homeRingStart } = GEO;
  let d = '';
  for (let r = homeRingStart[i]; r < homeRingStart[i + 1]; r++) {
    for (let v = ringStart[r]; v < ringStart[r + 1]; v++) {
      d += `${v === ringStart[r] ? 'M' : 'L'}${p[v * 2].toFixed(1)},${p[v * 2 + 1].toFixed(1)}`;
    }
    d += 'Z';
  }
  return d;
}

/** True when this town has a sourced eruv boundary. No town has one yet. */
export const eruvMapped = () => ERUV.length > 0;
export const townHasEruv = (name: string) => TOWN_LIST.find((t) => t.name === name)?.eruv?.status === 'sourced';

export function insideEruv(x: number, y: number): boolean | null {
  if (!ERUV.length) return null;
  let inside = false;
  for (let i = 0, j = ERUV.length - 1; i < ERUV.length; j = i++) {
    const [xi, yi] = ERUV[i], [xj, yj] = ERUV[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
