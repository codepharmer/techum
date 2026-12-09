import { HOMES, HOME_BY_ID, META, PLACE_BY_ID } from '../data/city';
import { type Mode, type NeedSetting, type Pace } from '../data/needs';
import { useStore } from '../state/store';
import { privateApi } from './api';

export type SharedSearch = {
  town: string; mode: Mode; pace: Pace; needs: NeedSetting[];
  counted: Record<string, boolean>; selection: { kind: 'home' | 'place'; id: string } | null;
};
export function currentSearch(): SharedSearch {
  const s = useStore.getState();
  return { town: META.id, mode: s.mode, pace: s.pace, needs: s.needs[s.mode], counted: s.counted,
    selection: s.sel?.kind === 'home' ? { kind: 'home', id: HOMES[s.sel.id].sourceId } : s.sel };
}
export function applySharedSearch(shared: SharedSearch) {
  const s = useStore.getState();
  const home = shared.selection?.kind === 'home' ? HOME_BY_ID.get(shared.selection.id) : undefined;
  const place = shared.selection?.kind === 'place' ? PLACE_BY_ID.get(shared.selection.id) : undefined;
  s.set({ onboarded: true, mode: shared.mode, pace: shared.pace,
    needs: { ...s.needs, [shared.mode]: shared.needs }, counted: shared.counted,
    sel: home ? { kind: 'home', id: home.id } : place ? { kind: 'place', id: place.id } : null });
  if (home) s.flyTo(home.cx, home.cy, 1.5);
  if (place) s.flyTo(place.x, place.y, 1.5);
}
export async function shareSearch() {
  const toast = useStore.getState().toast;
  try {
    const result = await privateApi<{ path: string }>('/api/shares', {
      method: 'POST', body: JSON.stringify(currentSearch()),
    });
    const url = new URL(result.path, location.origin).href;
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      toast('Share link copied. It works for 90 days.');
    } else { window.prompt('Copy this share link', url); }
  } catch (error) { toast(error instanceof Error ? error.message : 'Could not create the share link.'); }
}
