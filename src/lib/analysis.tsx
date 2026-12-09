import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HOME_COUNT, PLACES, GEO, ERUV, insideEruv, type Place } from '../data/city';
import { NEEDS, SPEED, MAX_MINUTES, type NeedId, type NeedSetting } from '../data/needs';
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
  suggestion: { need: NeedId; min: number; gain: number } | null;
  stays: Stay[];
  /** Walks are still loading for at least one need; results shown may be from before the change. */
  pending: boolean;
  error: string;
  retry: () => void;
};

const Ctx = createContext<Analysis | null>(null);
const NO_STAYS: Stay[] = [];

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
    // Per need: 0 compare walk, 1 never met (nothing counted), 2 eruv, 3 not loaded yet (skipped).
    const kinds = new Uint8Array(needs.length);
    const arrays: (Float32Array | null)[] = [];
    const limits = needs.map((n) => n.min * speed);
    needs.forEach((n, k) => {
      arrays.push(null);
      if (NEEDS[n.id].area) { kinds[k] = 2; return; }
      const places = countedMap.get(n.id) ?? [];
      if (!places.length) { kinds[k] = 1; return; }
      const fresh = walksFor(places);
      if (fresh) stale.current.set(n.id, fresh);
      const result = fresh ?? stale.current.get(n.id);
      if (result) arrays[k] = result.meters; else kinds[k] = 3;
    });
    const eruv = needs.some((n) => NEEDS[n.id].area) ? homesInEruv() : null;
    const known = needs.length > 0 && Array.prototype.some.call(kinds, (kind: number) => kind !== 3);
    // A few more minutes for one need: how many near misses would that turn into fits?
    const tryMin = needs.map((n) => Math.min(MAX_MINUTES, n.min + (n.min < 10 ? 2 : 3)));
    const tryLimit = tryMin.map((min) => min * speed);
    const gains = new Uint32Array(needs.length);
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
      if (m === 0) { fit++; status[b] = STATUS.fit; }
      else if (m === 1) {
        near++; status[b] = STATUS.near;
        if (kinds[first] === 0 && arrays[first]![b] <= tryLimit[first]) gains[first]++;
      } else status[b] = STATUS.none;
    }

    // Which single walk-time change would add the most homes? Never suggests dropping the eruv.
    let suggestion: Analysis['suggestion'] = null;
    if (known) needs.forEach((n, k) => {
      if (kinds[k] !== 0 || n.min >= MAX_MINUTES || gains[k] === 0) return;
      if (!suggestion || gains[k] > suggestion.gain) suggestion = { need: n.id, min: tryMin[k], gain: gains[k] };
    });

    let stays = NO_STAYS;
    if (mode === 'stay') {
      stays = [];
      for (const p of PLACES) {
        if (p.cat !== 'hotel') continue;
        let m = 0, total = 0, shulMin = Infinity;
        for (const n of needs) {
          if (NEEDS[n.id].area) { if (!insideEruv(p.x, p.y)) m++; continue; }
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
      speed, needs, counted: countedMap, misses, firstMiss, status, fit, near, suggestion, stays,
      pending: pending || (needs.length > 0 && !known), error,
      retry: () => (needsReload ? location.reload() : setAttempt((n) => n + 1)),
    };
  }, [needs, countedMap, speed, mode, loaded, pending, error, needsReload]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAnalysis() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAnalysis outside AnalysisProvider');
  return v;
}
