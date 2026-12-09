/** A single loaded town, replaced atomically before its UI is mounted. Coordinates are metres. */
export type Point = [number, number];
export type Door = { index: number; key: string };
export type Cat = 'shul' | 'mikvah' | 'grocery' | 'food' | 'school' | 'bakery' | 'park'
  | 'pharmacy' | 'bus' | 'train' | 'library' | 'urgent' | 'hotel';
export type Building = {
  id: number; sourceId: string;
  x: number; y: number; w: number; h: number; cx: number; cy: number;
  door: Door; addr: string; inEruv: boolean | null; d: string;
  classification: string;
};
export type Place = {
  id: string; cat: Cat; name: string; guess: boolean; door: Door;
  x: number; y: number; addr: string; phone?: string; web?: string; kind?: string; inView: boolean;
};
export type Road = { id: string; name: string; points: Point[]; kind: string; walkable: boolean };
export type Town = {
  id: string; name: string; bbox: number[]; release: string; importedAt: string;
  version: string; dataUrl: string; homes: number; places: number;
  eruv: { status: 'unknown' | 'sourced'; source: string | null };
};
export type City = {
  meta: Town; world: { w: number; h: number }; homes: Building[];
  places: Place[]; roads: Road[]; eruv: Point[];
};

export let WORLD = { w: 2200, h: 1500 };
export let HOMES: Building[] = [];
export let PLACES: Place[] = [];
export let ROADS: Road[] = [];
export let ERUV: Point[] = [];
export let PLACE_BY_ID = new Map<string, Place>();
export let HOME_BY_ID = new Map<string, Building>();
export let TOWNS: string[] = [];
export let TOWN_LIST: Town[] = [];
export let META: Town;

export function setTowns(towns: Town[]) {
  TOWN_LIST = towns;
  TOWNS = towns.map((t) => t.name);
}
export function loadCity(city: City) {
  META = city.meta;
  WORLD = city.world;
  HOMES = city.homes;
  PLACES = city.places;
  ROADS = city.roads;
  ERUV = city.eruv;
  PLACE_BY_ID = new Map(PLACES.map((p) => [p.id, p]));
  HOME_BY_ID = new Map(HOMES.map((h) => [h.sourceId, h]));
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
