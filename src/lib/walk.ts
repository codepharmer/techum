/** The server finds shortest walks; sliders only compare the returned distances. */
import { HOMES, PLACES, type Door, type Place } from '../data/city';
import type { NeedId } from '../data/needs';

export type NearestResult = { meters: number[]; places: number[] };
const cache = new Map<string, NearestResult>();
const groupKey = (places: Place[]) => places.map((p) => p.id).sort().join(',');

export function clearWalkCache() { cache.clear(); }
export function cacheWalks(places: Place[], result: NearestResult) {
  if (cache.size >= 30) cache.delete(cache.keys().next().value!);
  cache.set(groupKey(places), result);
}
export function placeCounts(p: Place, counted: Record<string, boolean>) {
  return counted[p.id] ?? counted[`cat:${p.cat}`] ?? p.guess;
}
export function placesFor(need: NeedId): Place[] { return PLACES.filter((p) => p.cat === need); }
export function countedPlaces(need: NeedId, counted: Record<string, boolean>): Place[] {
  return placesFor(need).filter((p) => placeCounts(p, counted));
}
export function distancesTo(places: Place[]): Float32Array {
  const result = cache.get(groupKey(places));
  return Float32Array.from(HOMES, (_, i) => {
    const meters = result?.meters[i];
    return meters === undefined || meters < 0 ? Infinity : meters;
  });
}
export function nearestFrom(door: Door, places: Place[]): { place: Place | null; meters: number } {
  const result = cache.get(groupKey(places));
  const meters = result?.meters[door.index] ?? -1;
  const index = result?.places[door.index] ?? -1;
  return { place: index >= 0 ? PLACES[index] : null, meters: meters < 0 ? Infinity : meters };
}
export const minutes = (meters: number, speed: number) =>
  Number.isFinite(meters) ? Math.max(1, Math.ceil(meters / speed)) : Infinity;
export function placeGroups(need: NeedId): Place[][] {
  const byName = new Map<string, Place[]>();
  for (const p of placesFor(need)) {
    const key = p.name + '|' + p.addr;
    byName.set(key, [...(byName.get(key) ?? []), p]);
  }
  return [...byName.values()];
}
