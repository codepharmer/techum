import { useEffect, useState } from 'react';
import App from '../App';
import { loadCity, setTowns, PLACE_BY_ID, HOME_BY_ID, type City, type Town } from '../data/city';
import { api } from '../lib/api';
import { clearWalkCache } from '../lib/walk';
import { applySharedSearch, type SharedSearch } from '../lib/sharing';
import { useStore } from '../state/store';
import { Loading } from './Loading';
import { NEED_ORDER } from '../data/needs';

const categoryOverrides = new Set(NEED_ORDER.filter((id) => id !== 'eruv').map((id) => `cat:${id}`));

export function Bootstrap() {
  const town = useStore((s) => s.town);
  const [ready, setReady] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(''); setReady('');
    const load = async () => {
      const options = { signal: controller.signal };
      const towns = await api<Town[]>('/api/towns', options);
      if (!towns.length) throw new Error('No neighborhoods are available yet. Please try again later.');
      setTowns(towns);
      const shareId = new URLSearchParams(location.search).get('share');
      const shared = shareId ? await api<SharedSearch>(`/api/shares/${encodeURIComponent(shareId)}`, options) : null;
      const chosen = shared ? towns.find((t) => t.id === shared.town)
        : towns.find((t) => t.name === town) ?? towns[0];
      if (!chosen) throw new Error('The shared neighborhood is no longer available.');
      if (chosen.name !== town) { useStore.getState().setTown(chosen.name); return; }
      const data = await api<City>(chosen.dataUrl, options);
      if (controller.signal.aborted) return;
      loadCity(data); clearWalkCache();
      const state = useStore.getState();
      state.set({ sel: null,
        counted: Object.fromEntries(Object.entries(state.counted).filter(([id]) => PLACE_BY_ID.has(id) || categoryOverrides.has(id))),
        saved: state.saved.filter((key) => key.startsWith('h:') ? HOME_BY_ID.has(key.slice(2)) : PLACE_BY_ID.has(key.slice(2))),
      });
      if (shared) {
        applySharedSearch(shared);
        history.replaceState(null, '', location.pathname);
      }
      setReady(chosen.name);
    };
    load().catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [town, attempt]);
  if (ready !== town) return <Loading error={error} retry={error ? () => setAttempt((n) => n + 1) : undefined} />;
  return <App key={town} />;
}
