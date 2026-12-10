import { useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { NEEDS } from '../data/needs';
import { useStore } from '../state/store';
import { DetailCard } from './DetailCard';
import { PanelBody, Summary } from './Panel';
import { ModeSwitch } from './TopBar';

/** Phone layout: a bottom sheet over the map. Peek shows the count and your list. */
export function Sheet() {
  const open = useStore((s) => s.sheetOpen);
  const set = useStore((s) => s.set);
  const sel = useStore((s) => s.sel);
  const select = useStore((s) => s.select);
  const needs = useStore((s) => s.needs[s.mode]);
  const [dragY, setDragY] = useState<number | null>(null);
  const start = useRef<{ y: number; open: boolean } | null>(null);

  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, open };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    setDragY(e.clientY - start.current.y);
  };
  const onUp = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    const dy = s ? e.clientY - s.y : 0;
    setDragY(null);
    if (!s) return;
    // A tap on the handle button is handled by its own click, which screen readers also use.
    if (Math.abs(dy) < 6) { if (!(e.target as HTMLElement).closest('.grab-handle')) set({ sheetOpen: !s.open }); }
    else set({ sheetOpen: dy < 0 });
  };

  const offset = dragY === null ? undefined : `translateY(calc(${open ? '0px' : 'var(--sheet-closed)'} + ${dragY}px))`;

  return (
    <section
      className={`sheet ${open ? 'open' : ''} ${sel ? 'has-sel' : ''} ${dragY !== null ? 'dragging' : ''}`}
      style={offset ? { transform: offset } : undefined}
      aria-label="Your list"
    >
      <div
        className="sheet-grab"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {/* The handle is its own button so the counts beside it stay readable to screen readers. */}
        <button type="button" className="grab-handle" aria-expanded={open}
          aria-label={open ? 'Collapse your list' : 'Expand your list'} onClick={() => set({ sheetOpen: !open })}>
          <span className="grab-bar" />
        </button>
        {sel ? (
          <div className="sheet-peek-row">
            <button
              type="button"
              className="link-btn sheet-back"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => select(null)}
            >
              <ChevronLeft size={16} /> Your list
            </button>
          </div>
        ) : (
          <>
            <Summary variant="counts" />
            {!open && (
              <div className="peek-chips">
                {needs.map((n) => {
                  const d = NEEDS[n.id];
                  return (
                    <span key={n.id} className="peek-chip">
                      <d.Icon size={14} /> {d.area ? 'Eruv' : `${n.min} min`}
                    </span>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
      <div className="sheet-body">
        {sel ? (
          <DetailCard />
        ) : (
          <>
            {/* The best fix sits first, where it's seen as soon as the list opens. */}
            <Summary variant="tip" />
            <div className="sheet-mode"><ModeSwitch size="sm" /></div>
            <PanelBody />
          </>
        )}
      </div>
    </section>
  );
}
