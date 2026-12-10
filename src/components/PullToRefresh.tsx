import { useEffect, useRef, type RefObject } from 'react';
import { RefreshCw } from 'lucide-react';

/** How far the spinner travels before letting go reloads. */
const READY = 64;

/** Pulling the top bar down reloads the page, the way phones refresh everywhere else.
 *  The map keeps its own drag, so the pull starts on the bar. Styles are set directly: no renders mid-pull. */
export function PullToRefresh({ from }: { from: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = from.current, dot = ref.current;
    if (!bar || !dot) return;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let shown = 0;
    const show = (px: number) => {
      shown = px;
      dot.style.transform = `translate(-50%, ${px}px)`;
      dot.style.opacity = String(Math.min(1, px / 24));
      dot.style.setProperty('--turn', `${px * 4}deg`);
      dot.classList.toggle('ready', px >= READY);
    };
    const down = (e: TouchEvent) => {
      // Lists that open from the bar scroll on their own, and a focused search box is for typing.
      const busy = (e.target as Element).closest('.pop') || document.activeElement?.tagName === 'INPUT';
      start = e.touches.length === 1 && !busy ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      pulling = false;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x, dy = e.touches[0].clientY - start.y;
      if (!pulling) {
        if (Math.hypot(dx, dy) < 8) return;
        if (dy < Math.abs(dx)) { start = null; return; }
        pulling = true;
        dot.classList.add('pulling');
      }
      if (e.cancelable) e.preventDefault();
      show(Math.min(READY * 1.4, Math.max(0, dy) * 0.55));
    };
    const up = () => {
      start = null;
      if (!pulling) return;
      pulling = false;
      dot.classList.remove('pulling');
      if (shown < READY) { show(0); return; }
      dot.classList.add('reloading');
      setTimeout(() => location.reload(), 150);
    };
    bar.addEventListener('touchstart', down, { passive: true });
    bar.addEventListener('touchmove', move, { passive: false });
    bar.addEventListener('touchend', up);
    bar.addEventListener('touchcancel', up);
    return () => {
      bar.removeEventListener('touchstart', down);
      bar.removeEventListener('touchmove', move);
      bar.removeEventListener('touchend', up);
      bar.removeEventListener('touchcancel', up);
    };
  }, [from]);
  return <div ref={ref} className="ptr" aria-hidden="true"><RefreshCw size={18} /></div>;
}
