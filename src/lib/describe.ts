import { PLACE_BY_ID, home, homeIndexOf, insideEruv, type Door } from '../data/city';

export type Spot = {
  key: string;
  title: string;
  sub: string;
  x: number;
  y: number;
  door: Door;
  inEruv: boolean | null;
};

/** A saved spot is a home ("h:12") or a place to stay ("p:hotel-70"). */
export function describeKey(key: string): Spot | null {
  if (key.startsWith('h:')) {
    const index = homeIndexOf(key.slice(2));
    const h = index === undefined ? null : home(index);
    return h ? { key, title: h.addr, sub: 'Home', x: h.cx, y: h.cy, door: h.door, inEruv: h.inEruv } : null;
  }
  const p = PLACE_BY_ID.get(key.slice(2));
  return p
    ? { key, title: p.name, sub: p.kind ?? '', x: p.x, y: p.y, door: p.door, inEruv: insideEruv(p.x, p.y) }
    : null;
}
