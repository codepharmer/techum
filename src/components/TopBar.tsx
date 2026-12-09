import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark, Check as CheckIcon, ChevronDown, Ellipsis, Flag, House, Info, MapPin, RotateCcw, Search, Share2,
} from 'lucide-react';
import { PLACES, TOWNS, home, homeAddresses } from '../data/city';
import { CAT_LABEL, HOTEL_ICON, NEEDS, type NeedId } from '../data/needs';
import { useDismiss, useHomeAttributes } from '../lib/hooks';
import { useStore } from '../state/store';
import { CandlesIcon, LogoMark } from './icons';
import { IconButton, Segmented } from './ui';
import { shareSearch } from '../lib/sharing';

export function TopBar({ mobile }: { mobile: boolean }) {
  const saved = useStore((s) => s.saved.length);
  const set = useStore((s) => s.set);
  const openSaved = () => set({ overlay: 'saved' });
  return (
    <header className="topbar">
      <div className="brand" aria-label="Techum">
        <LogoMark size={30} />
        {!mobile && <span className="wordmark">techum</span>}
      </div>
      <SearchBar mobile={mobile} />
      <div className="grow" />
      {!mobile && <ModeSwitch />}
      {mobile ? (
        <IconButton label="Saved" className="saved-icon" onClick={openSaved}>
          <Bookmark size={19} />
          {saved > 0 && <span className="badge badge-dot">{saved}</span>}
        </IconButton>
      ) : (
        <>
          <button type="button" className="btn btn-ghost" title="Your saved homes, side by side" onClick={openSaved}>
            <Bookmark size={17} />
            <span>Saved</span>
            {saved > 0 && <span className="badge">{saved}</span>}
          </button>
          <ShareSearch />
        </>
      )}
      <Menu mobile={mobile} />
    </header>
  );
}

function ShareSearch() {
  return (
    <button
      type="button"
      className="btn btn-ghost"
      title="Copy a link to this search"
      onClick={() => void shareSearch()}
    >
      <Share2 size={17} />
      <span>Share</span>
    </button>
  );
}

