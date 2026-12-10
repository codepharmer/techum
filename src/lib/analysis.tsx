import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HOME_COUNT, PLACES, GEO, ERUV, insideEruv, type Place } from '../data/city';
import { NEEDS, SPEED, MAX_MINUTES, type NeedId, type NeedSetting, type Pace } from '../data/needs';
import { useStore } from '../state/store';
import { countedPlaces, loadWalks, nearestFrom, walksFor, type NearestResult } from './walk';
import { ApiError } from './api';

export type Stay = { place: Place; misses: number; shulMin: number; total: number };

/** Home colours: 0 misses two or more, 1 misses one, 2 fits, 3 nothing to compare yet. */
export const STATUS = { none: 0, near: 1, fit: 2, neutral: 3 } as const;

export type Analysis = {
  speed: number;
  needs: NeedSetting[];
  /** Places that count, per walk need. */
  counted: Map<NeedId, Place[]>;
  /** Number of needs each home misses. 255 when no needs are set. */
  misses: Uint8Array;
  /** Index into needs of a home's first miss, or -1. */
  firstMiss: Int8Array;
  status: Uint8Array;
  fit: number;
  near: number;
  /** The one change that helps most: a longer walk for one need, a faster pace, or ticking places. */
  suggestion: Suggestion | null;
  /** Centres of the areas with the most matching homes (fits, or near misses when nothing fits). */
  hotspots: { x: number; y: number; count: number }[];
  stays: Stay[];
  /** Walks are still loading for at least one need; results shown may be from before the change. */
  pending: boolean;
  error: string;
  retry: () => void;
};

export type Suggestion =
  | { kind: 'minutes'; need: NeedId; min: number; gain: number }
  | { kind: 'pace'; pace: Pace; gain: number }
  | { kind: 'pick'; need: NeedId };

const Ctx = createContext<Analysis | null>(null);
const NO_STAYS: Stay[] = [];

/** Each home's 400 m draw tile, reused to find where matches cluster. */
let tileCache: { key: unknown; tile: Uint32Array } | null = null;
function homeTiles() {
  if (tileCache?.key !== GEO) {
    const t = GEO.tiles, tile = new Uint32Array(HOME_COUNT);
    for (let i = 0; i < HOME_COUNT; i++) {
      const c = Math.min(t.cols - 1, Math.max(0, Math.floor((GEO.centre[i * 2] - t.minX) / t.size)));
      const r = Math.min(t.rows - 1, Math.max(0, Math.floor((GEO.centre[i * 2 + 1] - t.minY) / t.size)));
      tile[i] = r * t.cols + c;
    }
    tileCache = { key: GEO, tile };
  }
  return tileCache.tile;
}

let eruvCache: { key: unknown; inside: Uint8Array } | null = null;
function homesInEruv() {
  if (eruvCache?.key !== GEO) {
    const inside = new Uint8Array(HOME_COUNT);
    if (ERUV.length) for (let i = 0; i < HOME_COUNT; i++) inside[i] = insideEruv(GEO.centre[i * 2], GEO.centre[i * 2 + 1]) ? 1 : 0;
    eruvCache = { key: GEO, inside };
  }
  return eruvCache.inside;
}

