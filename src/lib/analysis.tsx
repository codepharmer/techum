import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { HOMES, PLACES, META, insideEruv, type Place } from '../data/city';
import { NEEDS, SPEED, MAX_MINUTES, type NeedId, type NeedSetting } from '../data/needs';
import { useStore } from '../state/store';
import { cacheWalks, countedPlaces, distancesTo, nearestFrom, type NearestResult } from './walk';
import { api, ApiError } from './api';
import { Loading } from '../components/Loading';

export type Stay = { place: Place; misses: number; shulMin: number; total: number };

export type Analysis = {
  speed: number;
  needs: NeedSetting[];
  /** Places that count, per walk need. */
  counted: Map<NeedId, Place[]>;
  dist: Map<NeedId, Float32Array>;
  /** Number of needs each home misses. 255 when no needs are set. */
  misses: Uint8Array;
  /** Index into needs of a home's first miss, or -1. */
  firstMiss: Int8Array;
  fit: number;
  near: number;
  paths: { fit: string; near: string; none: string };
  suggestion: { need: NeedId; min: number; gain: number } | null;
  stays: Stay[];
};

const Ctx = createContext<Analysis | null>(null);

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
  }, [needKey, counted]);

  const signature = JSON.stringify([...countedMap].map(([id, ps]) => [id, ps.map((p) => p.id)]));
  const [loaded, setLoaded] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [needsReload, setNeedsReload] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    const load = async () => {
      const entries = [...countedMap];
      // Large boroughs have hundreds of thousands of origins per result group.
      const batchSize = META.homes > 50_000 ? 1 : 13;
      for (let i = 0; i < entries.length; i += batchSize) {
        const batch = entries.slice(i, i + batchSize);
        const groups = Object.fromEntries(batch.map(([id, ps]) => [id, ps.map((p) => p.id)]));
        const result = await api<{ groups: Record<string, NearestResult> }>(`/api/towns/${META.id}/analysis`, {
          method: 'POST', body: JSON.stringify({ version: META.version, groups }), signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        for (const [id, places] of batch) cacheWalks(places, result.groups[id]);
      }
      if (controller.signal.aborted) return;
      setLoaded(signature);
    };
    load().catch((e: Error) => { if (!controller.signal.aborted) {
      setError(e.message); setNeedsReload(e instanceof ApiError && e.status === 409);
    } });
    return () => controller.abort();
  }, [signature, attempt]);

  const dist = useMemo(() => {
    const m = new Map<NeedId, Float32Array>();
    for (const [id, places] of countedMap) m.set(id, distancesTo(places));
    return m;
  }, [countedMap, loaded]);

  const value = useMemo<Analysis>(() => {
    const N = HOMES.length;
    const misses = new Uint8Array(N);
    const firstMiss = new Int8Array(N).fill(-1);
    const limits = needs.map((n) => n.min * speed);
    const arrays = needs.map((n) => dist.get(n.id));
    const fitD: string[] = [];
    const nearD: string[] = [];
    const noneD: string[] = [];
    let fit = 0;
    let near = 0;

    for (let b = 0; b < N; b++) {
      const h = HOMES[b];
      if (needs.length === 0) {
        misses[b] = 255;
        noneD.push(h.d);
        continue;
      }
      let m = 0;
      for (let k = 0; k < needs.length; k++) {
        const arr = arrays[k];
        const ok = arr ? arr[b] <= limits[k] : h.inEruv;
        if (!ok) {
          if (m === 0) firstMiss[b] = k;
          m++;
        }
      }
      misses[b] = m;
      if (m === 0) { fit++; fitD.push(h.d); }
      else if (m === 1) { near++; nearD.push(h.d); }
      else noneD.push(h.d);
    }

    // Which single walk-time change would add the most homes? Never suggests dropping the eruv.
    let suggestion: Analysis['suggestion'] = null;
    needs.forEach((n, k) => {
      const arr = arrays[k];
      if (!arr || n.min >= MAX_MINUTES) return;
      const min = Math.min(MAX_MINUTES, n.min + (n.min < 10 ? 2 : 3));
      const lim = min * speed;
      let gain = 0;
      for (let b = 0; b < N; b++) if (misses[b] === 1 && firstMiss[b] === k && arr[b] <= lim) gain++;
      if (gain > 0 && (!suggestion || gain > suggestion.gain)) suggestion = { need: n.id, min, gain };
    });

    const stays: Stay[] = [];
    if (mode === 'stay') {
      for (const p of PLACES) {
        if (p.cat !== 'hotel') continue;
        let m = 0;
        let total = 0;
        let shulMin = Infinity;
        for (const n of needs) {
          if (NEEDS[n.id].area) {
            if (!insideEruv(p.x, p.y)) m++;
            continue;
          }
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
      speed,
      needs,
      counted: countedMap,
      dist,
      misses,
      firstMiss,
      fit,
      near,
      paths: { fit: fitD.join(''), near: nearD.join(''), none: noneD.join('') },
      suggestion,
      stays,
    };
  }, [needs, dist, countedMap, speed, mode]);

  if (loaded !== signature || error) return <Loading text="Finding walks along real streets…" error={error}
    retry={error ? () => needsReload ? location.reload() : setAttempt((n) => n + 1) : undefined} />;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAnalysis() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAnalysis outside AnalysisProvider');
  return v;
}