export function ModeSwitch({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  return (
    <Segmented
      label="What are you looking for"
      size={size}
      value={mode}
      onChange={setMode}
      options={[
        { id: 'home', label: <><House size={16} /> Find a home</>, title: 'Homes near what you need' },
        { id: 'stay', label: <><CandlesIcon size={16} /> Shabbos stay</>, title: 'Places to stay near your shul' },
      ]}
    />
  );
}

let lowered: { source: string[]; lower: string[] } | null = null;
/** Lower-cased addresses, built once per town on the first search. */
function lowerAddresses() {
  const source = homeAddresses();
  if (lowered?.source !== source) lowered = { source, lower: source.map((a) => a.toLowerCase()) };
  return lowered.lower;
}

type Result =
  | { kind: 'home'; id: number; title: string; sub: string }
  | { kind: 'place'; id: string; title: string; sub: string; need?: NeedId; stay?: boolean };

function SearchBar({ mobile }: { mobile: boolean }) {
  const town = useStore((s) => s.town);
  const setTown = useStore((s) => s.setTown);
  const select = useStore((s) => s.select);
  const flyTo = useStore((s) => s.flyTo);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [townOpen, setTownOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const townRef = useRef<HTMLDivElement>(null);
  const closeAll = useCallback(() => setOpen(false), []);
  const closeTown = useCallback(() => setTownOpen(false), []);
  useDismiss(wrapRef, open, closeAll);
  useDismiss(townRef, townOpen, closeTown);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(t.tagName)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const attributes = useHomeAttributes();
  const results = useMemo<Result[]>(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 1) return [];
    const out: Result[] = [];
    const seen = new Set<string>();
    for (const p of PLACES) {
      if (out.length >= 4) break;
      if (!(p.name + ' ' + p.addr).toLowerCase().includes(s) || seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({ kind: 'place', id: p.id, title: p.name, sub: `${CAT_LABEL[p.cat]} · ${p.addr}`, need: p.cat === 'hotel' ? undefined : (p.cat as NeedId), stay: p.cat === 'hotel' });
    }
    const addresses = lowerAddresses();
    for (let i = 0; i < addresses.length && out.length < 7; i++) {
      if (addresses[i].includes(s)) out.push({ kind: 'home', id: i, title: homeAddresses()[i], sub: 'Home' });
    }
    return out;
  }, [q, attributes]);

  const choose = (r: Result) => {
    if (r.kind === 'home') {
      const h = home(r.id);
      select({ kind: 'home', id: r.id });
      flyTo(h.cx, h.cy, 2);
    } else {
      const p = PLACES.find((x) => x.id === r.id)!;
      select({ kind: 'place', id: r.id });
      flyTo(p.x, p.y, 1.8);
    }
    setQ('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="search" ref={wrapRef}>
      <div className="town-wrap" ref={townRef}>
        <button
          type="button"
          className="town-btn"
          aria-haspopup="listbox"
          aria-expanded={townOpen}
          title="Change town"
          onClick={() => setTownOpen((o) => !o)}
        >
          <MapPin size={16} />
          <span className="town-name">{mobile ? town.split(',')[0] : town}</span>
          <ChevronDown size={14} />
        </button>
        {townOpen && (
          <div className="town-menu pop" role="listbox" aria-label="Town">
            {TOWNS.map((t) => (
              <button
                key={t}
                type="button"
                role="option"
                aria-selected={t === town}
                onClick={() => { setTown(t); setTownOpen(false); }}
              >
                <span>{t}</span>
                {t === town && <CheckIcon size={15} />}
              </button>
            ))}
          </div>
        )}
      </div>
      <label className="search-field">
        <Search size={16} />
        <input
          ref={inputRef}
          value={q}
          placeholder={mobile ? 'Address' : 'Check an address or a place'}
          aria-label="Check an address or a place"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls="search-results"
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setActive(0); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(results.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter' && results[active]) choose(results[active]);
            else if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); }
          }}
        />
      </label>
      {open && q.trim() && (
        <div className="results pop" id="search-results" role="listbox">
          {results.length === 0 && <div className="result-empty">No match in {town.split(',')[0]}</div>}
          {results.map((r, i) => {
            const Icon = r.kind === 'home' ? House : r.stay ? HOTEL_ICON : r.need ? NEEDS[r.need].Icon : MapPin;
            return (
              <button
                key={`${r.kind}-${r.id}`}
                type="button"
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : ''}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(r)}
              >
                <span className="result-ic"><Icon size={16} /></span>
                <span className="result-text">
                  <span className="result-title">{r.title}</span>
                  <span className="result-sub">{r.sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Menu({ mobile }: { mobile: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const set = useStore((s) => s.set);
  const restart = useStore((s) => s.restart);
  const go = (fn: () => void) => () => { setOpen(false); fn(); };

  return (
    <div className="menu-wrap" ref={ref}>
      <IconButton label="More" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Ellipsis size={20} />
      </IconButton>
      {open && (
        <div className="menu pop" role="menu">
          {mobile && (
            <button
              type="button"
              role="menuitem"
              onClick={go(() => { void shareSearch(); })}
            >
              <Share2 size={16} /> Share this search
            </button>
          )}
          <button type="button" role="menuitem" onClick={go(() => set({ overlay: 'report' }))}>
            <Flag size={16} /> Report a missing place
          </button>
          <button type="button" role="menuitem" onClick={go(() => set({ overlay: 'about' }))}>
            <Info size={16} /> About the map
          </button>
          <div className="menu-sep" />
          <button type="button" role="menuitem" onClick={go(restart)}>
            <RotateCcw size={16} /> Start over
          </button>
        </div>
      )}
    </div>
  );
}
