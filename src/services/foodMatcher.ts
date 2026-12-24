import { FOODS } from '../data/foods';
import type { EnrichedItem, FoodItem, Per100 } from '../types';

/* 常见叫法 → 库里的标准名 */
export const SYNONYM: Record<string, string> = {
  番茄炒蛋: '西红柿炒鸡蛋',
  番茄炒鸡蛋: '西红柿炒鸡蛋',
  西红柿炒蛋: '西红柿炒鸡蛋',
  土豆丝: '酸辣土豆丝',
  可乐鸡翅: '可乐鸡翅',
  白米饭: '米饭',
  白饭: '米饭',
  水煮鸡蛋: '水煮蛋',
  煮鸡蛋: '水煮蛋',
  白煮蛋: '水煮蛋',
  卤蛋: '卤鸡蛋',
  玉米粒: '甜玉米粒',
  鸡胸: '鸡胸肉',
  全麦吐司: '全麦面包',
  拿铁咖啡: '瑞幸 拿铁（大杯）',
  美式咖啡: '美式咖啡',
  珍珠奶茶: '蜜雪冰城 珍珠奶茶（大杯）',
  肉包子: '猪肉包子',
  小番茄: '樱桃番茄',
  圣女果: '樱桃番茄',
  美式: '美式咖啡',
  蛋白粉: '蛋白粉（乳清）',
  乳清蛋白粉: '蛋白粉（乳清）',
  乳清蛋白: '蛋白粉（乳清）',
  分离乳清蛋白粉: '蛋白粉（乳清）',
  葱花: '葱',
  香葱: '葱',
  卤水豆腐: '豆腐',
  卤水豆腐块: '豆腐',
  水饺: '猪肉白菜饺子',
  煎饺: '锅贴',
  酸奶杯: '酸奶',
};

const COOK_PREFIX =
  /^(清蒸|香煎|红烧|干煸|水煮|凉拌|蒜蓉|清炒|爆炒|油炸|香烤|碳烤|烤|蒸|煎|炒|炖|卤|酱|糖醋|麻辣|酸辣|家常|自制|小份|大份|半份|一份|现做)/;
const SHAPE_SUFFIX = /(块|片|丝|丁|条|段|末|碎|粒|球|卷)$/;
const STAPLE_HINT = /(饭|面|粉|粥|汉堡|堡|卷|披萨|比萨|奶茶|拿铁|星冰乐)$/;

const CN_QTY: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5, 俩: 2,
};
const QTY_WORD = /^(三明治|四季豆|四喜|五花|八宝|十全|一品|二锅头|七喜|什锦|杂锦|十字)/;
const QTY_UNIT = '(kg|千克|克|g|ml|毫升|个|只|枚|颗|粒|片|块|根|条|串|碗|盘|杯|瓶|罐|盒|袋|勺|份|张|把)';

const SPLIT_VERB = /(清炒|爆炒|干煸|白灼|红烧|炒|炖|烧|焖|烩|溜|爆|拌|蒸|煮|煎|炸|烤)/;
const MEATISH = /(肉|鸡|鸭|鱼|虾|牛|羊|猪|排骨|蹄|培根|香肠|火腿|蛋|豆腐|干子)/;
const SINGLE_FOOD: Record<string, string> = {
  蛋: '鸡蛋',
  肉: '猪肉（瘦）',
  鱼: '草鱼',
  虾: '虾仁',
  鸡: '鸡胸脯肉',
  鸭: '鸭肉',
  菜: '大白菜',
  面: '面条（煮）',
  饭: '米饭',
};

const CAT_PORTION: Record<string, number> = {
  主食: 150, 肉蛋: 100, 蔬菜: 150, 水果: 150, 豆奶: 250, 零食: 50,
  油脂: 10, 其他: 100, 菜肴: 200, 包装食品: 250, 饮品: 500, 快餐: 200,
  汉堡: 200, 轻食: 250, 便利店: 150,
};

