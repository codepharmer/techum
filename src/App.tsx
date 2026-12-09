import { useEffect } from 'react';
import { DetailCard } from './components/DetailCard';
import { MapView } from './components/MapView';
import { Onboarding } from './components/Onboarding';
import { Overlays } from './components/Overlays';
import { PanelBody, Summary } from './components/Panel';
import { Sheet } from './components/Sheet';
import { TopBar } from './components/TopBar';
import { AnalysisProvider } from './lib/analysis';
import { useMobile } from './lib/hooks';
import { useStore } from './state/store';
import { useServerSync } from './lib/sync';

export default function App() {
  useServerSync();
  const mobile = useMobile();
  const mode = useStore((s) => s.mode);
  const onboarded = useStore((s) => s.onboarded);
  const sel = useStore((s) => s.sel);
  const syncError = useStore((s) => s.syncError);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (e.key !== 'Escape' || s.overlay) return;
      if (s.sel) s.select(null);
      else if (s.pickerNeed) s.set({ pickerNeed: null });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  return (
    <AnalysisProvider>
      <div className={`app mode-${mode} ${mobile ? 'is-mobile' : ''}`} inert={!onboarded}>
        <TopBar mobile={mobile} />
        {syncError && <div className="sync-error" role="alert">{syncError} Changes remain on this device.
          <button onClick={() => location.reload()}>Reload to reconnect</button></div>}
        <main className="stage">
          {!mobile && (
            <aside className="panel" aria-label="Your list">
              <PanelBody />
              <Summary />
            </aside>
          )}
          <div className="map-area">
            <MapView mobile={mobile} />
            {!mobile && sel && (
              <div className="card-dock" key={sel.kind + String(sel.id)}>
                <DetailCard />
              </div>
            )}
          </div>
          {mobile && <Sheet />}
        </main>
      </div>
      <Overlays />
      {!onboarded && <Onboarding />}
      <Toast />
    </AnalysisProvider>
  );
}

function Toast() {
  const toast = useStore((s) => s.toastMsg);
  const set = useStore((s) => s.set);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => set({ toastMsg: null }), 2200);
    return () => clearTimeout(t);
  }, [toast, set]);
  if (!toast) return null;
  return (
    <div className="toast" role="status" key={toast.id}>
      {toast.text}
    </div>
  );
}
