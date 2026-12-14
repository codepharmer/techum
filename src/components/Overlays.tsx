import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bookmark, X } from 'lucide-react';
import { NEEDS, NEED_ORDER, type NeedId } from '../data/needs';
import { useAnalysis } from '../lib/analysis';
import { describeKey, type Spot } from '../lib/describe';
import { minutes, nearestFrom } from '../lib/walk';
import { useStore } from '../state/store';
import { LogoMark } from './icons';
import { IconButton } from './ui';
import { META, homeIndexOf } from '../data/city';
import { privateApi } from '../lib/api';

export function Overlays() {
  const overlay = useStore((s) => s.overlay);
  if (overlay === 'saved') return <Saved />;
  if (overlay === 'about') return <About />;
  if (overlay === 'report') return <Report />;
  return null;
}

function useClose() {
  const set = useStore((s) => s.set);
  return () => set({ overlay: null });
}

function Modal({
  title, children, onClose, wide = false, side = false, labelledBy,
}: { title?: ReactNode; children: ReactNode; onClose: () => void; wide?: boolean; side?: boolean; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button, input, select, textarea')?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className={`scrim ${side ? 'scrim-side' : ''}`} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className={`modal ${wide ? 'modal-wide' : ''} ${side ? 'modal-side' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        {title !== undefined && (
          <div className="modal-head">
            <h2 id={labelledBy}>{title}</h2>
            <IconButton label="Close" onClick={onClose}><X size={18} /></IconButton>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

function useSpotResult() {
  const a = useAnalysis();
  return (s: Spot) => {
    const cells = a.needs.map((n) => {
      if (NEEDS[n.id].area) return { id: n.id, ok: s.inEruv !== false, unknown: s.inEruv === null, min: null as number | null, place: '' };
      const { place, meters } = nearestFrom(s.door, a.counted.get(n.id) ?? []);
      return { id: n.id, ok: meters <= n.min * a.speed, min: minutes(meters, a.speed), place: place?.name ?? '' };
    });
    return { cells, misses: cells.filter((c) => !c.ok).length };
  };
}

/** Saved homes side by side: one click from the top bar. */
function Saved() {
  const close = useClose();
  const saved = useStore((s) => s.saved);
  const toggleSaved = useStore((s) => s.toggleSaved);
  const select = useStore((s) => s.select);
  const flyTo = useStore((s) => s.flyTo);
  const a = useAnalysis();
  const result = useSpotResult();
  const spots = saved.map(describeKey).filter((s): s is Spot => s !== null);
  const rows = spots.map((s) => ({ s, r: result(s) }));

  /** The shortest walk in a row, only when one home clearly wins it. */
  const best = (id: NeedId) => {
    const mins = rows.map(({ r }) => r.cells.find((c) => c.id === id)?.min ?? Infinity);
    const b = Math.min(...mins);
    return mins.filter((m) => m === b).length === 1 ? b : null;
  };
  const show = (s: Spot) => {
    select(s.key.startsWith('h:') ? { kind: 'home', id: homeIndexOf(s.key.slice(2))! } : { kind: 'place', id: s.key.slice(2) });
    flyTo(s.x, s.y, 2);
    close();
  };

  return (
    <Modal title="Saved" onClose={close} wide={spots.length > 1} labelledBy="saved-title">
      {spots.length === 0 ? (
        <div className="empty">
          <Bookmark size={22} />
          <p>Tap a home on the map, then <b>Save</b>. Saved homes show up here side by side.</p>
        </div>
      ) : a.error || a.pending ? (
        <p className="empty-line">{a.error ? 'Walks unavailable' : 'Checking your list…'}</p>
      ) : (
        <div className="compare-scroll">
          <table className="compare">
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">Need</span></th>
                {rows.map(({ s, r }) => (
                  <th key={s.key} scope="col">
                    <div className="cmp-head">
                      <button type="button" className="cmp-title" title="Show on the map" onClick={() => show(s)}>
                        {s.title}
                      </button>
                      <IconButton label={`Remove ${s.title}`} className="cmp-x" onClick={() => toggleSaved(s.key)}>
                        <X size={14} />
                      </IconButton>
                    </div>
                    {a.needs.length > 0 && <span className={`pill ${r.misses === 0 ? 'pill-fit' : r.misses === 1 ? 'pill-near' : 'pill-none'}`}>
                      {r.misses === 0 ? 'Fits' : `Misses ${r.misses}`}
                    </span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.needs.map((n) => {
                const def = NEEDS[n.id];
                const b = best(n.id);
                return (
                  <tr key={n.id}>
                    <th scope="row">
                      <span className="cmp-need"><def.Icon size={16} /> {def.label}</span>
                      {!def.area && <span className="cmp-limit">up to {n.min} min</span>}
                    </th>
                    {rows.map(({ s, r }) => {
                      const c = r.cells.find((x) => x.id === n.id)!;
                      const isBest = b !== null && c.min === b;
                      return (
                        <td key={s.key} className={`${c.ok ? '' : 'bad'} ${isBest ? 'best' : ''}`} title={c.place}>
                          {c.min === null ? ('unknown' in c && c.unknown ? 'No map yet' : c.ok ? 'Inside' : 'Outside') : Number.isFinite(c.min) ? `${c.min} min` : 'None'}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

function About() {
  const close = useClose();
  return (
    <Modal onClose={close} labelledBy="about-title">
      <div className="about">
        <IconButton label="Close" className="about-x" onClick={close}><X size={18} /></IconButton>
        <LogoMark size={44} />
        <h2 id="about-title" className="about-word">techum</h2>
        <p className="about-tag">Everything you need, a walk away.</p>
        <dl className="about-list">
          <dt>The map</dt>
          <dd>Buildings, streets and places from Overture Maps release {META.release}. Imported {new Date(META.importedAt).toLocaleDateString()}.</dd>
          <dt>Your list</dt>
          <dd>The data can't tell nusach, hechsher or eruv status. You choose which places count.</dd>
          <dt>Before Shabbos</dt>
          <dd>Check this week's eruv status with your local eruv.</dd>
          <dt>Your privacy</dt><dd>Preferences and saved locations stay on this browser and in a private anonymous server session for up to a year. Clearing browser data loses that session. Shared links are public to anyone with the link and expire after 90 days.</dd>
          <dt>Open source</dt><dd><a href="https://github.com/codepharmer/techum" target="_blank" rel="noreferrer">Code and setup guide</a> · <a href="https://docs.overturemaps.org/attribution/" target="_blank" rel="noreferrer">Map data licenses</a></dd>
        </dl>
        <p className="about-note">Building use, entrances and walking access may be incomplete. Routes estimate access to nearby streets and are not accessibility directions. No sourced eruv boundary is currently available.</p>
      </div>
    </Modal>
  );
}

function Report() {
  const close = useClose();
  const toast = useStore((s) => s.toast);
  const [cat, setCat] = useState<NeedId>('shul');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await privateApi('/api/reports', { method: 'POST', body: JSON.stringify({ town: META.id, cat, name, address }) });
      close(); toast('Report saved for review. Thank you.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Report could not be saved.'); }
    finally { setBusy(false); }
  };
  const cats = NEED_ORDER.filter((id) => !NEEDS[id].area);
  return (
    <Modal title="Report a missing place" onClose={close} labelledBy="report-title">
      <form className="form" onSubmit={submit}>
        <label>
          <span>What is it?</span>
          <select value={cat} onChange={(e) => setCat(e.target.value as NeedId)}>
            {cats.map((id) => <option key={id} value={id}>{NEEDS[id].label}</option>)}
          </select>
        </label>
        <label>
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={200} placeholder={cat === 'shul' ? 'Bais Medrash...' : ''} required />
        </label>
        <label>
          <span>Address</span>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street and number" minLength={5} maxLength={300} required />
        </label>
        {error && <p role="alert">{error}</p>}<div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Send'}</button>
        </div>
      </form>
    </Modal>
  );
}