export function AnalysisProvider({ children }: { children: ReactNode }) {
  const mode = useStore((s) => s.mode);
  const pace = useStore((s) => s.pace);
  const needs = useStore((s) => s.needs[s.mode]);
  const counted = useStore((s) => s.counted);
  const speed = SPEED[pace];
  const needKey = needs.map((n) => n.id).join(',');

  const countedMap = useMemo(() => {
    const m = new Map<NeedId, Place[]>();
    for (const n of needs) if (!NEEDS[n.id].area) m.set(n.id, countedPlaces(n.id, counted));
    return m;
  }, [needKey, counted]); // Only which needs are listed matters here, not their minutes.

  const [loaded, setLoaded] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [needsReload, setNeedsReload] = useState(false);
  // The last good result per need keeps the map coloured while a changed list loads.
  const stale = useRef(new Map<NeedId, NearestResult>());

  useEffect(() => {
    const groups = [...countedMap];
    if (groups.every(([, places]) => !places.length || walksFor(places))) { setPending(false); return; }
    const controller = new AbortController();
    setPending(true); setError('');
    loadWalks(groups, controller.signal, () => { if (!controller.signal.aborted) setLoaded((n) => n + 1); })
      .then(() => { if (!controller.signal.aborted) setPending(false); })
      .catch((e: Error) => {
        if (controller.signal.aborted) return;
        setPending(false);
        setError(e.message);
        setNeedsReload(e instanceof ApiError && e.status === 409);
      });
    return () => controller.abort();
  }, [countedMap, attempt]);

  const value = useMemo<Analysis>(() => {
    const N = HOME_COUNT;
    const misses = new Uint8Array(N);
    const firstMiss = new Int8Array(N).fill(-1);
    const status = new Uint8Array(N);
    // Per need: 0 compare walk, 1 never met (nothing counted), 2 eruv, 3 skipped (loading, or no eruv map).
    const kinds = new Uint8Array(needs.length);
    const arrays: (Float32Array | null)[] = [];
    const limits = needs.map((n) => n.min * speed);
    let waiting = false;
    needs.forEach((n, k) => {
      arrays.push(null);
      // Without a sourced eruv map the requirement can't be checked, so it never hides a home.
      if (NEEDS[n.id].area) { kinds[k] = ERUV.length ? 2 : 3; return; }
      const places = countedMap.get(n.id) ?? [];
      if (!places.length) { kinds[k] = 1; return; }
      const fresh = walksFor(places);
      if (fresh) stale.current.set(n.id, fresh);
      const result = fresh ?? stale.current.get(n.id);
      if (result) arrays[k] = result.meters; else { kinds[k] = 3; waiting = true; }
    });
    const eruv = ERUV.length && needs.some((n) => NEEDS[n.id].area) ? homesInEruv() : null;
    const known = needs.length > 0 && Array.prototype.some.call(kinds, (kind: number) => kind !== 3);
    // For homes that miss only one walk: how many minutes that walk needs (histogram per need).
    const SPAN = MAX_MINUTES + 1;
    const needed = new Uint32Array(needs.length * SPAN);
    const tiles = homeTiles();
    const tileCount = GEO.tiles.cols * GEO.tiles.rows;
    const fitSum = new Float64Array(tileCount * 3), nearSum = new Float64Array(tileCount * 3);
    let fit = 0, near = 0;

    // One pass over every home: this runs on each slider step, so it stays branch-light.
    for (let b = 0; b < N; b++) {
      if (!known) { misses[b] = 255; status[b] = STATUS.neutral; continue; }
      let m = 0, first = -1;
      for (let k = 0; k < kinds.length; k++) {
        const kind = kinds[k];
        if (kind === 3) continue;
        const ok = kind === 0 ? arrays[k]![b] <= limits[k] : kind === 2 ? eruv![b] === 1 : false;
        if (!ok) { if (m === 0) first = k; m++; }
      }
      misses[b] = m;
      firstMiss[b] = first;
      const t = tiles[b] * 3;
      if (m === 0) {
        fit++; status[b] = STATUS.fit;
        fitSum[t] += GEO.centre[b * 2]; fitSum[t + 1] += GEO.centre[b * 2 + 1]; fitSum[t + 2]++;
      } else if (m === 1) {
        near++; status[b] = STATUS.near;
        nearSum[t] += GEO.centre[b * 2]; nearSum[t + 1] += GEO.centre[b * 2 + 1]; nearSum[t + 2]++;
        if (kinds[first] === 0) {
          const minutes = Math.max(1, Math.ceil(arrays[first]![b] / speed));
          if (minutes <= MAX_MINUTES) needed[first * SPAN + minutes]++;
        }
      } else status[b] = STATUS.none;
    }

    // The change that helps most. A list with nothing ticked comes first: it explains every miss.
    let suggestion: Suggestion | null = null;
    const empty = needs.findIndex((_, k) => kinds[k] === 1);
    if (known && empty >= 0) suggestion = { kind: 'pick', need: needs[empty].id };
    else if (known) {
      const target = fit === 0 ? 1 : Math.max(20, Math.ceil(fit * 0.15));
      let bestScore = 0;
      needs.forEach((n, k) => {
        if (kinds[k] !== 0 || n.min >= MAX_MINUTES) return;
        for (const step of [n.min < 10 ? 2 : 3, 5, 10]) {
          const min = Math.min(MAX_MINUTES, n.min + step);
          let gain = 0;
          for (let x = n.min + 1; x <= min; x++) gain += needed[k * SPAN + x];
          const score = gain / (min - n.min);
          if (gain >= target && score > bestScore) { bestScore = score; suggestion = { kind: 'minutes', need: n.id, min, gain }; }
        }
      });
      // Nothing fits at a slow pace: say how many fit at a normal adult pace.
      if (fit === 0 && pace !== 'me') {
        const fast = SPEED.me;
        let gain = 0;
        for (let b = 0; b < N; b++) {
          let ok = true;
          for (let k = 0; k < kinds.length && ok; k++) {
            const kind = kinds[k];
            if (kind === 0) ok = arrays[k]![b] <= needs[k].min * fast;
            else if (kind === 2) ok = eruv![b] === 1;
            else if (kind === 1) ok = false;
          }
          if (ok) gain++;
        }
        const current = suggestion as Suggestion | null;
        if (gain > 0 && (!current || current.kind !== 'minutes' || gain > current.gain)) suggestion = { kind: 'pace', pace: 'me', gain };
      }
    }

    // Up to five well-separated areas where the most homes fit (or nearly fit, when none do).
    const sums = fit > 0 ? fitSum : nearSum;
    const order = Array.from({ length: tileCount }, (_, i) => i).filter((i) => sums[i * 3 + 2] > 0)
      .sort((a, b) => sums[b * 3 + 2] - sums[a * 3 + 2]);
    const hotspots: Analysis['hotspots'] = [];
    const picked: number[] = [];
    const cols = GEO.tiles.cols;
    for (const i of order) {
      if (hotspots.length >= 5) break;
      if (picked.some((j) => Math.max(Math.abs((j % cols) - (i % cols)), Math.abs(Math.floor(j / cols) - Math.floor(i / cols))) < 3)) continue;
      picked.push(i);
      const count = sums[i * 3 + 2];
      hotspots.push({ x: sums[i * 3] / count, y: sums[i * 3 + 1] / count, count });
    }

    let stays = NO_STAYS;
    if (mode === 'stay') {
      stays = [];
      for (const p of PLACES) {
        if (p.cat !== 'hotel') continue;
        let m = 0, total = 0, shulMin = Infinity;
        for (const n of needs) {
          if (NEEDS[n.id].area) { if (ERUV.length && !insideEruv(p.x, p.y)) m++; continue; }
          const { meters } = nearestFrom(p.door, countedMap.get(n.id) ?? []);
          const min = meters / speed;
          if (n.id === 'shul') shulMin = min;
          total += Number.isFinite(min) ? min : 99;
          if (!(meters <= n.min * speed)) m++;
        }
        stays.push({ place: p, misses: m, shulMin, total });
      }
      stays.sort((a, b) => a.misses - b.misses || a.total - b.total);
    }

    return {
      speed, needs, counted: countedMap, misses, firstMiss, status, fit, near, suggestion, hotspots, stays,
      pending: pending || waiting, error,
      retry: () => (needsReload ? location.reload() : setAttempt((n) => n + 1)),
    };
  }, [needs, countedMap, speed, pace, mode, loaded, pending, error, needsReload]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAnalysis() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAnalysis outside AnalysisProvider');
  return v;
}