const GARNISH = /^(葱花|香菜|姜末|姜丝|蒜末|蒜蓉|蒜泥|小米辣|辣椒圈|白芝麻|黑芝麻|芝麻|香葱|葱|蒜)$/;
const COOK_OIL = /(炒|煎|炸|爆|溜|红烧|干煸|烤|蒜蓉|蒜香|葱油|油泼|炝)/;
const RAW_CATS = /^(蔬菜|肉蛋|主食|水果|豆奶|油脂|其他)$/;

export function asArray<T>(v: T | T[] | null | undefined): T[] {
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined || (v as unknown) === '') return [];
  return [v];
}

export function toNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'string' ? parseFloat(v.replace(/[^\d.-]/g, '')) : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function nameKey(s: string): string {
  return String(s || '').toLowerCase().replace(/[\s·（）()【】\-—的]+/g, '');
}

export function nameBigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

export function diceScore(a: string, b: string, aBig?: Set<string>): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const short = Math.min(a.length, b.length);
  const long = Math.max(a.length, b.length);
  if (short < 2) return 0;

  const contain = a.includes(b) || b.includes(a);
  const cover = short / long;
  if (!contain && cover < 0.4) return 0;

  const A = aBig || nameBigrams(a);
  const B = nameBigrams(b);
  let inter = 0;
  A.forEach((x) => {
    if (B.has(x)) inter++;
  });
  const base = (2 * inter) / (A.size + B.size);
  if (contain) {
    if (cover < 0.7) return Math.min(0.66, base + 0.12 * cover);
    return Math.min(1, base + 0.15);
  }
  return Math.min(1, base);
}

export function aliasKeys(name: string): string[] {
  const raw = String(name || '');
  const keys = new Set<string>();
  const add = (v: string) => {
    const k = nameKey(v);
    if (k) keys.add(k);
  };
  add(raw);
  const bracket = raw.match(/［([^］]+)］/);
  const noBracket = raw.replace(/［[^］]*］/g, '');
  add(noBracket);
  if (bracket) {
    for (const a of bracket[1].split(/[、，,/]/)) add(a);
  }
  const noParen = noBracket.replace(/[（(][^）)]*[）)]/g, '');
  add(noParen);
  return [...keys];
}

export function simplifyNames(name: string): string[] {
  const base = nameKey(name);
  const out = new Set<string>();
  const noPrefix = base.replace(COOK_PREFIX, '');
  if (noPrefix && noPrefix !== base) out.add(noPrefix);
  for (const v of [base, noPrefix || base]) {
    if (v.length >= 3 && SHAPE_SUFFIX.test(v)) out.add(v.replace(SHAPE_SUFFIX, ''));
  }
  return [...out].filter((v) => v.length >= 2);
}

export function parseQty(text?: string): { qty: number; unit: string } | null {
  const s = String(text || '');
  if (!s || QTY_WORD.test(s)) return null;
  const m = s.match(new RegExp(`([0-9]+(?:\\.[0-9]+)?|[一二两三四五六七八九十半俩])\\s*${QTY_UNIT}`));
  if (!m) return null;
  const q = /^[0-9]/.test(m[1]) ? parseFloat(m[1]) : CN_QTY[m[1]];
  const mass = /^(kg|千克|克|g|ml|毫升)$/.test(m[2]);
  if (!q || q <= 0 || q > (mass ? 5000 : 20)) return null;
  return { qty: q, unit: m[2] };
}

export function stripQty(text?: string): string {
  const s = String(text || '');
  if (!s) return s;
  const peeled = s
    .replace(new RegExp(`([0-9]+(?:\\.[0-9]+)?|[一二两三四五六七八九十半俩])\\s*${QTY_UNIT}`, 'g'), '')
    .trim();
  return peeled.length >= 1 ? peeled : s;
}

