import { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
}

/** 平滑滚动数字（用于净摄入、还可摄入等高频变化的核心指标） */
export function AnimatedNumber({ value, durationMs = 360 }: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    const startVal = fromRef.current;
    const targetVal = value;
    if (startVal === targetVal) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      fromRef.current = targetVal;
      setDisplay(targetVal);
      return;
    }

    let rafId = 0;
    const startTs = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTs) / durationMs);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = Math.round(startVal + (targetVal - startVal) * eased);
      setDisplay(cur);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        fromRef.current = targetVal;
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      fromRef.current = targetVal;
    };
  }, [value, durationMs]);

  return <>{display}</>;
}
