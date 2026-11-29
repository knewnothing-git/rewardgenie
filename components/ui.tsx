'use client';
import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import type { Card } from '@/lib/recommend';

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

/** Mutable, per-frame voice data. Kept in a ref so the orb animates without re-rendering React. */
export interface VoiceFx {
  level: number; // mic loudness 0..1 while listening
  pulse: number; // performance.now() of the last spoken word
}

// Each blob drifts on its own Lissajous path; numbers are speeds, phases and base scale.
const BLOBS = [
  { a: 0.83, b: 1.21, p: 0.0, s: 1.0 },
  { a: 1.07, b: 0.71, p: 2.1, s: 0.95 },
  { a: 0.61, b: 1.37, p: 4.2, s: 1.05 },
  { a: 1.29, b: 0.93, p: 1.3, s: 0.9 },
];

export function Orb({
  state,
  fx,
  size,
  onClick,
  label,
}: {
  state: OrbState;
  fx: RefObject<VoiceFx>;
  size: number;
  onClick?: () => void;
  label?: string;
}) {
  const root = useRef<HTMLElement>(null);
  const blobs = useRef<(HTMLSpanElement | null)[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;
    let raf = 0;
    let last = performance.now();
    let t = Math.random() * 100;
    let lvl = 0;
    let k = 1;
    let glow = 0.45;
    const loop = (now: number) => {
      const el = root.current;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stateRef.current;
      const v = fx.current ?? { level: 0, pulse: 0 };
      const target = st === 'listening' ? v.level : 0;
      lvl += (target - lvl) * (target > lvl ? 0.4 : 0.1);
      const word = st === 'speaking' ? Math.exp(-((now - v.pulse) / 1000) * 5) : 0;
      const time = now / 1000;

      const speed = { idle: 0.32, listening: 0.95 + lvl * 2.6, thinking: 2.8, speaking: 1.15 }[st];
      t += dt * speed * reduce;

      const targetK = {
        idle: 1 + 0.03 * Math.sin(time * 1.6),
        listening: 1.03 + lvl * 0.16,
        thinking: 0.95 + 0.015 * Math.sin(time * 10),
        speaking: 1.04 + 0.025 * Math.sin(time * 6.5) + word * 0.05,
      }[st];
      k += (targetK - k) * 0.16;
      const targetGlow = {
        idle: 0.38 + 0.1 * Math.sin(time * 1.6),
        listening: 0.55 + lvl * 0.45,
        thinking: 0.62 + 0.1 * Math.sin(time * 8),
        speaking: 0.78 + 0.18 * Math.sin(time * 5) + word * 0.25,
      }[st];
      glow += (targetGlow - glow) * 0.12;

      if (el) {
        el.style.setProperty('--k', k.toFixed(4));
        el.style.setProperty('--glow', Math.min(1.1, glow).toFixed(3));
        el.style.setProperty('--rot', `${((t * 38) % 360).toFixed(1)}deg`);
      }
      const amp = { idle: 17, listening: 22 + lvl * 14, thinking: 28, speaking: 20 }[st];
      blobs.current.forEach((b, i) => {
        if (!b) return;
        const c = BLOBS[i];
        const x = Math.sin(t * c.a + c.p) * amp;
        const y = Math.cos(t * c.b + c.p * 1.7) * amp;
        const sc = c.s * (1 + 0.12 * Math.sin(t * 1.3 + c.p) + lvl * 0.28 + word * 0.1);
        const r = (o: number) => (50 + 14 * Math.sin(t * (1.1 + i * 0.23) + o + c.p)).toFixed(1);
        b.style.transform = `translate(${x.toFixed(2)}%, ${y.toFixed(2)}%) rotate(${(t * 34 * (i % 2 ? 1 : -1)).toFixed(1)}deg) scale(${sc.toFixed(3)})`;
        b.style.borderRadius = `${r(0)}% ${r(1.7)}% ${r(3.1)}% ${r(4.4)}% / ${r(5.3)}% ${r(2.2)}% ${r(0.9)}% ${r(3.8)}%`;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [fx]);

  const inner = (
    <>
      <span className="orb-glow" />
      <span className="orb-ripple" />
      <span className="orb-ripple r2" />
      <span className="orb-body">
        <span className="orb-shell">
          {['b1', 'b2', 'b3', 'b4'].map((c, i) => (
            <span
              key={c}
              className={`blob ${c}`}
              ref={(n) => {
                blobs.current[i] = n;
              }}
            />
          ))}
        </span>
        <span className="orb-sheen" />
        <span className="orb-rim" />
      </span>
    </>
  );
  const style = { '--s': `${size}px` } as CSSProperties;
  return onClick ? (
    <button ref={root as RefObject<HTMLButtonElement>} type="button" className="orb" data-state={state} style={style} onClick={onClick} aria-label={label}>
      {inner}
    </button>
  ) : (
    <span ref={root as RefObject<HTMLSpanElement>} className="orb" data-state={state} style={style} aria-hidden>
      {inner}
    </span>
  );
}

export function CardTile({
  card,
  on = true,
  size = 'full',
  index = 0,
  onClick,
}: {
  card: Card;
  on?: boolean;
  size?: 'full' | 'mini' | 'micro';
  index?: number;
  onClick?: () => void;
}) {
  const style = { '--c1': card.colors[0], '--c2': card.colors[1], '--i': index } as CSSProperties;
  const body = (
    <>
      <span className="issuer">{card.issuer}</span>
      <span className="check">
        <Icon name="check" />
      </span>
      <span className="chip-ic" />
      <span className="name">{card.short}</span>
    </>
  );
  const cls = `tile ${size === 'full' ? '' : size}`;
  return onClick ? (
    <button type="button" className={cls} data-on={on} style={style} onClick={onClick} aria-pressed={on} aria-label={card.name}>
      {body}
    </button>
  ) : (
    <span className={cls} data-on="true" style={style} aria-hidden>
      {body}
    </span>
  );
}

const PATHS: Record<string, string> = {
  wallet: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H18a1 1 0 0 1 1 1v2M3 7.5V17a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 7.5ZM16.5 13.5h.01',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 4.5v5M8 14.5v5',
  back: 'M15 18l-6-6 6-6',
  keyboard: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM7 10h.01M11 10h.01M15 10h.01M8 14h8',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  send: 'M12 19V5M5.5 11.5 12 5l6.5 6.5',
  verified: 'M12 3l2.4 1.8 3-.2.9 2.9 2.4 1.8-1 2.8 1 2.8-2.4 1.8-.9 2.9-3-.2L12 21l-2.4-1.8-3 .2-.9-2.9-2.4-1.8 1-2.8-1-2.8 2.4-1.8.9-2.9 3 .2L12 3Zm-3.5 9 2.3 2.3 4.7-4.6',
  external: 'M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4',
  close: 'M6 6l12 12M18 6 6 18',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 8h.01',
};

export function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
