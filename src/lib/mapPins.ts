import type { Place } from '../data/city';

export type Pin = { p: Place; ghost: boolean };
export type VisiblePin = Pin & { x: number; y: number; count: number };

/** Most pins drawn at once; beyond this, nearby pins merge into counted clusters. */
const MAX_PINS = 250;

/** Keep nearby pins readable at borough scale; zooming reveals individual places. */
export function visiblePins(
  pins: Pin[], view: { cx: number; cy: number; z: number },
  size: { w: number; h: number } | null, preserve: Set<string>,
): VisiblePin[] {
  if (!size) return [];
  const inside = pins.filter(({ p }) => Math.abs(p.x - view.cx) <= (size.w / 2 + 50) / view.z &&
    Math.abs(p.y - view.cy) <= (size.h / 2 + 50) / view.z);
  // Dense lists (every school in a borough) cluster even when zoomed in, so the page stays quick.
  const cluster = view.z < .35 || inside.length > MAX_PINS;
  const groups = new Map<string, VisiblePin>();
  const cell = 40 / view.z;
  for (const pin of inside) {
    const { x, y } = pin.p;
    const key = !cluster || preserve.has(pin.p.id)
      ? pin.p.id : `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const group = groups.get(key);
    if (group) {
      group.x = (group.x * group.count + x) / (group.count + 1);
      group.y = (group.y * group.count + y) / (group.count + 1);
      group.count++;
      group.ghost = group.ghost && pin.ghost;
    } else groups.set(key, { ...pin, x, y, count: 1 });
  }
  return [...groups.values()];
}