export function unitGrams(unit: string, food?: Partial<FoodItem> | null): number {
  const cat = (food && food.cat) || '其他';
  const serve = food && food.serving && food.serving.grams > 0 ? food.serving.grams : 0;
  switch (unit) {
    case 'kg':
    case '千克':
      return 1000;
    case '克':
    case 'g':
    case 'ml':
    case '毫升':
      return 1;
    case '碗':
      return cat === '主食' ? 200 : cat === '豆奶' ? 300 : 250;
    case '盘':
    case '份':
      return serve || (cat === '菜肴' ? 200 : 150);
    case '杯':
      return cat === '豆奶' ? 250 : 200;
    case '瓶':
      return 500;
    case '罐':
      return 330;
    case '盒':
      return serve || 250;
    case '袋':
      return serve || 100;
    case '勺':
      return cat === '油脂' ? 10 : 15;
    case '片':
      return cat === '主食' ? 30 : 15;
    case '块':
      return cat === '肉蛋' ? 50 : 30;
    case '根':
      return 80;
    case '条':
      return 60;
    case '串':
      return 40;
    case '张':
      return 60;
    case '把':
      return 30;
    case '颗':
    case '粒':
      return 8;
    default:
      return serve || (cat === '肉蛋' ? 50 : cat === '水果' ? 150 : 100);
  }
}

export function extractMassHints(text: string): Array<{ grams: number; word: string }> {
  const s = String(text || '');
  const out: Array<{ grams: number; word: string }> = [];
  const re = /([0-9]+(?:\.[0-9]+)?)\s*(kg|千克|克|g|ml|毫升)\s*([\u4e00-\u9fa5A-Za-z]{0,8})/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const grams = Math.round(parseFloat(m[1]) * (/kg|千克/i.test(m[2]) ? 1000 : 1));
    if (grams > 0 && grams <= 5000) {
      out.push({ grams, word: String(m[3] || '').replace(/[的了喝吃和跟与、，。！？,.!?]/g, '') });
    }
  }
  return out;
}

export function applyMassHints<T extends { name: string; grams: number; massHint?: number }>(
  items: T[],
  text: string
): T[] {
  const hints = extractMassHints(text);
  if (!hints.length || !items.length) return items;
  for (const h of hints) {
    let target: T | null = null;
    if (h.word) {
      target =
        items.find((it) => {
          const n = nameKey(it.name);
          const w = nameKey(h.word);
          return Boolean(n && w && (n.includes(w) || w.includes(n)));
        }) || null;
    }
    if (!target && items.length === 1) target = items[0];
    if (target) {
      target.grams = h.grams;
      target.massHint = h.grams;
    }
  }
  return items;
}

export function macroEnergy(protein: number, carbs: number, fat: number): number {
  return 4 * Number(protein || 0) + 4 * Number(carbs || 0) + 9 * Number(fat || 0);
}

export function reconcileEnergy<T extends { kcal: number; protein: number; carbs: number; fat: number }>(
  o: T,
  tolerance = 0.15
): T & { energyFixed?: boolean } {
  const kcal = Number(o.kcal) || 0;
  const calc = macroEnergy(o.protein, o.carbs, o.fat);
  if (!calc) return o;
  if (kcal > 0 && Math.abs(calc - kcal) / kcal <= tolerance) return o;
  return { ...o, kcal: Math.round(calc), energyFixed: true };
}

