import { CalendarCheck, Dumbbell, Plus, Settings, TrendingUp } from 'lucide-react';

export type TabKey = 'today' | 'workout' | 'trends' | 'settings';

interface BottomNavProps {
  active: TabKey;
  onSelect: (tab: TabKey) => void;
  onOpenAI: () => void;
}

export function BottomNav({ active, onSelect, onOpenAI }: BottomNavProps) {
  return (
    <nav className="tabbar" aria-label="主导航">
      <button
        type="button"
        className={`tab-btn ${active === 'today' ? 'active' : ''}`}
        onClick={() => onSelect('today')}
      >
        <CalendarCheck size={20} />
        <span>今日</span>
      </button>

      <button
        type="button"
        className={`tab-btn ${active === 'workout' ? 'active' : ''}`}
        onClick={() => onSelect('workout')}
      >
        <Dumbbell size={20} />
        <span>训练</span>
      </button>

      <button
        type="button"
        className="tab-btn-ai"
        aria-label="AI 记一笔"
        onClick={onOpenAI}
      >
        <Plus size={26} strokeWidth={2.4} />
      </button>

      <button
        type="button"
        className={`tab-btn ${active === 'trends' ? 'active' : ''}`}
        onClick={() => onSelect('trends')}
      >
        <TrendingUp size={20} />
        <span>趋势</span>
      </button>

      <button
        type="button"
        className={`tab-btn ${active === 'settings' ? 'active' : ''}`}
        onClick={() => onSelect('settings')}
      >
        <Settings size={20} />
        <span>设置</span>
      </button>
    </nav>
  );
}
