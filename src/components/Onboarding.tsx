import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, House, Search } from 'lucide-react';
import { TOWNS, townHasEruv } from '../data/city';
import { NEEDS, PACES, type Mode, type NeedId, type Pace } from '../data/needs';
import { useStore } from '../state/store';
import { CandlesIcon, LogoMark } from './icons';
import { Segmented } from './ui';

const PICKS: Record<Mode, NeedId[]> = {
  home: ['shul', 'eruv', 'grocery', 'school', 'park', 'mikvah', 'bus', 'pharmacy', 'food'],
  stay: ['shul', 'eruv', 'food', 'bakery', 'park', 'train'],
};
const DEFAULT_PICKS: Record<Mode, NeedId[]> = {
  home: ['shul', 'grocery', 'school', 'park'],
  stay: ['shul', 'food'],
};

export function Onboarding() {
  const finish = useStore((s) => s.finishOnboarding);
  const storedPace = useStore((s) => s.pace);
  const storedTown = useStore((s) => s.town);
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<Mode>('home');
  const [town, setTown] = useState('');
  const [picks, setPicks] = useState<NeedId[]>(DEFAULT_PICKS.home);
  const [pace, setPace] = useState<Pace>(storedPace);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    cardRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, [step]);

  const chooseMode = (m: Mode) => {
    setMode(m);
    setPicks(DEFAULT_PICKS[m]);
    setStep(1);
  };
  const chooseTown = (t: string) => {
    setTown(t);
    setStep(2);
  };
  const done = () => finish({ mode, town: TOWNS.includes(town) ? town : storedTown, pace, picks });
  const skip = () => finish({ mode, town: TOWNS.includes(town) ? town : storedTown, pace, picks: DEFAULT_PICKS[mode] });
  const towns = TOWNS.filter((t) => t.toLowerCase().includes(town.trim().toLowerCase()));

  return (
    <div className="onb-scrim">
      <div className="onb" ref={cardRef} role="dialog" aria-modal="true" aria-label="Get started">
        <div className="onb-top">
          {step > 0 ? (
            <button type="button" className="onb-back" onClick={() => setStep(step - 1)} aria-label="Back">
              <ChevronLeft size={20} />
            </button>
          ) : <span />}
          <div className="dots" aria-hidden="true">
            {[0, 1, 2].map((i) => <span key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />)}
          </div>
          <button type="button" className="link-btn" onClick={skip}>Skip</button>
        </div>

        {step === 0 && (
          <div className="onb-step" key="s0">
            <div className="onb-brand">
              <LogoMark size={52} />
              <span className="onb-word">techum</span>
            </div>
            <h1 className="onb-title">Everything you need, a walk away.</h1>
            <div className="mode-cards">
              <button type="button" className="mode-card" onClick={() => chooseMode('home')}>
                <span className="mode-ic"><House size={22} /></span>
                <span className="mode-text">
                  <span className="mode-name">Find a home</span>
                  <span className="mode-sub">Find blocks within a walk of your synagogue, school and stores</span>
                </span>
                <ArrowRight size={18} className="mode-go" />
              </button>
              <button type="button" className="mode-card" onClick={() => chooseMode('stay')}>
                <span className="mode-ic"><CandlesIcon size={22} /></span>
                <span className="mode-text">
                  <span className="mode-name">Shabbos stay</span>
                  <span className="mode-sub">Compare walks from hotels to your shul and kosher food</span>
                </span>
                <ArrowRight size={18} className="mode-go" />
              </button>
            </div>
            <button
              type="button"
              className="link-btn onb-address"
              onClick={() => {
                finish({ mode: 'home', town: storedTown, pace, picks: DEFAULT_PICKS.home });
                setTimeout(() => document.querySelector<HTMLInputElement>('.search-field input')?.focus(), 60);
              }}
            >
              Have an address? Check it
            </button>
          </div>
        )}

        {step === 1 && (
          <div className="onb-step" key="s1">
            <h1 className="onb-title">Where?</h1>
            <label className="onb-search">
              <Search size={18} />
              <input
                data-autofocus
                value={town}
                onChange={(e) => setTown(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && towns[0] && chooseTown(towns[0])}
                placeholder="Town or neighborhood"
                aria-label="Town or neighborhood"
              />
            </label>
            <p className="muted" role="status">
              {towns.length ? 'Choose an area mapped with Overture Maps. Nearby streets are included.'
                : 'We haven’t mapped that area yet.'}
            </p>
            <div className="chips">
              {!towns.length && (
                <button type="button" className="chip" onClick={() => setTown('')}>Show all areas</button>
              )}
              {towns.map((t) => (
                <button type="button" key={t} className="chip" onClick={() => chooseTown(t)}>{t}</button>
              ))}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="onb-step" key="s2">
            <h1 className="onb-title">What should be a walk away?</h1>
            <div className="chips chips-needs" role="group" aria-label="Needs">
              {/* A requirement that can't be checked would empty the map, so it's offered only where mapped. */}
              {PICKS[mode].filter((id) => id !== 'eruv' || townHasEruv(town || storedTown)).map((id) => {
                const d = NEEDS[id];
                const on = picks.includes(id);
                return (
                  <button
                    type="button"
                    key={id}
                    className={`chip chip-need ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    onClick={() => setPicks((p) => (on ? p.filter((x) => x !== id) : [...p, id]))}
                  >
                    <d.Icon size={16} /> {d.label}
                  </button>
                );
              })}
            </div>
            <div className="onb-sub">Who's walking?</div>
            <Segmented
              label="Who's walking"
              value={pace}
              onChange={setPace}
              options={PACES.map((p) => ({ id: p.id, label: p.label, title: p.hint }))}
            />
            <button type="button" className="btn btn-primary btn-lg onb-go" onClick={done}>
              Show me the map <ArrowRight size={18} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
