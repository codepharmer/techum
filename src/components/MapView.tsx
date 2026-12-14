import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { House, Maximize, Minus, Plus } from 'lucide-react';
import {
  ERUV, GEO, PLACES, PLACE_BY_ID, WORLD, META, home, homeAddress, homeAttributesReady, homePath, originKey,
  type Place, type Point,
} from '../data/city';
import { NEEDS, type NeedId } from '../data/needs';
import { useAnalysis } from '../lib/analysis';
import { prefersReducedMotion } from '../lib/hooks';
import { nearestFrom, placeCounts, placesFor } from '../lib/walk';
import { useStore } from '../state/store';
import { api } from '../lib/api';
import { visiblePins, type Pin, type VisiblePin } from '../lib/mapPins';
import { MapGl } from '../lib/mapGl';
import { hitHome } from '../lib/mapHit';
import { HomeTip, Labels, PinIcons, PinLayer, type PinState, type Window } from './MapLayers';

type View = { cx: number; cy: number; z: number };
type Size = { w: number; h: number };
type Route = { need: string; place: Place; meters: number; pts: string };

const MAX_Z = 5;
const VIEW_KEY = 'techum-view';

/** The view saved when this tab last left the page, if it was on the same town. */
function restoredView(): View | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? 'null');
    sessionStorage.removeItem(VIEW_KEY);
    return v?.town === META.id && [v.cx, v.cy, v.z].every(Number.isFinite) ? { cx: v.cx, cy: v.cy, z: v.z } : null;
  } catch { return null; }
}

