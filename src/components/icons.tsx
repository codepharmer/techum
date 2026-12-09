import type { ComponentType, SVGProps } from 'react';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & {
  size?: number | string;
  strokeWidth?: number | string;
};
export type IconType = ComponentType<IconProps>;

function base({ size = 24, strokeWidth = 2, ...rest }: IconProps) {
  return {
    xmlns: 'http://www.w3.org/2000/svg',
    width: rest.width ?? size,
    height: rest.height ?? size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    ...rest,
  };
}

/** Shul: Magen David. */
export function ShulIcon(props: IconProps) {
  return (
    <svg {...base({ strokeWidth: 1.9, ...props })}>
      <path d="M12 3.2 19.6 16.4H4.4Z" />
      <path d="M12 20.8 4.4 7.6h15.2Z" />
    </svg>
  );
}

/** Shabbos: two candles. */
export function CandlesIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M7 21v-9.5h3V21M14 21v-9.5h3V21M4 21h16" />
      <path d="M8.5 8.6c-1.1 0-1.7-.8-1.7-1.7 0-1.2 1.7-3.1 1.7-3.1s1.7 1.9 1.7 3.1c0 .9-.6 1.7-1.7 1.7ZM15.5 8.6c-1.1 0-1.7-.8-1.7-1.7 0-1.2 1.7-3.1 1.7-3.1s1.7 1.9 1.7 3.1c0 .9-.6 1.7-1.7 1.7Z" />
    </svg>
  );
}

/** Eruv: two poles and the line between them. */
export function EruvIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M5 21V5M19 21V5" />
      <path d="M5 7c4.5 3 9.5 3 14 0" />
      <path d="M3 21h4M17 21h4" />
    </svg>
  );
}

/** Brand mark: the techum (a bounded square) with your home in it. */
export function LogoMark({ size = 28, ...rest }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" {...rest}>
      <rect width="32" height="32" rx="8" fill="var(--ink)" />
      <rect x="7" y="7" width="18" height="18" rx="5" fill="none" stroke="var(--paper)" strokeWidth="2.2" />
      <circle cx="16" cy="16" r="3.4" fill="var(--gold-bright)" />
    </svg>
  );
}
