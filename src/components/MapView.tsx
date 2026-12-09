import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { House, Maximize, Minus, Plus } from 'lucide-react';
import {
  ERUV, HOMES, PLACES, PLACE_BY_ID, WORLD, ROADS, META, type Place, type Point,
} from '../data/city';
import { HOTEL_ICON, NEEDS } from '../data/needs';
import { useAnalysis } from '../lib/analysis';
import { prefersReducedMotion } from '../lib/hooks';
import { nearestFrom, placeCounts } from '../lib/walk';
import { useStore } from '../state/store';
import { api } from '../lib/api';
import { visiblePins, type Pin, type VisiblePin } from '../lib/mapPins';

type View = { cx: number; cy: number; z: number };
type Size = { w: number; h: number };

const MAX_Z = 5;

export function MapView({ mobile }: { mobile: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View>({ cx: WORLD.w / 2, cy: WORLD.h / 2, z: 0.45 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const a = useAnalysis();
  const mode = useStore((s) => s.mode);
  const sel = useStore((s) => s.sel);
  const select = useStore((s) => s.select);
  const hoverNeed = useStore((s) => s.hoverNeed);
  const hoverPlace = useStore((s) => s.hoverPlace);
  const routeNeed = useStore((s) => s.routeNeed);
  const pickerNeed = useStore((s) => s.pickerNeed);
  const counted = useStore((s) => s.counted);
  const fly = useStore((s) => s.fly);
  const [hoverHome, setHoverHome] = useState<number | null>(null);
  const [hoverPin, setHoverPin] = useState<string | null>(null);
  const [hoverAt, setHoverAt] = useState<{ x: number; y: number } | null>(null);

  // ---------- view math ----------
  const fitZ = (s: Size) => Math.min(s.w / (WORLD.w + 60), s.h / (WORLD.h + 60));
  const clampView = useCallback((v: View): View => {
    const s = sizeRef.current;
    if (!s) return v;
    const z = Math.min(MAX_Z, Math.max(fitZ(s) * 0.85, v.z));
    return {
      z,
      cx: Math.min(WORLD.w, Math.max(0, v.cx)),
      cy: Math.min(WORLD.h, Math.max(0, v.cy)),
    };
  }, []);

  const homeView = useCallback((s: Size): View => {
    if (mobile) {
      // Fill the screen above the sheet with the heart of the neighborhood.
      const z = Math.max(fitZ(s), Math.min(s.w / 700, (s.h - 110) / 1000));
      return { cx: WORLD.w / 2, cy: WORLD.h / 2 + 55 / z, z: Math.min(z, fitZ(s) * 1.5) };
    }
    return { cx: WORLD.w / 2, cy: WORLD.h / 2, z: fitZ(s) };
  }, [mobile]);

  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const inited = useRef(false);
  useEffect(() => {
    if (!size || inited.current) return;
    inited.current = true;
    setView(homeView(size));
  }, [size, homeView]);

  const anim = useRef(0);
  const animateTo = useCallback((t: View) => {
    cancelAnimationFrame(anim.current);
    const from = viewRef.current;
    const to = clampView(t);
    if (prefersReducedMotion()) { setView(to); return; }
    const start = performance.now();
    const dur = 340;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      // Land exactly on the target so floating-point rounding cannot retain a zoom threshold.
      if (k === 1) { setView(to); return; }
      const e = 1 - Math.pow(1 - k, 3);
      setView({
        cx: from.cx + (to.cx - from.cx) * e,
        cy: from.cy + (to.cy - from.cy) * e,
        z: Math.exp(Math.log(from.z) + (Math.log(to.z) - Math.log(from.z)) * e),
      });
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [clampView]);

  /** Center a point, keeping it clear of the detail card (desktop) or the sheet (phone). */
  const centerOn = useCallback((x: number, y: number, z: number) => {
    const s = sizeRef.current;
    if (!s) return;
    const zz = Math.min(MAX_Z, z);
    animateTo(mobile ? { cx: x, cy: y + (s.h * 0.22) / zz, z: zz } : { cx: x + 190 / zz, cy: y, z: zz });
  }, [animateTo, mobile]);

  useEffect(() => {
    if (!fly) return;
    centerOn(fly.x, fly.y, fly.z ?? Math.max(viewRef.current.z, 1.5));
  }, [fly, centerOn]);

  const toWorld = (clientX: number, clientY: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - r.width / 2) / v.z + v.cx, y: (clientY - r.top - r.height / 2) / v.z + v.cy };
  };
  const toScreen = (x: number, y: number) => {
    const s = sizeRef.current!;
    const v = viewRef.current;
    return { x: (x - v.cx) * v.z + s.w / 2, y: (y - v.cy) * v.z + s.h / 2 };
  };

  // ---------- what is on the map ----------
  const stayMiss = useMemo(() => new Map(a.stays.map((s) => [s.place.id, s.misses])), [a.stays]);

  const pins = useMemo<Pin[]>(() => {
    const out: Pin[] = [];
    const seen = new Set<string>();
    for (const n of a.needs) {
      if (NEEDS[n.id].area) continue;
      for (const p of PLACES) {
        if (p.cat !== n.id) continue;
        const on = placeCounts(p, counted);
        if (on || pickerNeed === n.id) { out.push({ p, ghost: !on }); seen.add(p.id); }
      }
    }
    if (mode === 'stay') for (const p of PLACES) if (p.cat === 'hotel') { out.push({ p, ghost: false }); seen.add(p.id); }
    if (sel?.kind === 'place' && !seen.has(sel.id)) out.push({ p: PLACE_BY_ID.get(sel.id)!, ghost: false });
    return out;
  }, [a.needs, counted, pickerNeed, mode, sel]);

  // Origin of the walk lines: the selected home, or a selected place to stay.
  const origin = useMemo(() => {
    if (sel?.kind === 'home') {
      const h = HOMES[sel.id];
      return { door: h.door, x: h.cx, y: h.cy };
    }
    if (sel?.kind === 'place') {
      const p = PLACE_BY_ID.get(sel.id)!;
      if (p.cat === 'hotel') return { door: p.door, x: p.x, y: p.y };
    }
    return null;
  }, [sel]);

  type Route = { need: string; place: Place; meters: number; pts: string };
  const [routeGeometry, setRoutes] = useState<Route[]>([]);
  const routes = routeGeometry.map((r) => ({ ...r,
    ok: r.meters <= (a.needs.find((n) => n.id === r.need)?.min ?? 0) * a.speed,
  }));
  const [routeError, setRouteError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setRoutes([]); setRouteError('');
    if (!origin) return;
    const load = async () => {
      const next = await Promise.all(a.needs.filter((n) => !NEEDS[n.id].area).map(async (n) => {
        const { place, meters } = nearestFrom(origin.door, a.counted.get(n.id) ?? []);
        if (!place) return null;
        const query = new URLSearchParams({ source: origin.door.key, target: place.door.key, version: META.version });
        const result = await api<{ points: Point[] }>(`/api/towns/${META.id}/route?${query}`, { signal: controller.signal });
        return { need: n.id, place, meters, pts: result.points.map((p) => p.join(',')).join(' ') };
      }));
      if (!controller.signal.aborted) setRoutes(next.filter((r): r is NonNullable<typeof r> => r !== null));
    };
    load().catch((e: Error) => { if (!controller.signal.aborted) setRouteError(e.message); });
    return () => controller.abort();
  }, [origin, a.counted]);
  const routeTargets = useMemo(() => new Set(routes.map((r) => r.place.id)), [routes]);
  const displayedPins = useMemo(() => {
    const preserve = new Set(routeTargets);
    if (sel?.kind === 'place') preserve.add(sel.id);
    if (hoverPlace) preserve.add(hoverPlace);
    return visiblePins(pins, view, size, preserve);
  }, [pins, view, size, routeTargets, sel, hoverPlace]);

  // ---------- hit testing ----------
  const hitPin = (x: number, y: number): VisiblePin | null => {
    const z = viewRef.current.z;
    let best: VisiblePin | null = null;
    let bestD = 15;
    for (const pin of displayedPins) {
      const d = Math.hypot(pin.x - x, pin.y - y) * z;
      if (d < bestD) { bestD = d; best = pin; }
    }
    return best;
  };
  /** The home under the pointer, or the nearest one within a finger's width. */
  const hitHome = (x: number, y: number, touch = false): number | null => {
    const z = viewRef.current.z;
    const tol = (touch ? 14 : 3) / z;
    let best: number | null = null;
    let bestD = Infinity;
    for (const h of HOMES) {
      const dx = Math.max(h.x - x, 0, x - (h.x + h.w));
      const dy = Math.max(h.y - y, 0, y - (h.y + h.h));
      const d = Math.hypot(dx, dy);
      if (d <= tol && d < bestD) { bestD = d; best = h.id; }
    }
    return best;
  };

  /** After a tap: zoom in when far out so walk lines are readable, else just keep it in view. */
  const ensureVisible = (x: number, y: number) => {
    const s = sizeRef.current!;
    const z = viewRef.current.z;
    if (z < 1.2) { centerOn(x, y, 1.6); return; }
    const p = toScreen(x, y);
    const blocked = mobile ? p.y > s.h * 0.42 : p.x > s.w - 400;
    if (blocked) centerOn(x, y, z);
  };

  // ---------- pointer handling ----------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const pinch = useRef<{ d0: number; z0: number; wx: number; wy: number } | null>(null);
  const hoverRaf = useRef(0);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    wrapRef.current!.setPointerCapture(e.pointerId);
    cancelAnimationFrame(anim.current);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = viewRef.current;
    if (pointers.current.size === 1) {
      drag.current = { sx: e.clientX, sy: e.clientY, cx: v.cx, cy: v.cy, moved: false };
    } else if (pointers.current.size === 2) {
      const [p1, p2] = [...pointers.current.values()];
      const w = toWorld((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      pinch.current = { d0: Math.hypot(p1.x - p2.x, p1.y - p2.y), z0: v.z, wx: w.x, wy: w.y };
      if (drag.current) drag.current.moved = true;
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) {
      if (e.pointerType !== 'mouse') return;
      const cx = e.clientX, cy = e.clientY;
      cancelAnimationFrame(hoverRaf.current);
      hoverRaf.current = requestAnimationFrame(() => {
        const w = toWorld(cx, cy);
        const pin = hitPin(w.x, w.y);
        const r = wrapRef.current!.getBoundingClientRect();
        setHoverPin(pin?.p.id ?? null);
        setHoverHome(pin ? null : hitHome(w.x, w.y));
        setHoverAt({ x: cx - r.left, y: cy - r.top });
      });
      return;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = viewRef.current;
    if (pointers.current.size === 2 && pinch.current) {
      const [p1, p2] = [...pointers.current.values()];
      const r = wrapRef.current!.getBoundingClientRect();
      const pc = pinch.current;
      const z = Math.min(MAX_Z, Math.max(fitZ(sizeRef.current!) * 0.85, (pc.z0 * Math.hypot(p1.x - p2.x, p1.y - p2.y)) / pc.d0));
      const mx = (p1.x + p2.x) / 2 - r.left - r.width / 2;
      const my = (p1.y + p2.y) / 2 - r.top - r.height / 2;
      setView(clampView({ z, cx: pc.wx - mx / z, cy: pc.wy - my / z }));
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) > 4) d.moved = true;
    if (d.moved) setView(clampView({ z: v.z, cx: d.cx - dx / v.z, cy: d.cy - dy / v.z }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 1) {
      // Finishing a pinch: continue as a drag from the finger that stayed.
      pinch.current = null;
      const [p] = [...pointers.current.values()];
      const v = viewRef.current;
      drag.current = { sx: p.x, sy: p.y, cx: v.cx, cy: v.cy, moved: true };
      return;
    }
    if (pointers.current.size === 0) {
      const d = drag.current;
      drag.current = null;
      pinch.current = null;
      if (d && !d.moved && e.type === 'pointerup') {
        const w = toWorld(e.clientX, e.clientY);
        const pin = hitPin(w.x, w.y);
        if (pin) {
          if (pin.count > 1) centerOn(pin.x, pin.y, Math.max(.35, viewRef.current.z * 3));
          else {
            select({ kind: 'place', id: pin.p.id });
            ensureVisible(pin.x, pin.y);
          }
          return;
        }
        const home = hitHome(w.x, w.y, e.pointerType !== "mouse");
        if (home !== null) {
          select({ kind: 'home', id: home });
          ensureVisible(HOMES[home].cx, HOMES[home].cy);
          return;
        }
        select(null);
      }
    }
  };

  useEffect(() => {
    const el = wrapRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      const v = viewRef.current;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - r.width / 2;
      const py = e.clientY - r.top - r.height / 2;
      const wx = px / v.z + v.cx;
      const wy = py / v.z + v.cy;
      const z = Math.min(MAX_Z, Math.max(fitZ(sizeRef.current!) * 0.85, v.z * Math.exp(-e.deltaY * 0.0018)));
      setView(clampView({ z, cx: wx - px / z, cy: wy - py / z }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampView]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const v = viewRef.current;
    const step = 90 / v.z;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      e.preventDefault();
      animateTo({ ...v, cx: v.cx + moves[e.key][0], cy: v.cy + moves[e.key][1] });
    } else if (e.key === '+' || e.key === '=') animateTo({ ...v, z: v.z * 1.5 });
    else if (e.key === '-') animateTo({ ...v, z: v.z / 1.5 });
  };

  // ---------- render ----------
  const z = view.z;
  const vb = size
    ? `${view.cx - size.w / 2 / z} ${view.cy - size.h / 2 / z} ${size.w / z} ${size.h / z}`
    : `0 0 ${WORLD.w} ${WORLD.h}`;
  const focusCat = pickerNeed ?? hoverNeed;
  const eruvOn = a.needs.some((n) => n.id === 'eruv');
  const selHome = sel?.kind === 'home' ? HOMES[sel.id] : null;
  const hovered = hoverHome !== null && hoverHome !== sel?.id ? HOMES[hoverHome] : null;
  const cursor = hoverPin || hoverHome !== null ? 'pointer' : 'grab';

  return (
    <div
      ref={wrapRef}
      className={`map ${focusCat ? 'map-focus' : ''} ${origin ? 'map-routes' : ''}`}
      style={{ cursor }}
      tabIndex={0}
      role="application"
      aria-label="Map. Drag to move, scroll to zoom, arrow keys to pan."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => { setHoverHome(null); setHoverPin(null); setHoverAt(null); }}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => {
        const w = toWorld(e.clientX, e.clientY);
        const s = sizeRef.current!;
        const nz = Math.min(MAX_Z, viewRef.current.z * 1.8);
        const r = wrapRef.current!.getBoundingClientRect();
        animateTo({ z: nz, cx: w.x - (e.clientX - r.left - s.w / 2) / nz, cy: w.y - (e.clientY - r.top - s.h / 2) / nz });
      }}
    >
      <svg className="map-svg" viewBox={vb} preserveAspectRatio="xMidYMid meet">
        <rect className="land" x={-4000} y={-4000} width={WORLD.w + 8000} height={WORLD.h + 8000} />
        <Base />
        <Homes paths={a.paths} />
        {eruvOn && ERUV.length > 0 && (
          <polygon className="eruv" points={ERUV.map((p) => p.join(',')).join(' ')} />
        )}
        {hovered && <rect className="home-hover" x={hovered.x} y={hovered.y} width={hovered.w} height={hovered.h} />}
        {routes.length > 0 && (
          <g className="routes">
            {routes.map((r) => (
              <polyline
                key={r.need}
                points={r.pts}
                className={`route ${r.ok ? '' : 'route-bad'} ${routeNeed === r.need ? 'route-on' : ''} ${routeNeed && routeNeed !== r.need ? 'route-off' : ''}`}
              />
            ))}
          </g>
        )}
        {selHome && (
          <rect className="home-sel" x={selHome.x} y={selHome.y} width={selHome.w} height={selHome.h} />
        )}
        <Labels z={z} eruvOn={eruvOn} />
        <g className="pins">
          {displayedPins.map(({ p, ghost, x, y, count }) => {
            if (count > 1) return <g key={p.id} className="pin-cluster"
              transform={`translate(${x} ${y}) scale(${1 / z})`} role="button" tabIndex={0}
              aria-label={`Zoom into ${count} places`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault(); e.stopPropagation();
                  centerOn(x, y, Math.max(.35, z * 3));
                }
              }}>
              <circle r={15} /><text textAnchor="middle" dominantBaseline="central">{count}</text>
            </g>;
            const def = p.cat === 'hotel' ? null : NEEDS[p.cat];
            const Icon = def ? def.Icon : HOTEL_ICON;
            const target = routeTargets.has(p.id);
            const isSel = sel?.kind === 'place' && sel.id === p.id;
            const hl = isSel || hoverPlace === p.id || hoverPin === p.id || (routeNeed !== null && target && routes.find((r) => r.place.id === p.id)?.need === routeNeed);
            const focused = focusCat === p.cat;
            const dim = (focusCat && !focused && p.cat !== 'hotel') || (origin && !target && !isSel && p.cat !== 'hotel');
            const quiet = def?.quiet && !hl && !focused && !target;
            const misses = stayMiss.get(p.id);
            const stayCls = p.cat === 'hotel' ? (misses === 0 ? 'stay-fit' : misses === 1 ? 'stay-near' : 'stay-none') : '';
            const showLabel = hl || (z >= 1.6 && !quiet) || (focused && z >= 1.1);
            return (
              <g
                key={p.id}
                className={`pin pin-${p.cat} ${ghost ? 'ghost' : ''} ${hl ? 'hl' : ''} ${target ? 'target' : ''} ${dim ? 'dim' : ''} ${quiet ? 'quiet' : ''} ${stayCls}`}
                transform={`translate(${p.x} ${p.y}) scale(${1 / z})`}
              >
                {quiet ? (
                  <circle r={4.5} className="pin-dot" />
                ) : p.cat === 'hotel' ? (
                  <>
                    <rect x={-13} y={-13} width={26} height={26} rx={8} className="pin-bg" />
                    <Icon x={-8} y={-8} width={16} height={16} strokeWidth={2} className="pin-icon" />
                  </>
                ) : (
                  <>
                    <circle r={hl ? 13 : 11} className="pin-bg" />
                    <Icon x={hl ? -8 : -7} y={hl ? -8 : -7} width={hl ? 16 : 14} height={hl ? 16 : 14} strokeWidth={2.1} className="pin-icon" />
                  </>
                )}
                {showLabel && (
                  <text className="pin-label" x={quiet ? 9 : 17} y={4}>{p.name}</text>
                )}
              </g>
            );
          })}
        </g>
        {selHome && (
          <g className="home-marker" transform={`translate(${selHome.cx} ${selHome.y}) scale(${1 / z})`}>
            <path d="M0 -6 C -4 -10 -14 -14 -14 -25 A 14 14 0 1 1 14 -25 C 14 -14 4 -10 0 -6 Z" />
            <House x={-7.5} y={-32.5} width={15} height={15} strokeWidth={2.2} />
          </g>
        )}
      </svg>

      <div className="map-controls">
        <button className="ctl" aria-label="Zoom in" title="Zoom in" onClick={() => animateTo({ ...viewRef.current, z: viewRef.current.z * 1.6 })}><Plus size={18} /></button>
        <button className="ctl" aria-label="Zoom out" title="Zoom out" onClick={() => animateTo({ ...viewRef.current, z: viewRef.current.z / 1.6 })}><Minus size={18} /></button>
        <button className="ctl" aria-label="Show the whole area" title="Show the whole area" onClick={() => size && animateTo(homeView(size))}><Maximize size={16} /></button>
      </div>
      {hovered && hoverAt && !drag.current && (
        <HomeTip
          addr={hovered.addr}
          status={a.needs.length === 0 ? null : a.misses[hovered.id] === 0 ? 'fit' : a.misses[hovered.id] === 1 ? 'near' : 'none'}
          text={
            a.needs.length === 0
              ? ''
              : a.misses[hovered.id] === 0
                ? 'Fits your list'
                : a.misses[hovered.id] === 1
                  ? `Misses ${NEEDS[a.needs[a.firstMiss[hovered.id]].id].label.toLowerCase()}`
                  : `Misses ${a.misses[hovered.id]}`
          }
          x={hoverAt.x}
          y={hoverAt.y}
          flip={!!size && hoverAt.x > size.w - 230}
        />
      )}
      {routeError && <div className="route-error" role="alert">{routeError}</div>}
      <div className="attribution">
        <a href="https://docs.overturemaps.org/attribution/" target="_blank" rel="noreferrer">© OpenStreetMap contributors · Overture Maps</a>
      </div>
    </div>
  );
}