export function cookedPer100(food: FoodItem, name: string): Per100 {
  let p: Per100 = { ...food.per100 };
  const n = String(name || '');
  const cat = food.cat || '';

  // 1) 生重 vs 熟重折算：肉类煮/煎熟缩水约 25%（密度×1.32）；生米/干面被匹配到熟主食时按吸水率反算
  const isAlreadyCookedInDb = /(熟|卤|烤|即食|水煮|煎|炒|干)/.test(food.name);
  if (cat === '肉蛋' && !isAlreadyCookedInDb && /(熟重|煮熟|煎熟|烤熟|熟鸡|熟牛|熟猪|熟肉)/.test(n)) {
    const scale = 1.32;
    p = reconcileEnergy({
      kcal: Math.round(p.kcal * scale),
      protein: Math.round(p.protein * scale * 10) / 10,
      carbs: Math.round(p.carbs * scale * 10) / 10,
      fat: Math.round(p.fat * scale * 10) / 10,
    });
  } else if (cat === '主食' && p.kcal < 160 && /(生重|干重|生米|生面|干面)/.test(n)) {
    const scale = 2.6;
    p = reconcileEnergy({
      kcal: Math.round(p.kcal * scale),
      protein: Math.round(p.protein * scale * 10) / 10,
      carbs: Math.round(p.carbs * scale * 10) / 10,
      fat: Math.round(p.fat * scale * 10) / 10,
    });
  }

  // 2) 去皮 / 去肥肉修饰（禽肉/肉类脂肪显著下降）
  if ((cat === '肉蛋' || cat === '快餐' || cat === '菜肴') && /(去皮|不吃皮|去肥|纯瘦)/.test(n)) {
    p = reconcileEnergy({
      kcal: Math.round(p.kcal * 0.8),
      protein: p.protein,
      carbs: p.carbs,
      fat: Math.round(p.fat * 0.65 * 10) / 10,
    });
  }

  // 3) 饮品甜度修正（奶茶/咖啡：无糖/三分糖/五分糖）
  if ((cat === '饮品' || /(奶茶|拿铁|果茶|柠檬茶|星冰乐|可可)/.test(n)) && p.carbs > 2) {
    let carbFactor = 1;
    if (/(无糖|0糖|零糖|不加糖|不另加糖)/.test(n)) carbFactor = 0.35;
    else if (/(三分糖|3分糖|微糖|少少糖)/.test(n)) carbFactor = 0.65;
    else if (/(五分糖|5分糖|半糖|少糖)/.test(n)) carbFactor = 0.8;
    if (carbFactor < 1) {
      p = reconcileEnergy({
        kcal: 0,
        protein: p.protein,
        carbs: Math.round(p.carbs * carbFactor * 10) / 10,
        fat: p.fat,
      });
    }
  }

  // 4) 去酱 / 无酱修正（沙拉/轻食/汉堡）
  if (/(去酱|无酱|不加酱|免酱)/.test(n) && p.fat > 2) {
    p = reconcileEnergy({
      kcal: 0,
      protein: p.protein,
      carbs: Math.round(p.carbs * 0.9 * 10) / 10,
      fat: Math.round(p.fat * 0.65 * 10) / 10,
    });
  }

  // 5) 烹饪用油分档补油（显式水煮/白灼/清蒸/无油不补油；区分少油/家常炒/外卖重油/油炸）
  if (RAW_CATS.test(cat) && !/(水煮|白灼|清蒸|无油|生吃)/.test(n)) {
    let oil = 0;
    if (/(油炸|酥炸|干炸|炸)/.test(n)) oil = 12;
    else if (/(重油|外食|外卖|干煸|油泼|水煮肉|水煮鱼)/.test(n)) oil = 10;
    else if (/(少油|微油|空气炸锅|轻煎)/.test(n)) oil = 3;
    else if (COOK_OIL.test(n)) oil = /(炒|爆|溜)/.test(n) ? 6 : 5;

    if (oil > 0) {
      const keep = (100 - oil) / 100;
      p = reconcileEnergy({
        kcal: Math.round(p.kcal * keep + 8.99 * oil),
        protein: Math.round(p.protein * keep * 10) / 10,
        carbs: Math.round(p.carbs * keep * 10) / 10,
        fat: Math.round((p.fat * keep + oil) * 10) / 10,
      });
    }
  }

  return p;
}

export function portionPrior(food?: Partial<FoodItem> | null): number {
  if (food && food.serving && food.serving.grams > 0) return food.serving.grams;
  return CAT_PORTION[food?.cat || ''] || 150;
}

