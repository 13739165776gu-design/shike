import { describe, expect, it } from 'vitest';
import { getWarmupsForParts } from '../data/warmups';
import { calcTargets, DEFAULT_PROFILE } from '../db/settingsStore';
import { calcSessionMetrics, estimate1RM } from '../db/workoutStore';
import {
  applyMassHints,
  dishPer100Sync,
  enrichItemsCore,
  matchFoodSync,
  parseQty,
  stripQty,
  unitGrams,
} from './foodMatcher';

describe('饮食匹配与份量换算（对齐原 test-logic.js 回归基线）', () => {
  it('parseQty / stripQty / unitGrams', () => {
    expect(parseQty('两个鸡蛋')).toEqual({ qty: 2, unit: '个' });
    expect(parseQty('三明治')).toBeNull();
    expect(parseQty('半碗米饭')).toEqual({ qty: 0.5, unit: '碗' });
    expect(parseQty('3片面包')).toEqual({ qty: 3, unit: '片' });
    expect(parseQty('鸡胸肉150g')).toEqual({ qty: 150, unit: 'g' });
    expect(parseQty('蛋白粉30g')).toEqual({ qty: 30, unit: 'g' });
    expect(parseQty('1.5kg鸡胸')).toEqual({ qty: 1.5, unit: 'kg' });
    expect(unitGrams('g')).toBe(1);
    expect(parseQty('十颗葡萄')).toEqual({ qty: 10, unit: '颗' });
    expect(stripQty('两个鸡蛋')).toBe('鸡蛋');
    expect(unitGrams('碗', { cat: '主食' })).toBe(200);
  });

  it('matchFoodSync 确定性命中与防单字误配', () => {
    expect(matchFoodSync('可乐鸡翅')?.food.name).toBe('可乐鸡翅');
    expect(matchFoodSync('番茄炒蛋')?.food.name).toBe('西红柿炒鸡蛋');
    expect(matchFoodSync('半碗米饭')?.food.name).toBe('米饭');
    expect(matchFoodSync('蒜蓉生菜')?.food.name).toContain('生菜');
    expect(matchFoodSync('蛋白粉')?.food.name).toBe('蛋白粉（乳清）');
  });

  it('原话克数优先（30g 蛋白粉不被拉回 75g）', async () => {
    const items = applyMassHints(
      [{ name: '蛋白粉', grams: 75, kcal: 300, protein: 50, carbs: 10, fat: 5 } as { name: string; grams: number; kcal: number; protein: number; carbs: number; fat: number; massHint?: number }],
      '冲了30g蛋白粉'
    );
    expect(items[0].grams).toBe(30);
    expect(items[0].massHint).toBe(30);

    const enriched = await enrichItemsCore(items, { web: false });
    expect(enriched[0].grams).toBe(30);
    expect(enriched[0].portionFrom).toBe('mass');
  });

  it('同名合并与菜名拆解', async () => {
    const merged = await enrichItemsCore(
      [
        { name: '米饭', grams: 150, kcal: 174, protein: 4, carbs: 39, fat: 0.5 },
        { name: '米饭', grams: 100, kcal: 116, protein: 2.6, carbs: 26, fat: 0.3 },
      ],
      { web: false }
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].grams).toBe(250);
    expect(merged[0].merged).toBe(2);

    const dish = dishPer100Sync('洋葱炒蛋');
    expect(dish).not.toBeNull();
    expect(dish!.per100.kcal).toBeGreaterThan(80);
  });
});

describe('v2.0 力量训练、热身推荐与动态营养目标', () => {
  it('Epley 1RM 与总容量计算', () => {
    expect(estimate1RM(100, 1)).toBe(100);
    expect(estimate1RM(60, 8)).toBe(76);
    const metrics = calcSessionMetrics(
      [
        {
          exerciseId: 'ex-bench-bb',
          name: '平板杠铃卧推',
          muscle: '胸',
          restSec: 90,
          sets: [
            { id: '1', weight: 60, reps: 8, done: true },
            { id: '2', weight: 60, reps: 8, done: true },
            { id: '3', weight: 65, reps: 6, done: false },
          ],
        },
      ],
      70
    );
    expect(metrics.totalVolume).toBe(960);
    expect(metrics.doneSets).toBe(2);
    expect(metrics.parts).toEqual(['胸']);
  });

  it('按今日部位聚合热身动作推荐', () => {
    const warmups = getWarmupsForParts(['胸', '肩']);
    expect(warmups.length).toBeGreaterThanOrEqual(5);
    expect(warmups.some((w) => w.muscle === '胸')).toBe(true);
    expect(warmups.some((w) => w.muscle === '肩')).toBe(true);
  });

  it('训练日 / 休息日动态营养目标联动', () => {
    const rest = calcTargets(DEFAULT_PROFILE, { isTrainingDay: false, trainDayBonusKcal: 200 });
    const train = calcTargets(DEFAULT_PROFILE, { isTrainingDay: true, trainDayBonusKcal: 200 });
    expect(train.kcal - rest.kcal).toBe(200);
    expect(train.carbs).toBeGreaterThan(rest.carbs);
    expect(train.protein).toBeGreaterThan(rest.protein);
  });
});
