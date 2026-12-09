import { useEffect, useState } from 'react';
import App from '../App';
import {
  loadCity, setTowns, setHomeAttributes, homeIndexOf, PLACE_BY_ID, type PlacesFile, type Town,
} from '../data/city';
import { api } from '../lib/api';
import { loadGeometry, loadHomeAttributes } from '../lib/mapData';
import { clearWalkCache, prefetchWalks } from '../lib/walk';
import { applySharedSearch, type SharedSearch } from '../lib/sharing';
import { useStore } from '../state/store';
import { Loading } from './Loading';
import { NEEDS, NEED_ORDER } from '../data/needs';

const categoryOverrides = new Set(NEED_ORDER.filter((id) => id !== 'eruv').map((id) => `cat:${id}`));

/** The town list comes straight from the CDN; the API is only a fallback. */
async function listTowns(signal: AbortSignal) {
  try {
    const towns = await api<(Town & { graphFile?: string })[]>('/data/towns.json', { signal });
    if (Array.isArray(towns) && towns.every((t) => t.mapUrl)) return towns;
  } catch (error) {
    if (signal.aborted) throw error;
  }
  return api<Town[]>('/api/towns', { signal });
}

export function Bootstrap() {
  const town = useStore((s) => s.town);
  const [ready, setReady] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError(''); setReady('');
    const load = async () => {
      const towns = await listTowns(signal);
      if (!towns.length) throw new Error('No neighborhoods are available yet. Please try again later.');
      setTowns(towns);
      const shareId = new URLSearchParams(location.search).get('share');
      const sharing = shareId ? api<SharedSearch>(`/api/shares/${encodeURIComponent(shareId)}`, { signal }) : null;
      const shared = sharing ? await sharing : null;
      const chosen = shared ? towns.find((t) => t.id === shared.town)
        : towns.find((t) => t.name === town) ?? towns[0];
      if (!chosen) throw new Error('The shared neighborhood is no longer available.');
      if (chosen.name !== town) { useStore.getState().setTown(chosen.name); return; }
      if (!chosen.mapUrl) throw new Error('This neighborhood is being updated. Please try again in a few minutes.');
      // Map, places and the default walks download together; addresses wait until the map is up
      // so they never slow it down on a phone connection.
      const current = useStore.getState();
      const listed = current.needs[current.mode].map((n) => n.id).filter((id) => !NEEDS[id].area);
      prefetchWalks(chosen, listed, current.counted, signal);
      const [file, geometry] = await Promise.all([
        api<PlacesFile>(chosen.placesUrl, { signal }),
        loadGeometry(chosen.mapUrl, signal),
      ]);
      if (signal.aborted) return;
      const attributes = loadHomeAttributes(chosen.homesUrl, signal);
      attributes.catch(() => {});
      loadCity(file, geometry); clearWalkCache();
      const state = useStore.getState();
      state.set({ sel: null,
        counted: Object.fromEntries(Object.entries(state.counted).filter(([id]) => PLACE_BY_ID.has(id) || categoryOverrides.has(id))),
        saved: state.saved.filter((key) => !key.startsWith('p:') || PLACE_BY_ID.has(key.slice(2))),
      });
      const finish = attributes.then(({ ids, text, starts }) => {
        if (signal.aborted) return;
        setHomeAttributes(ids, text, starts);
        const s = useStore.getState();
        s.set({ saved: s.saved.filter((key) => !key.startsWith('h:') || homeIndexOf(key.slice(2)) !== undefined) });
      });
      if (shared) {
        // A shared home is found by its stable ID, which needs the address file first.
        if (shared.selection?.kind === 'home') await finish;
        applySharedSearch(shared);
        history.replaceState(null, '', location.pathname);
      }
      finish.catch((e: Error) => { if (!signal.aborted) useStore.getState().toast(e.message); });
      setReady(chosen.name);
    };
    load().catch((e: Error) => { if (!signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [town, attempt]);
  if (ready !== town) return <Loading error={error} retry={error ? () => setAttempt((n) => n + 1) : undefined} />;
  return <App key={town} />;
}
