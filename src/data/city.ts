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
export type PlacesFile = {
  meta: Town; world: { w: number; h: number }; places: Place[]; eruv: Point[]; labels: Label[]; homes: number;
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
let homeAddr: string[] = [];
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
  PLACES = file.places;
  LABELS = file.labels;
  ERUV = file.eruv;
  PLACE_BY_ID = new Map(PLACES.map((p) => [p.id, p]));
  homeIds = null; homeAddr = []; homeIndex = null;
  attributesReady = new Promise((resolve) => { resolveAttributes = resolve; });
  notifyAttributes();
}

/** IDs and addresses arrive just after the map; everything that needs them awaits this. */
export function setHomeAttributes(ids: Uint8Array, addr: string[]) {
  homeIds = ids; homeAddr = addr;
  resolveAttributes();
  notifyAttributes();
}
export const homeAttributesReady = () => attributesReady;
export const homeAttributesLoaded = () => homeIds !== null;

export function homeSourceId(i: number) { return homeIds ? uuidAt(homeIds, i) : ''; }
export function homeAddress(i: number) { return homeAddr[i] || 'Building'; }
export function homeAddresses() { return homeAddr; }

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

export function insideEruv(x: number, y: number): boolean | null {
  if (!ERUV.length) return null;
  let inside = false;
  for (let i = 0, j = ERUV.length - 1; i < ERUV.length; j = i++) {
    const [xi, yi] = ERUV[i], [xj, yj] = ERUV[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
