/* Capacitor 原生插件统一封装：浏览器环境下自动优雅降级，零报错 */

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: Record<string, Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>;
  };
}

function cap() {
  return (typeof window !== 'undefined' ? (window as CapacitorWindow).Capacitor : undefined);
}

export function isNativeApp(): boolean {
  try {
    return Boolean(cap()?.isNativePlatform?.());
  } catch {
    return false;
  }
}

function plugin(name: string) {
  return cap()?.Plugins?.[name];
}

export const NativeSteps = {
  async requestPermission(): Promise<boolean> {
    if (!isNativeApp()) return false;
    const r = await plugin('Steps')?.requestPermission?.();
    return Boolean(r?.granted);
  },
  async getToday(): Promise<{ steps: number; source?: string }> {
    if (!isNativeApp()) return { steps: 0 };
    const r = await plugin('Steps')?.getToday?.();
    return { steps: Number(r?.steps) || 0, source: String(r?.source || '') };
  },
  async healthStatus(): Promise<{ available: boolean; granted: boolean }> {
    if (!isNativeApp()) return { available: false, granted: false };
    const r = await plugin('Steps')?.healthStatus?.();
    return { available: Boolean(r?.available), granted: Boolean(r?.granted) };
  },
  async requestHealthPermission(): Promise<boolean> {
    if (!isNativeApp()) return false;
    const r = await plugin('Steps')?.requestHealthPermission?.();
    return Boolean(r?.granted);
  },
};

export const NativeNotify = {
  async status(): Promise<{ notification: boolean; alarm: boolean }> {
    if (!isNativeApp()) return { notification: false, alarm: false };
    const r = await plugin('Notify')?.status?.();
    return { notification: Boolean(r?.notification), alarm: Boolean(r?.alarm) };
  },
  async requestPermission(): Promise<boolean> {
    if (!isNativeApp()) return false;
    const r = await plugin('Notify')?.requestPermission?.();
    return Boolean(r?.granted);
  },
  async openAlarmSettings(): Promise<void> {
    if (!isNativeApp()) return;
    await plugin('Notify')?.openAlarmSettings?.();
  },
  async schedule(items: Array<{ id: number; hour: number; minute: number; title: string; body: string }>): Promise<boolean> {
    if (!isNativeApp()) return false;
    const r = await plugin('Notify')?.schedule?.({ items });
    return Boolean(r?.ok);
  },
  async cancel(ids: number[]): Promise<void> {
    if (!isNativeApp()) return;
    await plugin('Notify')?.cancel?.({ ids });
  },
  /** 组间休息倒计时到期后原生震动+通知提醒（支持锁屏与后台） */
  async scheduleRestTimer(delayMs: number, title: string, body: string): Promise<boolean> {
    if (!isNativeApp()) return false;
    try {
      const r = await plugin('Notify')?.scheduleAfter?.({ id: 9001, delayMs, title, body });
      return Boolean(r?.ok);
    } catch {
      return false;
    }
  },
  async cancelRestTimer(): Promise<void> {
    if (!isNativeApp()) return;
    try {
      await plugin('Notify')?.cancel?.({ ids: [9001] });
    } catch {
      // ignore
    }
  },
};

export const NativeWidget = {
  async update(payload: { date: string; kcal: number; target: number; steps: number; burned: number; workout?: string }): Promise<void> {
    if (!isNativeApp()) return;
    try {
      await plugin('Widget')?.update?.(payload);
    } catch {
      // ignore
    }
  },
  async takeOpen(): Promise<boolean> {
    if (!isNativeApp()) return false;
    try {
      const r = await plugin('Widget')?.takeOpen?.();
      return Boolean(r?.openChat);
    } catch {
      return false;
    }
  },
};

export interface UpdaterProgressEvent {
  received: number;
  total: number;
  pct: number;
}

export const NativeUpdater = {
  async check(url: string): Promise<{ version?: string; notes?: string; url?: string; fallbackUrls?: string[] } | null> {
    if (!isNativeApp()) return null;
    const r = await plugin('Updater')?.check?.({ url });
    return (r as { version?: string; notes?: string; url?: string; fallbackUrls?: string[] }) || null;
  },
  async install(
    url: string,
    fallbackUrls: string[] = []
  ): Promise<{ started?: boolean; needPermission?: boolean } | null> {
    if (!isNativeApp()) return null;
    const r = await plugin('Updater')?.install?.({ url, fallbackUrls });
    return (r as { started?: boolean; needPermission?: boolean }) || null;
  },
  async addListener(
    eventName: 'start' | 'progress' | 'downloaded' | 'error',
    cb: (data: Record<string, unknown>) => void
  ): Promise<{ remove: () => Promise<void> } | null> {
    if (!isNativeApp()) return null;
    const p = plugin('Updater') as unknown as {
      addListener?: (e: string, fn: (d: Record<string, unknown>) => void) => Promise<{ remove: () => Promise<void> }>;
    };
    if (!p?.addListener) return null;
    return await p.addListener(eventName, cb);
  },
};