export function clampPortion(
  grams: number,
  food: Partial<FoodItem>,
  itemName: string
): { grams: number; fixed: 'min' | 'max' | null; prior: number } {
  const prior = portionPrior(food);
  let lo = Math.max(10, Math.round((prior * 0.3) / 5) * 5);
  let hi = Math.round((prior * 3) / 5) * 5;
  if (GARNISH.test(food.name || '') || GARNISH.test(String(itemName || ''))) {
    lo = 2;
    hi = 20;
  }
  if (hi < lo) hi = lo;
  if (grams < lo) return { grams: lo, fixed: 'min', prior };
  if (grams > hi) return { grams: hi, fixed: 'max', prior };
  return { grams, fixed: null, prior };
}

function confLevel(
  m: { how?: string; score: number } | null,
  kcal: number,
  aiKcal: number,
  aiGrams: number,
  grams: number,
  corrected: boolean
): string {
  let level = 'mid';
  if (m && (m.how === 'alias' || m.how === 'synonym' || m.score >= 0.94)) level = 'high';
  if (corrected) return level;
  if (aiKcal > 0 && aiGrams > 0 && grams > 0) {
    const aiPer100 = (aiKcal / aiGrams) * 100;
    const myPer100 = (kcal / grams) * 100;
    const r = myPer100 / aiPer100;
    if (r > 1.7 || r < 0.6) return 'check';
  }
  return level;
}

export function mergeSameName(items: EnrichedItem[]): EnrichedItem[] {
  const map = new Map<string, EnrichedItem>();
  const out: EnrichedItem[] = [];
  for (const it of items) {
    const k = nameKey(it.name);
    const prev = map.get(k);
    if (!prev) {
      map.set(k, it);
      out.push(it);
      continue;
    }
    prev.grams += it.grams;
    prev.kcal += it.kcal;
    prev.protein = Math.round((prev.protein + it.protein) * 10) / 10;
    prev.carbs = Math.round((prev.carbs + it.carbs) * 10) / 10;
    prev.fat = Math.round((prev.fat + it.fat) * 10) / 10;
    prev.merged = (prev.merged || 1) + 1;
    if (prev.conf === 'check' || it.conf === 'check') prev.conf = 'check';
  }
  return out;
}

function median(nums: number[]): number {
  const a = [...nums].sort((x, y) => x - y);
  if (!a.length) return 0;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export function mergeByMedian(runs: Array<{ items: EnrichedItem[] }>): EnrichedItem[] {
  const clusters: Array<{
    keys: string[];
    names: Map<string, number>;
    grams: number[];
    kcal: number[];
    protein: number[];
    carbs: number[];
    fat: number[];
    hint: string;
    runs: number;
  }> = [];

  for (const run of runs) {
    const seen = new Set<string>();
    for (const it of run.items) {
      const key = nameKey(it.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      let hit = clusters.find((c) => c.keys.some((k) => diceScore(k, key) >= 0.55));
      if (!hit) {
        hit = { keys: [], names: new Map(), grams: [], kcal: [], protein: [], carbs: [], fat: [], hint: '', runs: 0 };
        clusters.push(hit);
      }
      hit.keys.push(key);
      hit.names.set(it.name, (hit.names.get(it.name) || 0) + 1);
      hit.grams.push(Number(it.grams) || 0);
      hit.kcal.push(Number(it.kcal) || 0);
      hit.protein.push(Number(it.protein) || 0);
      hit.carbs.push(Number(it.carbs) || 0);
      hit.fat.push(Number(it.fat) || 0);
      if (!hit.hint && it.sizeHint) hit.hint = it.sizeHint;
      hit.runs += 1;
    }
  }

  const majority = clusters.filter((c) => c.runs >= Math.min(2, runs.length));
  const keep = majority.length ? majority : clusters;

  return keep.map((g) => {
    const name = [...g.names.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    return {
      name,
      grams: Math.max(5, Math.round(median(g.grams) / 5) * 5),
      kcal: Math.round(median(g.kcal)),
      protein: Math.round(median(g.protein) * 10) / 10,
      carbs: Math.round(median(g.carbs) * 10) / 10,
      fat: Math.round(median(g.fat) * 10) / 10,
      sizeHint: g.hint,
    };
  });
}

export function normalizeItems(raw: unknown): EnrichedItem[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.items)) list = obj.items;
    else if (Array.isArray(obj.foods)) list = obj.foods;
  }
  return list
    .map((entry) => {
      const it = (entry || {}) as Record<string, unknown>;
      const name = String(it.name || it.food || '').trim();
      const grams = Math.round(toNumber(it.grams ?? it.weight, 0));
      const protein = Math.round(toNumber(it.protein ?? it.protein_g, 0));
      const carbs = Math.round(toNumber(it.carbs ?? it.carbohydrate ?? it.carbs_g, 0));
      const fat = Math.round(toNumber(it.fat ?? it.fat_g, 0));
      let kcal = Math.round(toNumber(it.kcal ?? it.calories ?? it.calorie ?? it.energy, 0));
      if (!kcal && (protein || carbs || fat)) kcal = Math.round(macroEnergy(protein, carbs, fat));
      const hint = String(it.sizeHint || it.size || '').slice(0, 40);
      const out: EnrichedItem = reconcileEnergy({ name, grams, kcal, protein, carbs, fat });
      if (hint) out.sizeHint = hint;
      return out;
    })
    .filter((it) => it.name);
}

