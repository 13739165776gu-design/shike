import { loadSettings } from '../db/settingsStore';

export type HapticPattern = 'tap' | 'check' | 'success' | 'pr' | 'timerEnd';

const PATTERNS: Record<HapticPattern, number | number[]> = {
  tap: 10,
  check: 16,
  success: [18, 55, 28],
  pr: [24, 50, 24, 50, 45],
  timerEnd: [160, 80, 160, 80, 220],
};

/** 触发细腻触觉震动反馈（可在设置页一键关闭，浏览器不支持时静默跳过） */
export function triggerHaptic(kind: HapticPattern): void {
  try {
    const s = loadSettings();
    if (s.haptics === false) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(PATTERNS[kind]);
    }
  } catch {
    // ignore unsupported environments
  }
}