export function MapView({ mobile }: { mobile: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glRef = useRef<MapGl | null>(null);
  const [glError, setGlError] = useState('');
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
    return { z, cx: Math.min(WORLD.w, Math.max(0, v.cx)), cy: Math.min(WORLD.h, Math.max(0, v.cy)) };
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
    const kept = restoredView();
    setView(kept ? clampView(kept) : homeView(size));
  }, [size, homeView, clampView]);

  // A refresh keeps the map where it was: the view is kept for this tab only, and used once.
  useEffect(() => {
    const keep = () => sessionStorage.setItem(VIEW_KEY, JSON.stringify({ town: META.id, ...viewRef.current }));
    addEventListener('pagehide', keep);
    return () => removeEventListener('pagehide', keep);
  }, []);

  // Pointer events can arrive faster than the screen refreshes; apply at most one view per frame.
  const frame = useRef(0);
  const nextView = useRef<View | null>(null);
  const setViewSoon = useCallback((v: View) => {
    nextView.current = v;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (nextView.current) setView(nextView.current);
      nextView.current = null;
    });
  }, []);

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
      anim.current = requestAnimationFrame(step);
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

  const origin = useMemo(() => {
    if (sel?.kind === 'home') {
      const h = home(sel.id);
      return { door: h.door, x: h.cx, y: h.cy };
    }
    if (sel?.kind === 'place') {
      const p = PLACE_BY_ID.get(sel.id)!;
      if (p.cat === 'hotel') return { door: p.door, x: p.x, y: p.y };
    }
    return null;
  }, [sel]);

  // ---------- WebGL layer ----------
  const focusCat = pickerNeed ?? hoverNeed;
  const glOptions = useRef({ stay: false, dim: false });
  glOptions.current = { stay: mode === 'stay', dim: Boolean(focusCat || origin) };
  const statusRef = useRef(a.status);
  statusRef.current = a.status;
  const draw = () => { if (sizeRef.current) glRef.current?.draw(viewRef.current, sizeRef.current, glOptions.current); };
  useLayoutEffect(() => {
    try {
      const gl = new MapGl(canvasRef.current!, GEO);
      glRef.current = gl;
      gl.setStatus(statusRef.current);
      gl.onRestore = () => { gl.setStatus(statusRef.current); draw(); };
      return () => { gl.dispose(); glRef.current = null; };
    } catch (error) {
      setGlError(error instanceof Error ? error.message : 'The map could not be drawn.');
    }
  }, []); // The geometry is fixed for the life of this map.
  useLayoutEffect(() => { glRef.current?.setStatus(a.status); }, [a.status]);
  // Upload building outlines while the page is idle, so the first zoom-in doesn't pay for it.
  useEffect(() => {
    const warm = () => glRef.current?.warm();
    if ('requestIdleCallback' in window) {
      const id = requestIdleCallback(warm, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 1500);
    return () => clearTimeout(id);
  }, []);
  useLayoutEffect(draw, [view, size, a.status, mode, focusCat, origin]);

  // ---------- what is on the map ----------
  const stayMiss = useMemo(() => new Map(a.stays.map((s) => [s.place.id, s.misses])), [a.stays]);

  // Pins depend on which needs are listed, not on their minutes, so sliders never rebuild them.
  const needIds = a.needs.map((n) => n.id).join(',');
  const pins = useMemo<Pin[]>(() => {
    const out: Pin[] = [];
    const seen = new Set<string>();
    for (const id of needIds ? (needIds.split(',') as NeedId[]) : []) {
      if (NEEDS[id].area) continue;
      for (const p of placesFor(id)) {
        const on = placeCounts(p, counted);
        if (on || pickerNeed === id) { out.push({ p, ghost: !on }); seen.add(p.id); }
      }
    }
    if (mode === 'stay') for (const p of PLACES) if (p.cat === 'hotel') { out.push({ p, ghost: false }); seen.add(p.id); }
    if (sel?.kind === 'place' && !seen.has(sel.id)) out.push({ p: PLACE_BY_ID.get(sel.id)!, ghost: false });
    return out;
  }, [needIds, counted, pickerNeed, mode, sel]);

  const [routeGeometry, setRoutes] = useState<Route[]>([]);
  const routes = routeGeometry.map((r) => ({ ...r,
    ok: r.meters <= (a.needs.find((n) => n.id === r.need)?.min ?? 0) * a.speed,
  }));
  const [routeError, setRouteError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setRoutes([]); setRouteError('');
    if (!origin || a.pending || a.error) return;
    const load = async () => {
      const wanted = a.needs.filter((n) => !NEEDS[n.id].area).map((n) => ({ need: n.id, ...nearestFrom(origin.door, a.counted.get(n.id) ?? []) }))
        .filter((w): w is { need: typeof w.need; place: Place; meters: number } => w.place !== null);
      if (!wanted.length) return;
      await homeAttributesReady();
      if (controller.signal.aborted) return;
      // One request for every line keeps the server on a single warm copy of the street graph.
      const query = new URLSearchParams({ source: originKey(origin.door.index), version: META.version,
        targets: wanted.map((w) => w.place.door.key).join(',') });
      const result = await api<{ routes: ({ points: Point[] } | null)[] }>(`/api/towns/${META.id}/routes?${query}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setRoutes(wanted.flatMap((w, i) => {
        const r = result.routes[i];
        return r ? [{ need: w.need, place: w.place, meters: w.meters, pts: r.points.map((p) => p.join(',')).join(' ') }] : [];
      }));
    };
    load().catch((e: Error) => { if (!controller.signal.aborted) setRouteError(e.message); });
    return () => controller.abort();
  }, [origin, a.counted, a.pending, a.error]);
  const routeTargets = useMemo(() => new Map(routeGeometry.map((r) => [r.place.id, r.need])), [routeGeometry]);

  // Pins and labels use a window two screens wide that only moves in half-screen steps, so a drag
  // usually redraws nothing but the WebGL layer.
  const z = view.z;
  // While a zoom is moving, pins and names keep their current set and CSS rescales them; the set is
  // recomputed once the zoom settles, at quarter-octave steps.
  const [settledZ, setSettledZ] = useState(z);
  useEffect(() => {
    if (z === settledZ) return;
    const timer = setTimeout(() => setSettledZ(z), 160);
    return () => clearTimeout(timer);
  }, [z, settledZ]);
  const zoomStep = Math.pow(2, Math.round(Math.log2(settledZ) * 4) / 4);
  // The window is sized from the zoom step too, so a zoom animation doesn't move it every frame.
  const spanX = size ? size.w / zoomStep : WORLD.w, spanY = size ? size.h / zoomStep : WORLD.h;
  const step = Math.max(spanX, spanY) / 2;
  const qx = Math.floor(view.cx / step), qy = Math.floor(view.cy / step);
  const win = useMemo<Window>(() => {
    const cx = (qx + 0.5) * step, cy = (qy + 0.5) * step;
    return { x0: cx - spanX, x1: cx + spanX, y0: cy - spanY, y1: cy + spanY };
  }, [qx, qy, step, spanX, spanY]);
  const displayedPins = useMemo(() => {
    const preserve = new Set(routeTargets.keys());
    if (sel?.kind === 'place') preserve.add(sel.id);
    if (hoverPlace) preserve.add(hoverPlace);
    const w = win.x1 - win.x0, h = win.y1 - win.y0;
    // Zoomed out, the coloured homes are the answer: place pins wait until you zoom in, except
    // places to stay, the need you point at in the list, and anything selected.
    const overview = zoomStep < 0.35;
    const shown = overview ? pins.filter(({ p }) => p.cat === 'hotel' || p.cat === focusCat || preserve.has(p.id)) : pins;
    return visiblePins(shown, { cx: win.x0 + w / 2, cy: win.y0 + h / 2, z: zoomStep }, { w: w * zoomStep, h: h * zoomStep }, preserve);
  }, [pins, win, zoomStep, routeTargets, sel, hoverPlace, focusCat]);
  const pinState = useMemo<PinState>(() => ({
    sel: sel?.kind === 'place' ? sel.id : null, hoverPlace, hoverPin, focusCat, routeTargets, routeNeed,
    origin: origin !== null, stayMiss,
  }), [sel, hoverPlace, hoverPin, focusCat, routeTargets, routeNeed, origin, stayMiss]);
  const zoomCluster = useCallback((x: number, y: number) => centerOn(x, y, Math.max(0.35, viewRef.current.z * 3)), [centerOn]);

  // ---------- hit testing ----------
  const hitPin = (x: number, y: number): VisiblePin | null => {
    const zz = viewRef.current.z;
    let best: VisiblePin | null = null;
    let bestD = 15;
    for (const pin of displayedPins) {
      const d = Math.hypot(pin.x - x, pin.y - y) * zz;
      if (d < bestD) { bestD = d; best = pin; }
    }
    return best;
  };

  /** After a tap: zoom in when far out so walk lines are readable, else just keep it in view. */
  const ensureVisible = (x: number, y: number) => {
    const s = sizeRef.current!;
    const zz = viewRef.current.z;
    if (zz < 1.2) { centerOn(x, y, 1.6); return; }
    const p = toScreen(x, y);
    const blocked = mobile ? p.y > s.h * 0.42 : p.x > s.w - 400;
    if (blocked) centerOn(x, y, zz);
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
        setHoverHome(pin ? null : hitHome(w.x, w.y, 3 / viewRef.current.z));
        setHoverAt({ x: cx - r.left, y: cy - r.top });
      });
      return;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [p1, p2] = [...pointers.current.values()];
      const r = wrapRef.current!.getBoundingClientRect();
      const pc = pinch.current;
      const zz = Math.min(MAX_Z, Math.max(fitZ(sizeRef.current!) * 0.85, (pc.z0 * Math.hypot(p1.x - p2.x, p1.y - p2.y)) / pc.d0));
      const mx = (p1.x + p2.x) / 2 - r.left - r.width / 2;
      const my = (p1.y + p2.y) / 2 - r.top - r.height / 2;
      setViewSoon(clampView({ z: zz, cx: pc.wx - mx / zz, cy: pc.wy - my / zz }));
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) > 4) {
      d.moved = true;
      setHoverHome(null); setHoverPin(null);
    }
    const zz = viewRef.current.z;
    if (d.moved) setViewSoon(clampView({ z: zz, cx: d.cx - dx / zz, cy: d.cy - dy / zz }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 1) {
      // Finishing a pinch: continue as a drag from the finger that stayed.
      pinch.current = null;
      const [p] = [...pointers.current.values()];
      const v = nextView.current ?? viewRef.current;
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
          if (pin.count > 1) zoomCluster(pin.x, pin.y);
          else {
            select({ kind: 'place', id: pin.p.id });
            ensureVisible(pin.x, pin.y);
          }
          return;
        }
        const found = hitHome(w.x, w.y, (e.pointerType !== 'mouse' ? 14 : 3) / viewRef.current.z);
        if (found !== null) {
          select({ kind: 'home', id: found });
          ensureVisible(GEO.centre[found * 2], GEO.centre[found * 2 + 1]);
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
      const v = nextView.current ?? viewRef.current;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - r.width / 2;
      const py = e.clientY - r.top - r.height / 2;
      const wx = px / v.z + v.cx;
      const wy = py / v.z + v.cy;
      const zz = Math.min(MAX_Z, Math.max(fitZ(sizeRef.current!) * 0.85, v.z * Math.exp(-e.deltaY * 0.0018)));
      setViewSoon(clampView({ z: zz, cx: wx - px / zz, cy: wy - py / zz }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampView, setViewSoon]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const v = viewRef.current;
    const move = 90 / v.z;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-move, 0], ArrowRight: [move, 0], ArrowUp: [0, -move], ArrowDown: [0, move],
    };
    if (moves[e.key]) {
      e.preventDefault();
      animateTo({ ...v, cx: v.cx + moves[e.key][0], cy: v.cy + moves[e.key][1] });
    } else if (e.key === '+' || e.key === '=') animateTo({ ...v, z: v.z * 1.5 });
    else if (e.key === '-') animateTo({ ...v, z: v.z / 1.5 });
  };

  // ---------- render ----------
  const vb = size
    ? `${view.cx - size.w / 2 / z} ${view.cy - size.h / 2 / z} ${size.w / z} ${size.h / z}`
    : `0 0 ${WORLD.w} ${WORLD.h}`;
  const eruvOn = a.needs.some((n) => n.id === 'eruv');
  const selHome = sel?.kind === 'home' ? home(sel.id) : null;
  const selPath = useMemo(() => (sel?.kind === 'home' ? homePath(sel.id) : ''), [sel]);
  const hovered = hoverHome !== null && hoverHome !== (sel?.kind === 'home' ? sel.id : -1) ? hoverHome : null;
  const hoverPath = useMemo(() => (hovered !== null ? homePath(hovered) : ''), [hovered]);
  const cursor = hoverPin || hoverHome !== null ? 'pointer' : 'grab';
  const tipStatus = hovered === null || a.needs.length === 0 || a.misses[hovered] === 255 ? null
    : a.misses[hovered] === 0 ? 'fit' : a.misses[hovered] === 1 ? 'near' : 'none';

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
      <canvas ref={canvasRef} className="map-gl" aria-hidden="true" />
      <svg className="map-svg" viewBox={vb} preserveAspectRatio="xMidYMid meet">
        <PinIcons />
        {eruvOn && ERUV.length > 0 && <polygon className="eruv" points={ERUV.map((p) => p.join(',')).join(' ')} />}
        {hoverPath && <path className="home-hover" d={hoverPath} />}
        {routes.length > 0 && (
          <g className="routes">
            {routes.map((r) => (
              <polyline key={r.need} points={r.pts}
                className={`route ${r.ok ? '' : 'route-bad'} ${routeNeed === r.need ? 'route-on' : ''} ${routeNeed && routeNeed !== r.need ? 'route-off' : ''}`} />
            ))}
          </g>
        )}
        {selPath && <path className="home-sel" d={selPath} />}
        <g style={{ ['--iz' as string]: 1 / z, fontSize: 10.5 / z, strokeWidth: 3.2 / z } as React.CSSProperties}>
          <Labels zoomStep={zoomStep} win={win} />
          <PinLayer pins={displayedPins} zoomStep={zoomStep} state={pinState} onCluster={zoomCluster} />
        </g>
        {selHome && (
          <g className="home-marker" transform={`translate(${selHome.cx} ${selHome.y}) scale(${1 / z})`}>
            <path d="M0 -6 C -4 -10 -14 -14 -14 -25 A 14 14 0 1 1 14 -25 C 14 -14 4 -10 0 -6 Z" />
            <House x={-7.5} y={-32.5} width={15} height={15} strokeWidth={2.2} />
          </g>
        )}
      </svg>

      {(a.pending || a.error) && (
        <div className={`walk-status ${a.error ? 'bad' : ''}`} role={a.error ? 'alert' : 'status'}>
          {a.error ? <>{a.error} <button type="button" onClick={a.retry}>Try again</button></>
            : <><span className="spinner" aria-hidden="true" />Finding walks…</>}
        </div>
      )}
      {glError && <div className="route-error" role="alert">{glError}</div>}
      <div className="map-controls">
        <button className="ctl" aria-label="Zoom in" title="Zoom in" onClick={() => animateTo({ ...viewRef.current, z: viewRef.current.z * 1.6 })}><Plus size={18} /></button>
        <button className="ctl" aria-label="Zoom out" title="Zoom out" onClick={() => animateTo({ ...viewRef.current, z: viewRef.current.z / 1.6 })}><Minus size={18} /></button>
        <button className="ctl" aria-label="Show the whole area" title="Show the whole area" onClick={() => size && animateTo(homeView(size))}><Maximize size={16} /></button>
      </div>
      {hovered !== null && hoverAt && !drag.current && (
        <HomeTip
          addr={homeAddress(hovered)}
          status={tipStatus}
          text={tipStatus === 'fit' ? 'Fits your list'
            : tipStatus === 'near' ? `Misses ${NEEDS[a.needs[a.firstMiss[hovered]].id].label.toLowerCase()}`
              : tipStatus === 'none' ? `Misses ${a.misses[hovered]}` : ''}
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