export function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = String(text || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    // continue
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      // continue
    }
  }
  const aStart = cleaned.indexOf('[');
  const aEnd = cleaned.lastIndexOf(']');
  if (aStart >= 0 && aEnd > aStart) {
    try {
      return { items: JSON.parse(cleaned.slice(aStart, aEnd + 1)) };
    } catch {
      // give up
    }
  }
  return null;
}

/* ----------------------------------------------------- 确定性库匹配与拆解 */

let cachedAliasSig = -1;
let cachedAliasMap: Map<string, FoodItem> | null = null;

function getAliasIndex(list: FoodItem[]): Map<string, FoodItem> {
  if (cachedAliasSig === list.length && cachedAliasMap) return cachedAliasMap;
  const map = new Map<string, FoodItem>();
  for (const f of list) {
    for (const k of aliasKeys(f.name)) {
      if (!map.has(k)) map.set(k, f);
    }
  }
  cachedAliasSig = list.length;
  cachedAliasMap = map;
  return map;
}

export function invalidateFoodIndex(): void {
  cachedAliasSig = -1;
  cachedAliasMap = null;
}

export function matchFoodSync(
  name: string,
  customFoods: FoodItem[] = []
): { food: FoodItem; score: number; how?: string } | null {
  const raw = String(name || '').trim();
  const q = nameKey(stripQty(raw));
  if (!q) return null;

  const all = customFoods.length ? [...FOODS, ...customFoods] : FOODS;
  const idx = getAliasIndex(all);

  const direct = idx.get(q);
  if (direct) return { food: direct, score: 1, how: 'alias' };

  const alias = SYNONYM[raw] || SYNONYM[stripQty(raw)] || SYNONYM[q];
  if (alias) {
    const hit = idx.get(nameKey(alias)) || all.find((f) => f.name === alias);
    if (hit) return { food: hit, score: 1, how: 'synonym' };
  }

  for (const v of simplifyNames(stripQty(raw))) {
    const hit = idx.get(v);
    if (hit) return { food: hit, score: 0.94, how: 'simplified' };
  }

  let best: { food: FoodItem; score: number } | null = null;
  const qBig = nameBigrams(q);
  for (const f of all) {
    const keys = [nameKey(f.name), f.short ? nameKey(f.short) : ''].filter(Boolean);
    let sc = 0;
    for (const k of keys) sc = Math.max(sc, diceScore(q, k, qBig));
    if (f.brand && !nameKey(f.brand).split('').every((ch) => q.includes(ch))) sc -= 0.1;
    if (STAPLE_HINT.test(nameKey(f.name)) !== STAPLE_HINT.test(q)) sc -= 0.12;
    if (!best || sc > best.score) best = { food: f, score: sc };
  }
  return best && best.score >= 0.55 ? best : null;
}

