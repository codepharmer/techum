import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Info, Plus, Search, X, LocateFixed } from 'lucide-react';
import {
  MAX_MINUTES, MIN_MINUTES, NEEDS, NEED_ORDER, PACES, type NeedId, type NeedSetting,
} from '../data/needs';
import { useAnalysis } from '../lib/analysis';
import { eruvMapped } from '../data/city';
import { useDismiss, useMobile } from '../lib/hooks';
import { placeCounts, placeGroups } from '../lib/walk';
import { useStore } from '../state/store';
import { Check, IconButton, Segmented, Swatch } from './ui';

export function PanelBody() {
  const pickerNeed = useStore((s) => s.pickerNeed);
  return pickerNeed ? <PlacePicker need={pickerNeed} /> : <PanelMain />;
}

function PanelMain() {
  const pace = useStore((s) => s.pace);
  const setPace = useStore((s) => s.setPace);
  const mode = useStore((s) => s.mode);
  const needs = useStore((s) => s.needs[s.mode]);
  const hintSeen = useStore((s) => s.hintSeen || !s.onboarded);
  const firstSlider = needs.find((n) => !NEEDS[n.id].area)?.id;

  return (
    <div className="panel-scroll"><p className="coverage-note">Real map data. Buildings are not property listings. Eruv coverage is unknown.</p>
      <section className="panel-sec">
        <div className="sec-label">Who's walking</div>
        <Segmented
          label="Who's walking"
          value={pace}
          onChange={setPace}
          options={PACES.map((p) => ({ id: p.id, label: p.label, title: p.hint }))}
        />
      </section>

      <section className="panel-sec">
        <div className="sec-head">
          <span className="sec-label">Within a walk</span>
          {!hintSeen && firstSlider && <span className="sec-hint">Drag a slider to change it</span>}
        </div>
        <div className="needs">
          {needs.map((n) => (
            <NeedRow key={n.id} n={n} hint={!hintSeen && n.id === firstSlider} />
          ))}
          <AddNeed />
        </div>
      </section>

      {mode === 'stay' && <StaysList />}
    </div>
  );
}

/** "14 shuls", "3 of 8 stores": says what the list holds and how many count. */
export function useCountLabel(id: NeedId) {
  const counted = useStore((s) => s.counted);
  const def = NEEDS[id];
  return useMemo(() => {
    const groups = placeGroups(id);
    const total = groups.length;
    const on = groups.filter((g) => placeCounts(g[0], counted)).length;
    const noun = total === 1 ? def.one : def.many;
    return { on, total, text: on === total ? `${total} ${noun}` : `${on} of ${total} ${noun}` };
  }, [id, counted, def]);
}

function NeedRow({ n, hint }: { n: NeedSetting; hint: boolean }) {
  const def = NEEDS[n.id];
  const set = useStore((s) => s.set);
  const setMin = useStore((s) => s.setMin);
  const removeNeed = useStore((s) => s.removeNeed);
  const hoverNeed = useStore((s) => s.hoverNeed);
  const count = useCountLabel(n.id);
  const pct = ((n.min - MIN_MINUTES) / (MAX_MINUTES - MIN_MINUTES)) * 100;

  return (
    <div
      className={`need ${hoverNeed === n.id ? 'hot' : ''}`}
      onMouseEnter={() => set({ hoverNeed: n.id })}
      onMouseLeave={() => set({ hoverNeed: null })}
    >
      <span className={`need-ic ${def.area ? 'need-ic-eruv' : ''}`}>
        <def.Icon size={18} />
      </span>
      <div className="need-body">
        <div className="need-top">
          <span className="need-label">{def.label}</span>
          {def.area ? (
            <span
              className="need-info"
              tabIndex={0}
              title="There's no eruv map for this area yet, so this doesn't hide any homes. Check with the local eruv."
              aria-label="About the eruv"
            >
              <Info size={14} /> {eruvMapped() ? 'Mapped' : 'No map yet'}
            </span>
          ) : (
            <button
              type="button"
              className={`need-count ${count.on === 0 ? 'bad' : ''}`}
              title={`Choose which ${def.many} count`}
              onClick={() => set({ pickerNeed: n.id, hoverNeed: null })}
            >
              {count.text}
              <ChevronRight size={13} />
            </button>
          )}
          <IconButton label={`Remove ${def.label.toLowerCase()}`} className="need-x" onClick={() => removeNeed(n.id)}>
            <X size={15} />
          </IconButton>
        </div>
        {!def.area && (
          <div className="slider-row">
            <input
              type="range"
              className={`slider ${hint ? 'pulse' : ''}`}
              min={MIN_MINUTES}
              max={MAX_MINUTES}
              step={1}
              value={n.min}
              title="Longest walk you'd take"
              aria-label={`${def.label}: longest walk in minutes`}
              aria-valuetext={`${n.min} minutes`}
              style={{ ['--pct' as string]: `${pct}%` }}
              onChange={(e) => setMin(n.id, Number(e.target.value))}
            />
            <span className="need-min">{n.min} min</span>
          </div>
        )}
      </div>
    </div>
  );
}

