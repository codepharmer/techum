import { Bookmark, BookmarkCheck, Check as CheckIcon, Globe, Phone, Share2, X } from 'lucide-react';
import { useHomeAttributes } from '../lib/hooks';
import { home, PLACE_BY_ID, insideEruv, type Door, type Place } from '../data/city';
import { CAT_LABEL, HOTEL_ICON, NEEDS, type NeedId } from '../data/needs';
import { useAnalysis } from '../lib/analysis';
import { minutes, nearestFrom, placeCounts } from '../lib/walk';
import { homeKey, placeKey, useStore } from '../state/store';
import { IconButton, Switch } from './ui';
import { shareSearch } from '../lib/sharing';

export function DetailCard() {
  const sel = useStore((s) => s.sel);
  if (!sel) return null;
  if (sel.kind === 'home') return <HomeCard id={sel.id} />;
  const p = PLACE_BY_ID.get(sel.id);
  return p ? <PlaceCard p={p} /> : null;
}

function useMissSummary(door: Door, inEruv: boolean | null) {
  const a = useAnalysis();
  const missed: NeedId[] = [];
  for (const n of a.needs) {
    // Unknown coverage (no eruv map) is not a miss.
    if (NEEDS[n.id].area) { if (inEruv === false) missed.push(n.id); continue; }
    const { meters } = nearestFrom(door, a.counted.get(n.id) ?? []);
    if (!(meters <= n.min * a.speed)) missed.push(n.id);
  }
  return { missed, any: a.needs.length > 0 && !a.pending && !a.error };
}

function StatusPill({ missed, any }: { missed: NeedId[]; any: boolean }) {
  if (!any) return null;
  if (missed.length === 0) return <span className="pill pill-fit"><CheckIcon size={13} strokeWidth={2.6} /> Fits your list</span>;
  if (missed.length === 1) return <span className="pill pill-near">Misses {NEEDS[missed[0]].label.toLowerCase()}</span>;
  return <span className="pill pill-none">Misses {missed.length}</span>;
}

function CloseButton() {
  const select = useStore((s) => s.select);
  return (
    <IconButton label="Close" className="card-close" onClick={() => select(null)}>
      <X size={18} />
    </IconButton>
  );
}

