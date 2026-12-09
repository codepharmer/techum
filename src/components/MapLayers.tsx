/** The light SVG layers drawn over the WebGL map: street names, pins and the hover tip. */
import { memo } from 'react';
import { LABELS, type Place } from '../data/city';
import { HOTEL_ICON, NEEDS } from '../data/needs';
import type { VisiblePin } from '../lib/mapPins';

export type Window = { x0: number; y0: number; x1: number; y1: number };

/** Street names inside the current window, longest streets first, capped so text never piles up. */
export const Labels = memo(function Labels({ z, win }: { z: number; win: Window }) {
  if (z < 0.3) return null;
  const shown = [];
  for (const [name, x, y, angle, length] of LABELS) {
    if (x < win.x0 || x > win.x1 || y < win.y0 || y > win.y1) continue;
    if (length * z < 140) continue;
    shown.push(
      <text key={name} className="street-label" transform={`translate(${x} ${y}) rotate(${angle})`}
        textAnchor="middle" dy="0.35em">{name}</text>,
    );
    if (shown.length >= 90) break;
  }
  return <g className="labels" style={{ fontSize: 10.5 / z, strokeWidth: 3.2 / z }}>{shown}</g>;
});

export type PinState = {
  sel: string | null; hoverPlace: string | null; hoverPin: string | null; focusCat: string | null;
  routeTargets: Map<string, string>; routeNeed: string | null; origin: boolean; stayMiss: Map<string, number>;
};

export const PinLayer = memo(function PinLayer({ pins, z, state, onCluster }: {
  pins: VisiblePin[]; z: number; state: PinState; onCluster: (x: number, y: number) => void;
}) {
  const { sel, hoverPlace, hoverPin, focusCat, routeTargets, routeNeed, origin, stayMiss } = state;
  return (
    <g className="pins">
      {pins.map(({ p, ghost, x, y, count }) => {
        if (count > 1) return (
          <g key={p.id} className="pin-cluster" transform={`translate(${x} ${y}) scale(${1 / z})`} role="button" tabIndex={0}
            aria-label={`Zoom into ${count} places`}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onCluster(x, y); }
            }}>
            <circle r={15} /><text textAnchor="middle" dominantBaseline="central">{count}</text>
          </g>
        );
        return <Pin key={p.id} p={p} ghost={ghost} z={z}
          isSel={sel === p.id} target={routeTargets.has(p.id)}
          hl={sel === p.id || hoverPlace === p.id || hoverPin === p.id || (routeNeed !== null && routeTargets.get(p.id) === routeNeed)}
          focusCat={focusCat} origin={origin} misses={stayMiss.get(p.id)} />;
      })}
    </g>
  );
});

function Pin({ p, ghost, z, isSel, target, hl, focusCat, origin, misses }: {
  p: Place; ghost: boolean; z: number; isSel: boolean; target: boolean; hl: boolean;
  focusCat: string | null; origin: boolean; misses: number | undefined;
}) {
  const def = p.cat === 'hotel' ? null : NEEDS[p.cat];
  const Icon = def ? def.Icon : HOTEL_ICON;
  const focused = focusCat === p.cat;
  const dim = (focusCat && !focused && p.cat !== 'hotel') || (origin && !target && !isSel && p.cat !== 'hotel');
  const quiet = def?.quiet && !hl && !focused && !target;
  const stayCls = p.cat === 'hotel' ? (misses === 0 ? 'stay-fit' : misses === 1 ? 'stay-near' : 'stay-none') : '';
  const showLabel = hl || (z >= 1.6 && !quiet) || (focused && z >= 1.1);
  return (
    <g className={`pin pin-${p.cat} ${ghost ? 'ghost' : ''} ${hl ? 'hl' : ''} ${target ? 'target' : ''} ${dim ? 'dim' : ''} ${quiet ? 'quiet' : ''} ${stayCls}`}
      transform={`translate(${p.x} ${p.y}) scale(${1 / z})`}>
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
      {showLabel && <text className="pin-label" x={quiet ? 9 : 17} y={4}>{p.name}</text>}
    </g>
  );
}

/** Hovering a home says what a click will show: the address and whether it fits. */
export function HomeTip({ addr, status, text, x, y, flip }: {
  addr: string; status: 'fit' | 'near' | 'none' | null; text: string; x: number; y: number; flip: boolean;
}) {
  return (
    <div className={`map-tip ${flip ? 'flip' : ''}`} style={{ left: x, top: y }} aria-hidden="true">
      <span className="map-tip-addr">{addr}</span>
      {status && (
        <span className="map-tip-status">
          <span className={`swatch swatch-${status}`} />
          {text}
        </span>
      )}
    </div>
  );
}
