import { Minus, Plus, Timer, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { triggerHaptic } from '../services/haptics';
import { NativeNotify } from '../services/nativeBridge';

export interface RestTimerState {
  endAt: number;
  label: string;
}

interface RestTimerBarProps {
  timer: RestTimerState | null;
  onAdjust: (deltaSec: number) => void;
  onStop: () => void;
}

function playBeep() {
  try {
    triggerHaptic('timerEnd');
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // ignore audio block
  }
}

export function RestTimerBar({ timer, onAdjust, onStop }: RestTimerBarProps) {
  const [remain, setRemain] = useState(0);
  const firedRef = useRef<number>(0);

  useEffect(() => {
    if (!timer) {
      setRemain(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
      setRemain(left);
      if (left === 0 && firedRef.current !== timer.endAt) {
        firedRef.current = timer.endAt;
        playBeep();
        NativeNotify.cancelRestTimer();
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [timer]);

  if (!timer) return null;

  const mm = String(Math.floor(remain / 60)).padStart(2, '0');
  const ss = String(remain % 60).padStart(2, '0');

  return (
    <div className={`rest-bar ${remain === 0 ? 'ringing' : ''}`} role="status" aria-live="polite">
      <Timer size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
      <div className="rest-time">{remain === 0 ? '到点!' : `${mm}:${ss}`}</div>
      <div className="rest-label">
        {remain === 0 ? '休息结束，准备下一组' : `组间休息 · ${timer.label}`}
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAdjust(-15)} title="减15秒">
        <Minus size={13} />15
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAdjust(15)} title="加15秒">
        <Plus size={13} />15
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onStop} aria-label="关闭计时">
        <X size={15} />
      </button>
    </div>
  );
}
