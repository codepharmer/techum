import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEFAULT_NEEDS, NEEDS, type Mode, type NeedId, type NeedSetting, type Pace,
} from '../data/needs';
import { placesFor } from '../lib/walk';
import { homeSourceId } from '../data/city';

export type Selection = { kind: 'home'; id: number } | { kind: 'place'; id: string } | null;
export type Overlay = null | 'saved' | 'about' | 'report';

type Persisted = {
  onboarded: boolean;
  mode: Mode;
  town: string;
  pace: Pace;
  needs: Record<Mode, NeedSetting[]>;
  /** Per-place overrides and compact cat:<category> defaults for bulk changes. */
  counted: Record<string, boolean>;
  saved: string[];
  hintSeen: boolean;
  townData: Record<string, { saved: string[]; counted: Record<string, boolean> }>;
};

type Transient = {
  sel: Selection;
  hoverNeed: NeedId | null;
  hoverPlace: string | null;
  routeNeed: NeedId | null;
  pickerNeed: NeedId | null;
  overlay: Overlay;
  sheetOpen: boolean;
  toastMsg: { id: number; text: string } | null;
  fly: { x: number; y: number; z?: number; seq: number } | null;
  syncError: string | null;
};

type Actions = {
  setMode: (m: Mode) => void;
  setTown: (t: string) => void;
  setPace: (p: Pace) => void;
  setMin: (id: NeedId, min: number) => void;
  addNeed: (id: NeedId) => void;
  removeNeed: (id: NeedId) => void;
  setCounted: (placeId: string, value: boolean) => void;
  setAllCounted: (need: NeedId, value: boolean) => void;
  select: (s: Selection) => void;
  toggleSaved: (key: string) => void;
  toast: (text: string) => void;
  flyTo: (x: number, y: number, z?: number) => void;
  set: (p: Partial<Store>) => void;
  finishOnboarding: (p: { mode: Mode; town: string; pace: Pace; picks: NeedId[] }) => void;
  restart: () => void;
};

export type Store = Persisted & Transient & Actions;

const initial: Persisted = {
  onboarded: false,
  mode: 'home',
  town: 'Teaneck, NJ',
  pace: 'kids',
  needs: DEFAULT_NEEDS,
  counted: {},
  saved: [],
  hintSeen: false,
  townData: {},
};

let toastSeq = 0;
let flySeq = 0;

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      ...initial,
      sel: null,
      hoverNeed: null,
      hoverPlace: null,
      routeNeed: null,
      pickerNeed: null,
      overlay: null,
      sheetOpen: false,
      toastMsg: null,
      fly: null,
      syncError: null,

      setMode: (mode) => set({ mode, sel: null, pickerNeed: null, routeNeed: null }),
      setTown: (town) => set((s) => ({
        town, sel: null, pickerNeed: null, routeNeed: null,
        townData: { ...s.townData, [s.town]: { saved: s.saved, counted: s.counted } },
        saved: s.townData[town]?.saved ?? [], counted: s.townData[town]?.counted ?? {},
      })),
      setPace: (pace) => set({ pace }),
      setMin: (id, min) =>
        set((s) => ({
          hintSeen: true,
          needs: { ...s.needs, [s.mode]: s.needs[s.mode].map((n) => (n.id === id ? { ...n, min } : n)) },
        })),
      addNeed: (id) =>
        set((s) => {
          if (s.needs[s.mode].some((n) => n.id === id)) return s;
          return { needs: { ...s.needs, [s.mode]: [...s.needs[s.mode], { id, min: NEEDS[id].def }] } };
        }),
      removeNeed: (id) =>
        set((s) => ({
          needs: { ...s.needs, [s.mode]: s.needs[s.mode].filter((n) => n.id !== id) },
          pickerNeed: s.pickerNeed === id ? null : s.pickerNeed,
          hoverNeed: null,
        })),
      setCounted: (placeId, value) => set((s) => ({ counted: { ...s.counted, [placeId]: value } })),
      setAllCounted: (need, value) =>
        set((s) => {
          const next = { ...s.counted };
          for (const p of placesFor(need)) delete next[p.id];
          next[`cat:${need}`] = value;
          return { counted: next };
        }),
      select: (sel) => set({ sel, routeNeed: null, sheetOpen: sel ? true : get().sheetOpen }),
      toggleSaved: (key) => {
        const has = get().saved.includes(key);
        set((s) => ({ saved: has ? s.saved.filter((k) => k !== key) : [...s.saved, key] }));
        get().toast(has ? 'Removed from saved' : 'Saved on this device');
      },
      toast: (text) => set({ toastMsg: { id: ++toastSeq, text } }),
      flyTo: (x, y, z) => set({ fly: { x, y, z, seq: ++flySeq } }),
      set: (p) => set(p),
      finishOnboarding: ({ mode, town, pace, picks }) => {
        if (town !== get().town) get().setTown(town);
        set((s) => {
          const current = s.needs[mode];
          const needs = picks.map(
            (id) => current.find((n) => n.id === id) ?? { id, min: NEEDS[id].def },
          );
          return { onboarded: true, mode, town, pace, needs: { ...s.needs, [mode]: needs } };
        });
      },
      restart: () =>
        set({ onboarded: false, sel: null, pickerNeed: null, overlay: null, routeNeed: null }),
    }),
    {
      name: 'techum-v1',
      partialize: (s): Persisted => ({
        onboarded: s.onboarded,
        mode: s.mode,
        town: s.town,
        pace: s.pace,
        needs: s.needs,
        counted: s.counted,
        saved: s.saved,
        hintSeen: s.hintSeen,
        townData: s.townData,
      }),
    },
  ),
);

/** Empty until building IDs have loaded (a moment after the map appears). */
export const homeKey = (id: number) => { const sourceId = homeSourceId(id); return sourceId ? `h:${sourceId}` : ''; };
export const placeKey = (id: string) => `p:${id}`;