function SaveButton({ saveKey }: { saveKey: string }) {
  const saved = useStore((s) => s.saved.includes(saveKey));
  const toggleSaved = useStore((s) => s.toggleSaved);
  return (
    <button
      type="button"
      className={`btn ${saved ? 'btn-saved' : 'btn-primary'}`}
      title={saved ? 'Remove from saved' : 'Save to compare later'}
      disabled={!saveKey}
      onClick={() => saveKey && toggleSaved(saveKey)}
    >
      {saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
      {saved ? 'Saved' : 'Save'}
    </button>
  );
}

function ShareButton() {
  return <button type="button" className="btn btn-quiet" title="Copy a link to send" onClick={() => void shareSearch()}>
    <Share2 size={16} /> Share
  </button>;
}

function ContactButtons({ p }: { p: Place }) {
  return (
    <>
      {p.phone && (
        <a className="btn btn-quiet" href={`tel:${p.phone.replace(/\D/g, '')}`} title={`Call ${p.phone}`}>
          <Phone size={16} /> Call
        </a>
      )}
      {p.web && (
        <a className="btn btn-quiet" href={p.web} target="_blank" rel="noopener noreferrer" title="Open their website">
          <Globe size={16} /> Website
        </a>
      )}
    </>
  );
}

function WalkList({ door, inEruv }: { door: Door; inEruv: boolean | null }) {
  const a = useAnalysis();
  const routeNeed = useStore((s) => s.routeNeed);
  const set = useStore((s) => s.set);
  if (a.needs.length === 0) return <p className="empty-line">Add what you need nearby to see walk times.</p>;
  if (a.error || a.pending) return <p className="empty-line">{a.error ? 'Walks unavailable' : 'Checking your list…'}</p>;
  return (
    <ul className="walks">
      {a.needs.map((n) => {
        const def = NEEDS[n.id];
        if (def.area) {
          return (
            <li key={n.id} className={`walk ${inEruv === false ? 'walk-bad' : ''}`}>
              <span className="walk-ic"><def.Icon size={17} /></span>
              <span className="walk-main"><span className="walk-label">{inEruv === null ? 'No eruv map yet' : inEruv ? 'Inside the eruv' : 'Outside the eruv'}</span></span>
              <span className="walk-val">{inEruv === null ? '' : inEruv ? <CheckIcon size={16} strokeWidth={2.6} /> : <X size={16} strokeWidth={2.6} />}</span>
            </li>
          );
        }
        const { place, meters } = nearestFrom(door, a.counted.get(n.id) ?? []);
        const m = minutes(meters, a.speed);
        const ok = meters <= n.min * a.speed;
        const over = Number.isFinite(m) ? m - n.min : 0;
        return (
          <li
            key={n.id}
            className={`walk ${ok ? '' : 'walk-bad'} ${routeNeed === n.id ? 'walk-on' : ''}`}
            onMouseEnter={() => set({ routeNeed: n.id })}
            onMouseLeave={() => set({ routeNeed: null })}
            onClick={() => set({ routeNeed: routeNeed === n.id ? null : n.id })}
          >
            <span className="walk-ic"><def.Icon size={17} /></span>
            <span className="walk-main">
              <span className="walk-label">{def.label}</span>
              <span className="walk-place">{place ? place.name : a.counted.get(n.id)?.length ? 'No connected walk' : 'None on your list'}</span>
            </span>
            <span className="walk-val" title={ok || !Number.isFinite(m) ? `Your limit is ${n.min} min` : `${over} min over your ${n.min}`}>
              {Number.isFinite(m) ? `${m} min` : 'None'}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function HomeCard({ id }: { id: number }) {
  useHomeAttributes();
  const h = home(id);
  const { missed, any } = useMissSummary(h.door, h.inEruv);
  return (
    <div className="card" role="dialog" aria-label={`${h.addr} walk times`}>
      <div className="card-head">
        <div className="card-titles">
          <h3 className="card-title">{h.addr}</h3>
          <StatusPill missed={missed} any={any} />
        </div>
        <CloseButton />
      </div>
      <p className="coverage-note">Mapped building; availability and residential use are not verified.</p><WalkList door={h.door} inEruv={h.inEruv} />
      <div className="card-foot">
        <SaveButton saveKey={homeKey(id)} />
        <ShareButton />
      </div>
    </div>
  );
}

function PlaceCard({ p }: { p: Place }) {
  const counted = useStore((s) => s.counted);
  const setCounted = useStore((s) => s.setCounted);
  const isStay = p.cat === 'hotel';
  const inEruv = insideEruv(p.x, p.y);
  const def = !isStay ? NEEDS[p.cat as NeedId] : null;
  const Icon = def ? def.Icon : HOTEL_ICON;
  const { missed, any } = useMissSummary(p.door, inEruv);

  return (
    <div className="card" role="dialog" aria-label={p.name}>
      <div className="card-head">
        <span className="card-ic"><Icon size={18} /></span>
        <div className="card-titles">
          <h3 className="card-title">{p.name}</h3>
          <span className="card-sub">{isStay ? p.kind : CAT_LABEL[p.cat]} · {p.addr}</span>
          {isStay && <StatusPill missed={missed} any={any} />}
        </div>
        <CloseButton />
      </div>

      {def && (
        <div className="card-row">
          <span>Count this {def.one}</span>
          <Switch
            checked={placeCounts(p, counted)}
            label={`Count ${p.name}`}
            onChange={(v) => setCounted(p.id, v)}
          />
        </div>
      )}

      {isStay && <WalkList door={p.door} inEruv={inEruv} />}

      {(isStay || p.phone || p.web) && (
        <div className="card-foot">
          {isStay && <SaveButton saveKey={placeKey(p.id)} />}
          <ContactButtons p={p} />
        </div>
      )}
    </div>
  );
}