export function dishPer100Sync(
  name: string,
  customFoods: FoodItem[] = []
): { per100: Per100; a: string; b: string; ratio: number; oil: number } | null {
  const raw = stripQty(String(name || ''))
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^(家常|自制|自己做的|妈妈做的|外婆做的|现做|现炒)/, '');
  const parts = raw.split(SPLIT_VERB).map((x) => x.trim());
  const words = parts.filter((x) => x.length >= 1 && x.length <= 8);
  if (words.length < 2) return null;

  const full = (w: string) => (w.length === 1 ? SINGLE_FOOD[w] : w);
  const a = full(words[0]);
  const b = full(words[words.length - 1]);
  if (!a || !b || a === b) return null;

  const mA = matchFoodSync(a, customFoods);
  const mB = matchFoodSync(b, customFoods);
  if (!mA || !mB || mA.score < 0.6 || mB.score < 0.6) return null;
  if (mA.food.name === mB.food.name) return null;
  if (mA.food.name.includes(b) || mB.food.name.includes(a)) return null;

  const meatA = MEATISH.test(a);
  const meatB = MEATISH.test(b);
  let ra = 0.5;
  let rb = 0.5;
  if (meatA !== meatB) {
    if (/蛋/.test(a) || /蛋/.test(b)) {
      const eggIsA = /蛋/.test(a);
      ra = eggIsA ? 0.55 : 0.45;
      rb = 1 - ra;
    } else {
      ra = meatA ? 0.35 : 0.65;
      rb = meatA ? 0.65 : 0.35;
    }
  }

  const method = (raw.match(SPLIT_VERB) || ['炒'])[0];
  const oil = /炸/.test(method) ? 10 : /煎|炒|爆|溜/.test(method) ? 8 : /烧|炖|焖|烩|烤/.test(method) ? 5 : 2;
  const solid = 100 - oil;
  const pa = mA.food.per100;
  const pb = mB.food.per100;
  const pick = (k: keyof Per100) =>
    Math.round(
      (((pa[k] || 0) * solid * ra +
        (pb[k] || 0) * solid * rb +
        (k === 'kcal' ? 899 * oil : k === 'fat' ? 100 * oil : 0)) /
        100) *
        10
    ) / 10;

  const per100 = reconcileEnergy({
    kcal: Math.round(pick('kcal')),
    protein: pick('protein'),
    carbs: pick('carbs'),
    fat: pick('fat'),
  });
  if (per100.kcal < 35 || per100.kcal > 650) return null;
  return { per100, a: mA.food.name, b: mB.food.name, ratio: Math.round(ra * 100), oil };
}

export async function runLimit<T>(list: T[], limit: number, fn: (item: T, idx: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const i = cursor++;
      await fn(list[i], i);
    }
  });
  await Promise.all(workers);
}

