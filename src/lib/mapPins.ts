import type { Place } from '../data/city';

export type Pin = { p: Place; ghost: boolean };
export type VisiblePin = Pin & { x: number; y: number; count: number };

/** Keep nearby pins readable at borough scale; zooming reveals individual places. */
export function visiblePins(
  pins: Pin[], view: { cx: number; cy: number; z: number },
  size: { w: number; h: number } | null, preserve: Set<string>,
): VisiblePin[] {
  if (!size) return [];
  const groups = new Map<string, VisiblePin>();
  const cell = 40 / view.z;
  for (const pin of pins) {
    const { x, y } = pin.p;
    if (Math.abs(x - view.cx) > (size.w / 2 + 50) / view.z ||
        Math.abs(y - view.cy) > (size.h / 2 + 50) / view.z) continue;
    const key = view.z >= .35 || preserve.has(pin.p.id)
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