function AddNeed() {
  const needs = useStore((s) => s.needs[s.mode]);
  const addNeed = useStore((s) => s.addNeed);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const available = NEED_ORDER.filter((id) => !needs.some((n) => n.id === id) && (id !== 'eruv' || eruvMapped()));
  if (available.length === 0) return null;

  return (
    <div className={`add-wrap ${needs.length ? '' : 'alone'}`} ref={ref}>
      <button type="button" className="add-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="add-ic"><Plus size={16} /></span>
        {needs.length ? 'Add something else' : 'Add what you need nearby'}
      </button>
      {open && (
        <div className="add-menu" role="menu">
          {available.map((id) => {
            const d = NEEDS[id];
            return (
              <button key={id} type="button" role="menuitem" onClick={() => { addNeed(id); setOpen(false); }}>
                <d.Icon size={17} />
                <span>{d.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const PICK_LIMIT = 60;
const STAY_LIMIT = 30;

function StaysList() {
  const [all, setAll] = useState(false);
  const a = useAnalysis();
  const sel = useStore((s) => s.sel);
  const select = useStore((s) => s.select);
  const flyTo = useStore((s) => s.flyTo);
  const set = useStore((s) => s.set);
  const hasShul = a.needs.some((n) => n.id === 'shul');

  return (
    <section className="panel-sec">
      <div className="sec-label">Places to stay</div>
      <ul className="stays">
        {(all ? a.stays : a.stays.slice(0, STAY_LIMIT)).map((s) => {
          const p = s.place;
          const on = sel?.kind === 'place' && sel.id === p.id;
          const shul = hasShul && Number.isFinite(s.shulMin) ? `${Math.max(1, Math.round(s.shulMin))} min to shul` : p.addr;
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`stay ${on ? 'on' : ''}`}
                title="Show walk times"
                onMouseEnter={() => set({ hoverPlace: p.id })}
                onMouseLeave={() => set({ hoverPlace: null })}
                onClick={() => { select({ kind: 'place', id: p.id }); flyTo(p.x, p.y, 1.6); }}
              >
                <span className={`stay-mark ${s.misses === 0 ? 'fit' : s.misses === 1 ? 'near' : ''}`} aria-hidden="true" />
                <span className="stay-text">
                  <span className="stay-name">{p.name}</span>
                  <span className="stay-sub">{p.kind} · {shul}</span>
                </span>
                <span className="stay-status">{s.misses === 0 ? 'Fits' : s.misses === 1 ? 'Misses 1' : `Misses ${s.misses}`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {!all && a.stays.length > STAY_LIMIT && (
        <button type="button" className="link-btn stays-more" onClick={() => setAll(true)}>
          Show all {a.stays.length.toLocaleString()}
        </button>
      )}
    </section>
  );
}

/** Counts of homes that fit, plus the one change that would add the most. */
export function Summary({ variant = 'full' }: { variant?: 'full' | 'counts' | 'tip' }) {
  const a = useAnalysis();
  const mode = useStore((s) => s.mode);
  const setMin = useStore((s) => s.setMin);
  const setPace = useStore((s) => s.setPace);
  const set = useStore((s) => s.set);
  const flyTo = useStore((s) => s.flyTo);
  const mobile = useMobile();
  const cls = `summary ${variant === 'counts' ? 'counts' : variant === 'tip' ? 'tip-only' : ''}`;
  const ready = a.needs.length > 0 && !a.pending && !a.error;

  // "Show me" visits the best areas in turn, so nobody has to scan a whole borough for the gold.
  const [next, setNext] = useState(0);
  useEffect(() => setNext(0), [a.hotspots]);
  const spot = a.hotspots[next % Math.max(1, a.hotspots.length)];
  const showMe = mode === 'home' && ready && spot && (
    <button type="button" className="show-me" title={a.fit ? 'Zoom to where the most homes fit' : 'Zoom to where homes come closest'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => { flyTo(spot.x, spot.y, mobile ? 0.55 : 0.85); setNext((n) => n + 1); }}>
      <LocateFixed size={14} /> {next === 0 ? 'Show me' : 'Next area'}
    </button>
  );

  const s = mode === 'home' && ready ? a.suggestion : null;
  let tip: React.ReactNode = null;
  if (s?.kind === 'minutes') tip = (
    <button type="button" className="tip" title="Apply this change" onClick={() => setMin(s.need, s.min)}>
      <span>Try {NEEDS[s.need].label.toLowerCase()} at {s.min} min</span>
      <span className="tip-gain">+{s.gain.toLocaleString()} homes</span>
    </button>
  );
  else if (s?.kind === 'pace') tip = (
    <button type="button" className="tip" title="Apply this change" onClick={() => setPace(s.pace)}>
      <span>Try the "Just me" walking pace</span>
      <span className="tip-gain">+{s.gain.toLocaleString()} homes</span>
    </button>
  );
  else if (s?.kind === 'pick') tip = (
    <button type="button" className="tip" title="Open the list" onClick={() => set({ pickerNeed: s.need, sheetOpen: true })}>
      <span>No {NEEDS[s.need].many} are ticked</span>
      <span className="tip-gain">Choose</span>
    </button>
  );
  if (variant === 'tip') return tip ? <div className={cls}>{tip}</div> : null;

  let counts;
  if (a.needs.length === 0) {
    counts = <span className="sum-item muted">Nothing picked yet</span>;
  } else if (!ready) {
    counts = <span className="sum-item muted">{a.error ? 'Walks unavailable' : 'Checking your list…'}</span>;
  } else if (mode === 'stay') {
    const fit = a.stays.filter((x) => x.misses === 0).length;
    counts = <span className="sum-item"><Swatch kind="fit" /><b>{fit}</b> of {a.stays.length} places to stay fit</span>;
  } else if (a.fit === 0) {
    counts = (
      <>
        <span className="sum-item">No home fits all</span>
        <span className="sum-item muted" title="Homes that miss one thing on your list"><Swatch kind="near" /><b>{a.near.toLocaleString()}</b> almost</span>
      </>
    );
  } else {
    counts = (
      <>
        <span className="sum-item" title="Homes that fit your whole list"><Swatch kind="fit" /><b>{a.fit.toLocaleString()}</b> {a.fit === 1 ? 'home fits' : 'homes fit'}</span>
        <span className="sum-item muted" title="Homes that miss one thing on your list"><Swatch kind="near" /><b>{a.near.toLocaleString()}</b> almost</span>
      </>
    );
  }

  return (
    <div className={cls} aria-live="polite">
      <div className="sum-row">{counts}{showMe}</div>
      {variant === 'full' && tip}
    </div>
  );
}

function PlacePicker({ need }: { need: NeedId }) {
  const def = NEEDS[need];
  const counted = useStore((s) => s.counted);
  const setCounted = useStore((s) => s.setCounted);
  const setAllCounted = useStore((s) => s.setAllCounted);
  const set = useStore((s) => s.set);
  const [q, setQ] = useState('');
  const groups = placeGroups(need);
  const text = q.trim().toLowerCase();
  const matches = text ? groups.filter((g) => g[0].name.toLowerCase().includes(text)) : groups;
  // Long lists (thousands of schools in a borough) show the first rows; search finds the rest.
  const shown = matches.slice(0, PICK_LIMIT);
  const onCount = groups.filter((g) => placeCounts(g[0], counted)).length;
  const all = onCount === groups.length;

  const back = () => set({ pickerNeed: null, hoverPlace: null });

  return (
    <div className="panel-scroll picker">
      <div className="picker-head">
        <IconButton label="Back to your list" onClick={back}><ChevronLeft size={20} /></IconButton>
        <div className="picker-title">
          <def.Icon size={18} />
          <span>Which {def.many} count?</span>
        </div>
      </div>
      {def.guessed && (
        <p className="picker-note"><Info size={14} /> Picked by name. Tick any you trust.</p>
      )}
      <div className="picker-tools">
        {groups.length > 7 ? (
          <label className="mini-search">
            <Search size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a ${def.one}`} aria-label={`Find a ${def.one}`} />
          </label>
        ) : (
          <span className="picker-count">{onCount} of {groups.length}</span>
        )}
        <button type="button" className="link-btn" onClick={() => setAllCounted(need, !all)}>
          {all ? 'Untick all' : 'Tick all'}
        </button>
      </div>
      <ul className="pick-list">
        {shown.map((g) => {
          const p = g[0];
          const on = placeCounts(p, counted);
          return (
            <li key={p.id} onMouseEnter={() => set({ hoverPlace: p.id })} onMouseLeave={() => set({ hoverPlace: null })}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                className="pick"
                onClick={() => g.forEach((x) => setCounted(x.id, !on))}
              >
                <Check checked={on} />
                <span className="pick-text">
                  <span className="pick-name">{p.name}</span>
                  <span className="pick-sub">{p.addr}</span>
                </span>
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="empty-line">No match.</li>}
        {matches.length > shown.length && (
          <li className="empty-line">{shown.length} of {matches.length.toLocaleString()} shown. Search to find others.</li>
        )}
      </ul>
      <button type="button" className="btn btn-primary picker-done" onClick={back}>Done</button>
    </div>
  );
}
