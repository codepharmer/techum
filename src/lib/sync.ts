/** Serialize background saves; a version conflict never silently overwrites another tab. */
import { useEffect } from 'react';
import { META, PLACE_BY_ID, homeAttributesReady, homeIndexOf } from '../data/city';
import { useStore } from '../state/store';
import { privateApi } from './api';
import { applySharedSearch, currentSearch, type SharedSearch } from './sharing';

type RemoteState = { version: number; saved: string[]; search: SharedSearch | null };

export function useServerSync() {
  useEffect(() => {
    let stopped = false, ready = false, writing = false, dirty = false;
    let version = 0;
    let timer: ReturnType<typeof setTimeout>;
    const town = META.id;
    const path = `/api/state/${town}`;
    const reportError = (e: unknown) => useStore.getState().set({
      syncError: e instanceof Error ? e.message : 'Server save failed. Your changes are saved on this device.',
    });
    const flush = async () => {
      if (stopped || !ready || writing || !dirty) return;
      writing = true; dirty = false;
      const state = useStore.getState();
      try {
        const result = await privateApi<{ version: number }>(path, { method: 'PUT',
          body: JSON.stringify({ version, saved: state.saved, search: currentSearch() }) });
        version = result.version;
        if (!stopped) state.set({ syncError: null });
      } catch (error) {
        ready = false;
        if (!stopped) reportError(error);
      } finally {
        writing = false;
        if (dirty && !stopped) timer = setTimeout(flush, 800);
      }
    };
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (s.saved === prev.saved && s.needs === prev.needs && s.counted === prev.counted &&
          s.mode === prev.mode && s.pace === prev.pace) return;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 800);
    });
    // Saved homes are checked by stable ID, so wait for the address file as well.
    Promise.all([privateApi<RemoteState>(path), homeAttributesReady()]).then(([remote]) => {
      if (stopped) return;
      version = remote.version;
      const s = useStore.getState();
      // Restore server preferences on a fresh visit; an opened share or local edits win.
      if (!s.onboarded && !dirty && remote.search) applySharedSearch(remote.search);
      const saved = [...new Set([...remote.saved, ...s.saved])].filter((key) =>
        key.startsWith('h:') ? homeIndexOf(key.slice(2)) !== undefined : PLACE_BY_ID.has(key.slice(2)));
      s.set({ saved, syncError: null });
      ready = true; dirty = true;
      timer = setTimeout(flush, 800);
    }).catch((error) => { if (!stopped) reportError(error); });
    return () => { stopped = true; clearTimeout(timer); unsubscribe(); };
  }, []);
}
