import { LogoMark } from './icons';
export function Loading({ text = 'Loading the neighborhood…', error, retry }: {
  text?: string; error?: string; retry?: () => void;
}) {
  return <div className="loading-page" role={error ? 'alert' : 'status'}>
    <LogoMark size={44} /><h1>techum</h1><p>{error || text}</p>
    {retry && <button className="btn btn-primary" onClick={retry}>Try again</button>}
    <a href="https://nosson.ai/founder-tools">Founder’s Toolbox</a>
  </div>;
}