export async function enrichItemsCore(
  items: EnrichedItem[],
  opts: {
    customFoods?: FoodItem[];
    web?: boolean;
    maxWeb?: number;
    lookupDensity?: (name: string) => Promise<{ per100: Per100; samples: number }>;
  } = {}
): Promise<EnrichedItem[]> {
  const { customFoods = [], web = true, maxWeb = 3, lookupDensity } = opts;

  const prep = items.map((it) => {
    const aiKcal = Number(it.kcal) || 0;
    const aiGrams = Number(it.grams) || 0;
    const m = matchFoodSync(it.name, customFoods);

    let rawGrams = Math.max(1, Math.round(aiGrams || 100));
    const q = parseQty(it.name) || parseQty(it.sizeHint);
    if (q) {
      const byQty = Math.round((q.qty * unitGrams(q.unit, m?.food)) / 5) * 5;
      if (byQty >= 5) rawGrams = byQty;
    }
    if (Number(it.massHint) > 0) rawGrams = Math.round(Number(it.massHint));

    const hit = m && m.score >= 0.7 ? m : null;
    const dish = hit ? null : dishPer100Sync(it.name, customFoods);
    return { it, aiKcal, aiGrams, rawGrams, q, m: hit, dish };
  });

  const slots: Array<EnrichedItem | null> = new Array(items.length).fill(null);
  const pending: Array<(typeof prep)[number] & { index: number }> = [];

  prep.forEach((p, index) => {
    const { it, aiKcal, aiGrams, rawGrams, q, m, dish } = p;
    const portionFrom =
      Number(it.massHint) > 0
        ? 'mass'
        : q
          ? /^(kg|千克|克|g|ml|毫升)$/.test(q.unit)
            ? 'mass'
            : 'qty'
          : undefined;
    const byMass = Number(it.massHint) > 0 || Boolean(q && /^(kg|千克|克|g|ml|毫升)$/.test(q.unit));

    if (m) {
      const per100 = cookedPer100(m.food, it.name);
      const c = byMass ? { grams: rawGrams, fixed: null, prior: rawGrams } : clampPortion(rawGrams, m.food, it.name);
      const grams = c.grams;
      const kcal = Math.round((per100.kcal * grams) / 100);
      slots[index] = {
        ...it,
        grams,
        portionFixed: c.fixed || undefined,
        portionPrior: c.fixed ? c.prior : undefined,
        portionFrom,
        kcal,
        protein: Math.round((per100.protein * grams) / 10) / 10,
        carbs: Math.round((per100.carbs * grams) / 10) / 10,
        fat: Math.round((per100.fat * grams) / 10) / 10,
        per100,
        source: 'db',
        conf: confLevel(m, kcal, aiKcal, aiGrams, grams, Boolean(portionFrom)),
        dbName: m.food.name,
      };
      return;
    }

    if (dish) {
      const c = byMass ? { grams: rawGrams, fixed: null, prior: rawGrams } : clampPortion(rawGrams, { cat: '菜肴' }, it.name);
      const grams = c.grams;
      const per100 = dish.per100;
      const kcal = Math.round((per100.kcal * grams) / 100);
      slots[index] = {
        ...it,
        grams,
        portionFixed: c.fixed || undefined,
        portionFrom,
        kcal,
        protein: Math.round((per100.protein * grams) / 10) / 10,
        carbs: Math.round((per100.carbs * grams) / 10) / 10,
        fat: Math.round((per100.fat * grams) / 10) / 10,
        per100,
        source: 'recipe',
        conf: confLevel(null, kcal, aiKcal, aiGrams, grams, Boolean(portionFrom)),
        dbName: `${dish.a}＋${dish.b}`,
        recipe: { a: dish.a, b: dish.b, aRatio: dish.ratio, oil: dish.oil },
      };
      return;
    }

    pending.push({ ...p, index });
  });

  const worth = pending.filter((p) => p.rawGrams >= 15 || p.aiKcal >= 30);
  const budget = web && lookupDensity ? worth.slice(0, maxWeb) : [];
  await runLimit(budget, 2, async (p) => {
    try {
      const d = await lookupDensity!(p.it.name);
      const grams = p.rawGrams;
      slots[p.index] = {
        ...p.it,
        grams,
        kcal: Math.round((d.per100.kcal * grams) / 100),
        protein: Math.round((d.per100.protein * grams) / 10) / 10,
        carbs: Math.round((d.per100.carbs * grams) / 10) / 10,
        fat: Math.round((d.per100.fat * grams) / 10) / 10,
        per100: d.per100,
        source: 'web',
        conf: 'web',
        samples: d.samples,
      };
    } catch {
      // fallback to AI
    }
  });

  for (const p of pending) {
    if (!slots[p.index]) {
      slots[p.index] = { ...p.it, grams: p.rawGrams, source: 'ai', conf: 'ai' };
    }
  }

  return mergeSameName(slots.filter((x): x is EnrichedItem => Boolean(x)));
}