/** Hovering a home says what a click will show: the address and whether it fits. */
function HomeTip({ addr, status, text, x, y, flip }: {
  addr: string; status: 'fit' | 'near' | 'none' | null; text: string; x: number; y: number; flip: boolean;
}) {
  return (
    <div className={`map-tip ${flip ? 'flip' : ''}`} style={{ left: x, top: y }} aria-hidden="true">
      <span className="map-tip-addr">{addr}</span>
      {status && (
        <span className="map-tip-status">
          <span className={`swatch swatch-${status === 'none' ? 'none' : status}`} />
          {text}
        </span>
      )}
    </div>
  );
}

/** Actual road geometry; crossings are taken from Overture rather than drawn as a grid. */
const Base = memo(function Base() {
  // Three paths keep borough-wide roads from creating hundreds of thousands of DOM nodes.
  const paths = useMemo(() => {
    const groups: Record<string, string[]> = {};
    for (const road of ROADS) {
      const kind = road.kind === 'rail' ? 'real-rail' : road.walkable ? 'real-road' : 'real-road restricted';
      (groups[kind] ??= []).push(road.points.map((p, i) => `${i ? 'L' : 'M'}${p.join(',')}`).join(''));
    }
    return Object.entries(groups).map(([kind, parts]) => ({ kind, d: parts.join('') }));
  }, []);
  return <g className="real-roads">{paths.map(({ kind, d }) => <path key={kind} className={kind} d={d} />)}</g>;
});

const Homes = memo(function Homes({ paths }: { paths: { fit: string; near: string; none: string } }) {
  return (
    <g className="homes">
      <path className="b b-none" d={paths.none} />
      <path className="b b-near" d={paths.near} />
      <path className="b b-fit" d={paths.fit} />
    </g>
  );
});

const Labels = memo(function Labels({ z }: { z: number; eruvOn: boolean }) {
  const seen = new Set<string>();
  return <g className="labels" style={{ fontSize: 10.5 / z, strokeWidth: 3.2 / z }}>
    {z > .35 && ROADS.filter((r) => {
      if (!r.name || seen.has(r.name)) return false;
      seen.add(r.name); return true;
    }).map((r) => {
      const p = r.points[Math.floor(r.points.length / 2)];
      return <text key={r.id} className="street-label" x={p[0]} y={p[1]} textAnchor="middle">{r.name}</text>;
    })}
  </g>;
});
