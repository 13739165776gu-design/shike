import { useEffect } from 'react';

export interface BurstEvent {
  id: number;
  label: string;
  tone?: 'accent' | 'gold';
}

interface CelebrationBurstProps {
  event: BurstEvent | null;
  onDone: () => void;
}

const PARTICLES = [
  { x: -64, y: -58, r: -35, c: '#4f9d77' },
  { x: -34, y: -78, r: 25, c: '#ec9448' },
  { x: 0, y: -86, r: -15, c: '#f2c94c' },
  { x: 36, y: -76, r: 40, c: '#5fa0cc' },
  { x: 66, y: -56, r: 55, c: '#d87b9a' },
  { x: -52, y: -26, r: -55, c: '#f2c94c' },
  { x: 54, y: -24, r: 65, c: '#4f9d77' },
  { x: -20, y: -48, r: 18, c: '#9b8cd6' },
  { x: 22, y: -46, r: -28, c: '#ec9448' },
];

/** 破 PR / 保存训练 / 一键入账时的轻量粒子与胶囊庆祝动效 */
export function CelebrationBurst({ event, onDone }: CelebrationBurstProps) {
  useEffect(() => {
    if (!event) return;
    const t = window.setTimeout(onDone, 1450);
    return () => window.clearTimeout(t);
  }, [event, onDone]);

  if (!event) return null;

  return (
    <div className="burst-layer" aria-live="polite">
      <div className={`burst-badge ${event.tone === 'gold' ? 'gold' : ''}`}>
        {event.label}
      </div>
      {PARTICLES.map((p, i) => (
        <span
          key={i}
          className="burst-dot"
          style={
            {
              '--tx': `${p.x}px`,
              '--ty': `${p.y}px`,
              '--rot': `${p.r}deg`,
              background: p.c,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
