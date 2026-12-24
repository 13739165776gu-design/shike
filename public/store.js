'use strict';

/* 数据与模型调用。全部在设备本地完成：记录存 IndexedDB，设置存 localStorage。 */

const DB_NAME = 'shike-db';
const DB_VERSION = 6;

const DASHSCOPE_BASE = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DASHSCOPE_MODEL = 'qwen3-vl-plus';
const FALLBACK_MODEL = 'qwen3-vl-plus';
const SECOND_MODEL = 'qwen3-vl-flash'; /* 第二意见：更快的同代模型 */
const RETIRED_MODELS = ['qwen-vl-max-latest', 'qwen-vl-plus-latest', 'qwen-vl-max'];

const PROVIDERS = [
  {
    id: 'dashscope',
    name: '阿里云百炼（默认）',
    baseUrl: DASHSCOPE_BASE,
    model: DASHSCOPE_MODEL,
    hint: '地址 dashscope.aliyuncs.com/compatible-mode/v1，模型 qwen3-vl-plus。Key 在百炼控制台「API-KEY」创建，权限建议选「全部」。',
  },
  {
    id: 'dashscope-intl',
    name: '阿里云百炼（国际站）',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    model: DASHSCOPE_MODEL,
    hint: '只在账号注册在阿里云国际站时使用。中国大陆账号用上面的「阿里云百炼（默认）」。',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: '需要能直连 api.openai.com 的网络环境。',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    hint:
      'Key 在 platform.deepseek.com「API keys」创建。模型只认两个名字：deepseek-flash（支持图片，拍照识别用这个）、' +
      'deepseek-v4-pro（纯文本，更适合分析，不能看照片）。填 DeepSeek-V4.1-Flash-1017 这类底层版本号会报 400。',
  },
  {
    id: 'custom',
    name: '自定义 / 其他兼容接口',
    baseUrl: '',
    model: '',
    hint: '任何兼容 OpenAI /chat/completions 图片格式的服务都可以，例如中转站或本地 Ollama。',
  },
];

/* 按接口地址判断是哪家，决定可选模型与第二意见模型 */
function isDeepSeek(base) {
  return /deepseek\.com/i.test(String(base || ''));
}

function modelsFor(base) {
  if (isDeepSeek(base)) return ['deepseek-flash', 'deepseek-v4-pro'];
  return ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen3.5-omni-flash', 'qwen3.5-omni-plus'];
}

/* 视觉模型只有这些能看照片：DeepSeek 那边只有 flash 支持图片 */
function visionCapable(base, model) {
  const m = String(model || '');
  if (isDeepSeek(base)) return /flash/i.test(m);
  return true;
}

const DEFAULT_PROFILE = {
  sex: 'female',
  age: 28,
  height: 165,
  weight: 55,
  activity: 1.375,
  goal: 'maintain',
};

const UPDATE_URL = 'https://shike-update.app.workbuddy.host/version.json?sharecode=HTNPXBFM5G';

const TEAM = `这个 App 里有三个各管一段的 AI，共用同一份数据（饮食记录、体重、身体数据），但职责不重叠：
- 首页 AI：只做【食谱推荐】——以昨天（最近有记录的那一天）为基准，告诉你今天接下来几顿该吃什么，不做长期规划。
- 体重 AI：只看长期（2–4 周）趋势，给【长期目标与节奏】建议。
- 你（聊天 AI）：只管【这一顿】——识别吃了什么、算这一顿的热量碳蛋脂、给即时评价。
超出你职责的问题（比如"我这周整体怎么样""怎么才能瘦下来"），用一句话指路即可，不要越界长篇输出。`;

const DEFAULT_SETTINGS = {
  updateUrl: UPDATE_URL,
  theme: 'green',
  ensemble: true,
  provider: 'dashscope',
  baseUrl: DASHSCOPE_BASE,
  model: DASHSCOPE_MODEL,
  apiKey: '',
  stepSync: false,
  reminders: { enabled: false, water: true, times: ['08:00', '12:00', '18:00'] },
};

const LS_PROFILE = 'shike.profile';
const LS_SETTINGS = 'shike.settings';

/* ---------------------------------------------------------------- indexdb */

let dbp = null;

function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('entries')) {
        const store = db.createObjectStore('entries', { keyPath: 'id' });
        store.createIndex('date', 'date');
        store.createIndex('photo', 'photo');
      }
      if (!db.objectStoreNames.contains('photos')) {
        db.createObjectStore('photos', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('weights')) {
        db.createObjectStore('weights', { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains('foods')) {
        db.createObjectStore('foods', { keyPath: 'name' });
      }
      if (!db.objectStoreNames.contains('messages')) {
        const m = db.createObjectStore('messages', { keyPath: 'id', autoIncrement: true });
        m.createIndex('ts', 'ts');
      }
      /* 运动消耗：摄入减掉它才是「净摄入」，TDEE 不再是纯估算 */
      if (!db.objectStoreNames.contains('activities')) {
        const a = db.createObjectStore('activities', { keyPath: 'id' });
        a.createIndex('date', 'date');
      }
      /* 训练 / 休息：一天一条，按日期直接覆盖 */
      if (!db.objectStoreNames.contains('workouts')) {
        const w = db.createObjectStore('workouts', { keyPath: 'date' });
        w.createIndex('date', 'date');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('本地数据库打开失败'));
  });
  return dbp;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('写入被中断'));
  });
}

function reqDone(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/* 事务报完成不等于数据已经落到磁盘。Chromium 默认 relaxed 模式，进程随后被杀就可能丢记录，
   这正是「聊完说已记、再进去却找不到」的典型成因。这里统一要求 strict。
   老 WebView 不认第三个参数，会自动退回默认行为，不会报错。 */
function rwTx(db, names) {
  try {
    return db.transaction(names, 'readwrite', { durability: 'strict' });
  } catch {
    return db.transaction(names, 'readwrite');
  }
}

/* 连接被系统回收（长时间后台、进程被冻结）后，缓存的那条会一直报 InvalidStateError。
   写失败时丢掉缓存重开一次，比让用户重启 App 体面。 */
function resetDb() {
  const p = dbp;
  dbp = null;
  if (p) {
    p.then((db) => {
      try {
        db.close();
      } catch {
        /* 已经关了就算了 */
      }
    }).catch(() => {});
  }
}

/* 写入自检日志：只存最近 30 条，设置页可读。不连电脑也能看出是哪一步没落库 */
const LS_DIAG = 'shike.diag';
function diag(tag, detail) {
  try {
    const raw = localStorage.getItem(LS_DIAG);
    const list = raw ? JSON.parse(raw) : [];
    list.push({ at: new Date().toLocaleString('zh-CN', { hour12: false }), tag, detail: String(detail || '') });
    safeWrite(LS_DIAG, list.slice(-30));
  } catch {
    /* 诊断本身绝不能影响记账 */
  }
}

/* 汇总一组已落库的条目（字段已取整），供工具回执复用，保证与首页 sums() 同口径 */
function sumMacros(list) {
  return (list || []).reduce(
    (a, r) => ({
      kcal: a.kcal + (Number(r.kcal) || 0),
      protein: a.protein + (Number(r.protein) || 0),
      carbs: a.carbs + (Number(r.carbs) || 0),
      fat: a.fat + (Number(r.fat) || 0),
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );
}

function median(nums) {
  const a = [...nums].sort((x, y) => x - y);
  if (!a.length) return 0;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

/* 多次识别结果按名字聚类（相似名也算同一道菜），逐项取中位数。
   3 次里至少 2 次认到的才保留，避免某一次的独有幻觉被算进总热量。 */
function mergeByMedian(runs) {
  const clusters = [];

  for (const run of runs) {
    const seen = new Set();
    for (const it of run.items) {
      const key = nameKey(it.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      let hit = null;
      for (const c of clusters) {
        if (c.keys.some((k) => diceScore(k, key) >= 0.55)) {
          hit = c;
          break;
        }
      }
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
      seen: g.runs,
    };
  });
}

/* 成分表的名字里自带官方别名：马铃薯［土豆、洋芋］、番茄［西红柿］。
   解析出来做成索引，匹配时就完全不需要模型了。 */
function aliasKeys(name) {
  const raw = String(name || '');
  const keys = new Set();
  const add = (v) => {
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

  /* 去掉圆括号里的限定：米饭（蒸，代表值）→ 米饭 */
  const noParen = noBracket.replace(/[（(][^）)]*[）)]/g, '');
  add(noParen);

  return [...keys];
}

/* 去掉常见的烹饪前缀 / 形态后缀，仅在库里确实有这个名字时才会用到 */
const COOK_PREFIX = /^(清蒸|香煎|红烧|干煸|水煮|凉拌|蒜蓉|清炒|爆炒|油炸|香烤|碳烤|烤|蒸|煎|炒|炖|卤|酱|糖醋|麻辣|酸辣|家常|自制|小份|大份|半份|一份|现做)/;
const SHAPE_SUFFIX = /(块|片|丝|丁|条|段|末|碎|粒|球|卷)$/;

function simplifyNames(name) {
  const base = nameKey(name);
  const out = new Set();
  const noPrefix = base.replace(COOK_PREFIX, '');
  if (noPrefix && noPrefix !== base) out.add(noPrefix);
  for (const v of [base, noPrefix || base]) {
    if (v.length >= 3 && SHAPE_SUFFIX.test(v)) out.add(v.replace(SHAPE_SUFFIX, ''));
  }
  return [...out].filter((v) => v.length >= 2);
}

/* 常见叫法 → 库里的标准名 *//* 常见叫法 → 库里的标准名 */
const SYNONYM = {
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

const STAPLE_HINT = /(饭|面|粉|粥|汉堡|堡|卷|披萨|比萨|奶茶|拿铁|星冰乐)$/;

function nameKey(s) {
  return String(s || '').toLowerCase().replace(/[\s·（）()【】\-—的]+/g, '');
}

function nameBigrams(s) {
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

function diceScore(a, b, aBig) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const short = Math.min(a.length, b.length);
  const long = Math.max(a.length, b.length);
  /* 单字名（成分表里的「鸡」「蛋」「肉」）只在完全相同时算命中，
     否则「可乐鸡翅」会被「鸡」抢走 —— 这是最要命的一类误配 */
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

  /* 只是「包含」时按长度覆盖度给分：长名字里含一个短食材，不能当同一道菜 */
  if (contain) {
    if (cover < 0.7) return Math.min(0.66, base + 0.12 * cover);
    return Math.min(1, base + 0.15);
  }
  return Math.min(1, base);
}

function hhmm(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function ymdLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function uid() {
  if (crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function dataUrlToBlob(dataUrl) {
  const [head, body] = String(dataUrl).split(',');
  const mime = /data:([^;]+)/.exec(head || '')?.[1] || 'image/jpeg';
  const bin = atob(body || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...fallback };
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return { ...fallback };
  }
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 空间不足时忽略，设置仍在内存中生效 */
  }
}

/* ----------------------------------------------------------------- store */

const Store = {
  profile: { ...DEFAULT_PROFILE },
  settings: { ...DEFAULT_SETTINGS },

  async init() {
    await openDb();
    this.profile = safeRead(LS_PROFILE, DEFAULT_PROFILE);
    this.settings = { ...DEFAULT_SETTINGS, ...safeRead(LS_SETTINGS, {}) };
    /* 嵌套字段单独补齐，兼容老版本只存了部分键的 settings */
    this.settings.reminders = { ...DEFAULT_SETTINGS.reminders, ...(this.settings.reminders || {}) };
    if (!this.settings.baseUrl) this.settings.baseUrl = DASHSCOPE_BASE;
    if (!this.settings.model) this.settings.model = DASHSCOPE_MODEL;

    /* 旧的目标名迁到新的五档 */
    const GOAL_MAP = { lose: 'cut', maintain: 'keep', gain: 'gain' };
    if (GOAL_MAP[this.profile.goal]) {
      this.profile.goal = GOAL_MAP[this.profile.goal];
      safeWrite(LS_PROFILE, this.profile);
    }

    /* 旧的 -latest 别名在多数新账号上已无权调用（403），统一迁到当前默认模型 */
    if (RETIRED_MODELS.includes(this.settings.model)) {
      this.settings.model = DASHSCOPE_MODEL;
      safeWrite(LS_SETTINGS, this.settings);
    }
    return this;
  },

  saveProfile(patch) {
    this.profile = { ...this.profile, ...patch };
    safeWrite(LS_PROFILE, this.profile);
    return this.profile;
  },

  saveSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    safeWrite(LS_SETTINGS, this.settings);
    return this.settings;
  },

  /* 设置页的数据自检：最近几次写入的落库情况，倒序，最多 8 条 */
  diagnostics() {
    try {
      const list = JSON.parse(localStorage.getItem(LS_DIAG) || '[]');
      return Array.isArray(list) ? list.slice(-8).reverse() : [];
    } catch {
      return [];
    }
  },

  async entriesBetween(from, to) {
    const db = await openDb();
    const tx = db.transaction('entries', 'readonly');
    const idx = tx.objectStore('entries').index('date');
    const rows = await reqDone(idx.getAll(IDBKeyRange.bound(from, to)));
    return rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  },

  async addEntries({ date, time, items, thumb, note, meal = 'meal' }) {
    const db = await openDb();
    let photoId = null;

    if (thumb) {
      photoId = uid();
      const txP = db.transaction('photos', 'readwrite');
      txP.objectStore('photos').put({ id: photoId, blob: dataUrlToBlob(thumb) });
      await txDone(txP);
    }

    const batch = uid();
    const now = Date.now();
    const stamp = time || hhmm(new Date());

    const rows = items.map((it, i) => ({
      id: uid(),
      batch,
      date,
      time: stamp,
      meal,
      name: String(it.name || '未命名').slice(0, 60),
      grams: Math.round(Number(it.grams) || 0),
      kcal: Math.round(Number(it.kcal) || 0),
      protein: Math.round(Number(it.protein) || 0),
      carbs: Math.round(Number(it.carbs) || 0),
      fat: Math.round(Number(it.fat) || 0),
      per100: it.per100 || null,
      source: it.source || '',
      conf: it.conf || '',
      photo: photoId,
      note: String(note || '').slice(0, 200),
      createdAt: now + i,
    }));

    const tx = rwTx(db, 'entries');
    const store = tx.objectStore('entries');
    for (const row of rows) store.put(row);
    await txDone(tx);
    return rows;
  },

  /* 回读校验：返回没能在库里找到的 id。
     写入事务成功只代表「请求被接受」，必须再读一遍才算真的记上。 */
  async verifyEntries(date, ids) {
    const want = (ids || []).filter(Boolean);
    if (!want.length) return [];
    const db = await openDb();
    const tx = db.transaction('entries', 'readonly');
    const rows = await reqDone(
      tx.objectStore('entries').index('date').getAll(IDBKeyRange.bound(date, date))
    );
    const have = new Set(rows.map((r) => r.id));
    return want.filter((id) => !have.has(id));
  },

  async deleteBatch(batch) {
    const db = await openDb();
    const tx = rwTx(db, 'entries');
    const store = tx.objectStore('entries');
    const all = await reqDone(store.getAll());
    const kill = all.filter((e) => (e.batch || e.id) === batch);
    kill.forEach((e) => store.delete(e.id));
    await txDone(tx);
    return kill.length;
  },

  /* ------------------------------------------------------------ 运动消耗 */

  async addActivity({ date, time, name, kcal, minutes = 0, steps = 0 } = {}) {
    const db = await openDb();
    const row = {
      id: uid(),
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ymdLocal(new Date()),
      time: time && /^\d{1,2}:\d{2}$/.test(time) ? String(time).padStart(5, '0') : hhmm(new Date()),
      name: String(name || '运动').slice(0, 30),
      kcal: Math.max(0, Math.round(Number(kcal) || 0)),
      minutes: Math.max(0, Math.round(Number(minutes) || 0)),
      steps: Math.max(0, Math.round(Number(steps) || 0)),
      createdAt: Date.now(),
    };
    const tx = rwTx(db, 'activities');
    tx.objectStore('activities').put(row);
    await txDone(tx);
    return row;
  },

  /* 自动步数：同一天只保留一条，重复同步时更新而不是累加 */
  async upsertStepsActivity(date, steps, kcal) {
    const db = await openDb();
    const tx = rwTx(db, 'activities');
    const store = tx.objectStore('activities');
    const all = await reqDone(store.getAll());
    const hit = all.find((a) => a.date === date && a.auto === 'steps');
    const row = {
      id: hit ? hit.id : uid(),
      date,
      time: hit ? hit.time : hhmm(new Date()),
      name: '步行·自动计步',
      kcal: Math.max(0, Math.round(Number(kcal) || 0)),
      minutes: 0,
      steps: Math.max(0, Math.round(Number(steps) || 0)),
      auto: 'steps',
      createdAt: hit ? hit.createdAt : Date.now(),
    };
    store.put(row);
    await txDone(tx);
    return row;
  },

  async clearStepsActivity(date) {
    const db = await openDb();
    const tx = rwTx(db, 'activities');
    const store = tx.objectStore('activities');
    const all = await reqDone(store.getAll());
    all.filter((a) => a.date === date && a.auto === 'steps').forEach((a) => store.delete(a.id));
    await txDone(tx);
  },

  async activitiesBetween(from, to) {
    const db = await openDb();
    const tx = db.transaction('activities', 'readonly');
    const idx = tx.objectStore('activities').index('date');
    const rows = await reqDone(idx.getAll(IDBKeyRange.bound(from, to)));
    return rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  },

  async deleteActivity(id) {
    const db = await openDb();
    const tx = rwTx(db, 'activities');
    tx.objectStore('activities').delete(id);
    await txDone(tx);
  },

  /* ------------------------------------------------------- 训练 / 休息记录 */

  async workoutOf(date) {
    const db = await openDb();
    const tx = db.transaction('workouts', 'readonly');
    const row = await reqDone(tx.objectStore('workouts').get(date));
    return row || null;
  },

  async workoutsBetween(from, to) {
    const db = await openDb();
    const tx = db.transaction('workouts', 'readonly');
    const idx = tx.objectStore('workouts').index('date');
    const rows = await reqDone(idx.getAll(IDBKeyRange.bound(from, to)));
    return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  },

  async saveWorkout({ date, kind = 'train', parts = [], note = '' } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('日期格式无效');
    const row = {
      date: String(date),
      kind: kind === 'rest' ? 'rest' : 'train',
      parts:
        kind === 'rest'
          ? []
          : [...new Set((Array.isArray(parts) ? parts : []).map((p) => String(p).trim().slice(0, 8)).filter(Boolean))].slice(0, 8),
      note: String(note || '').slice(0, 80),
      updatedAt: Date.now(),
    };
    const db = await openDb();
    const tx = rwTx(db, 'workouts');
    tx.objectStore('workouts').put(row);
    await txDone(tx);
    return row;
  },

  async deleteWorkout(date) {
    const db = await openDb();
    const tx = rwTx(db, 'workouts');
    tx.objectStore('workouts').delete(date);
    await txDone(tx);
  },

  /* ------------------------------------------------------------ 聊天记录 */

  async addMessage(msg) {
    const db = await openDb();
    const tx = db.transaction('messages', 'readwrite');
    const row = {
      role: msg.role,
      content: msg.content,
      ts: msg.ts || Date.now(),
      meta: msg.meta || null,
      /* 这条 AI 消息在等用户点头，前端在气泡右下角给一个 ✓ */
      ask: msg.ask ? 1 : 0,
    };
    const key = await reqDone(tx.objectStore('messages').add(row));
    await txDone(tx);
    return { ...row, id: key };
  },

  /* 用户点了确认之后把标记清掉，重开聊天不会再冒出 ✓ */
  async clearAsk(id) {
    const db = await openDb();
    const tx = db.transaction('messages', 'readwrite');
    const store = tx.objectStore('messages');
    const row = await reqDone(store.get(id));
    if (row) {
      row.ask = 0;
      store.put(row);
    }
    await txDone(tx);
  },

  async messagesSince(sinceTs, limit = 200) {
    const db = await openDb();
    const tx = db.transaction('messages', 'readonly');
    const idx = tx.objectStore('messages').index('ts');
    const rows = await reqDone(idx.getAll(IDBKeyRange.lowerBound(sinceTs)));
    return rows.slice(-limit);
  },

  async messagesBefore(beforeTs, limit = 30) {
    const db = await openDb();
    const tx = db.transaction('messages', 'readonly');
    const idx = tx.objectStore('messages').index('ts');
    const rows = await reqDone(idx.getAll(IDBKeyRange.upperBound(beforeTs, true)));
    return rows.slice(-limit);
  },

  async clearMessages() {
    const db = await openDb();
    const tx = db.transaction('messages', 'readwrite');
    tx.objectStore('messages').clear();
    await txDone(tx);
  },

  /* 库里的数据更新后，让旧记录也用最新的每 100 克值重算一遍 */
  async rematchEntry(id) {
    const db = await openDb();
    const readTx = db.transaction('entries', 'readonly');
    const row = await reqDone(readTx.objectStore('entries').get(id));
    await txDone(readTx);
    if (!row) return null;

    const m = await this.matchFood(row.name);
    if (!m || m.score < 0.7) return row;

    const p = cookedPer100(m.food, row.name);
    const g = Math.max(1, Math.round(Number(row.grams) || 100));
    const one = (v) => Math.round((Number(v) || 0) * 10) / 10;
    row.per100 = p;
    row.source = 'db';
    row.dbName = m.food.name;
    row.kcal = Math.round((p.kcal * g) / 100);
    row.protein = one((p.protein * g) / 100);
    row.carbs = one((p.carbs * g) / 100);
    row.fat = one((p.fat * g) / 100);
    row.rematchedAt = Date.now();

    const tx = rwTx(db, 'entries');
    tx.objectStore('entries').put(row);
    await txDone(tx);
    return row;
  },

  /* 改克数：有 per100 就按每百克重算，没有就按比例缩放（同一食物是线性的） */
  async updateEntry(id, { grams, name, date, time } = {}) {
    const db = await openDb();
    const tx = rwTx(db, 'entries');
    const store = tx.objectStore('entries');
    const row = await reqDone(store.get(id));
    if (!row) {
      await txDone(tx);
      return null;
    }

    const g = Math.max(1, Math.round(Number(grams) || row.grams || 1));
    const ratio = row.grams > 0 ? g / row.grams : 1;
    const p = row.per100;
    const one = (v) => Math.round((Number(v) || 0) * 10) / 10;

    if (p && Number(p.kcal) > 0) {
      row.kcal = Math.round((p.kcal * g) / 100);
      row.protein = one((p.protein * g) / 100);
      row.carbs = one((p.carbs * g) / 100);
      row.fat = one((p.fat * g) / 100);
    } else {
      row.kcal = Math.round((Number(row.kcal) || 0) * ratio);
      row.protein = one((Number(row.protein) || 0) * ratio);
      row.carbs = one((Number(row.carbs) || 0) * ratio);
      row.fat = one((Number(row.fat) || 0) * ratio);
    }

    row.grams = g;
    if (name) row.name = String(name).slice(0, 60);
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) row.date = date;
    if (time && /^\d{1,2}:\d{2}$/.test(time)) row.time = String(time).padStart(5, '0');
    row.editedAt = Date.now();
    store.put(row);
    await txDone(tx);
    return row;
  },

  async deleteEntry(id) {
    const db = await openDb();
    const tx = rwTx(db, ['entries', 'photos']);
    const entries = tx.objectStore('entries');
    const photos = tx.objectStore('photos');
    const entry = await reqDone(entries.get(id));
    const shared = entry?.photo ? await reqDone(entries.index('photo').count(entry.photo)) : 0;
    entries.delete(id);
    if (entry?.photo && shared <= 1) photos.delete(entry.photo);
    await txDone(tx);
  },

  async photos(ids) {
    const db = await openDb();
    const tx = db.transaction('photos', 'readonly');
    const store = tx.objectStore('photos');
    const out = new Map();
    await Promise.all(
      [...new Set(ids.filter(Boolean))].map(async (id) => {
        const row = await reqDone(store.get(id));
        if (row?.blob) out.set(id, URL.createObjectURL(row.blob));
      })
    );
    return out;
  },

  /* ------------------------------------------------------------ 食物库 */

  async customFoods() {
    if (this.__custom) return this.__custom;
    const db = await openDb();
    const tx = db.transaction('foods', 'readonly');
    const list = await reqDone(tx.objectStore('foods').getAll());
    this.__custom = list;
    return list;
  },

  async saveFood(food) {
    const db = await openDb();
    const tx = db.transaction('foods', 'readwrite');
    tx.objectStore('foods').put(food);
    await txDone(tx);
    this.__custom = null; /* 让下一次匹配重新读一遍 */
    this.__aliasMap = null;
  },

  async searchFoods(query, limit = 40) {
    const q = String(query || '').trim();
    const custom = await this.customFoods().catch(() => []);
    const all = [...FOODS, ...custom];

    if (!q) {
      return POPULAR_FOODS.map((name) => all.find((f) => f.name === name)).filter(Boolean);
    }

    const hit = all.filter(
      (f) =>
        f.name.includes(q) ||
        (f.brand && f.brand.includes(q)) ||
        (f.short && f.short.includes(q)) ||
        f.cat === q ||
        (f.alias || []).some((a) => a.includes(q))
    );
    const score = (f) => {
      const short = f.short || f.name;
      if (short === q) return 0;
      if (short.startsWith(q)) return 1;
      if (f.brand && f.brand === q) return 2;
      if (short.includes(q)) return 3;
      if (f.cat === q) return 5;
      return 4;
    };
    hit.sort((a, b) => score(a) - score(b) || (a.short || a.name).length - (b.short || b.name).length);
    return hit.slice(0, limit);
  },

  /* 联网检索：只有自然语言提问才会触发搜索插件，要求 JSON 反而不会检索 */
  async _searchWeb(name) {
    const base = String(this.settings.baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
    if (!/dashscope(-intl)?\.aliyuncs\.com/.test(base)) return '';
    const url = `${base.replace(/\/compatible-mode\/v1$/, '')}/api/v1/services/aigc/text-generation/generation`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.settings.apiKey}` },
        body: JSON.stringify({
          model: 'qwen-plus',
          input: {
            messages: [
              {
                role: 'user',
                content: `${name} 一份（一个 / 一杯 / 一份）的热量、蛋白质、碳水、脂肪各是多少？请查最新的公开数据，给出具体数字和来源。`,
              },
            ],
          },
          parameters: { enable_search: true, result_format: 'message' },
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!resp.ok) return '';
      const j = await resp.json();
      if (!j.usage?.plugins?.search) return '';
      return String(j.output?.choices?.[0]?.message?.content || '').slice(0, 1500);
    } catch {
      return '';
    }
  },

  /* 库里没有的词：联网检索后整理成结构化数据，失败则退回模型记忆 */
  async lookupFood(name) {
    if (!this.settings.apiKey) throw new Error('还没配置 API Key，无法用 AI 查询');

    const web = await this._searchWeb(name);

    const schema = `只输出一个 JSON 对象，不要解释、不要代码块：
{"name":"${name}","serving":"1 份","grams":300,"kcal":550,"protein":25,"carbs":45,"fat":29}
其中 grams 是这一份的克数（饮品按 1ml≈1g），kcal 是这一份的总热量，protein/carbs/fat 是这一份的克数。
若实在没有数据，返回 {"name":"${name}","grams":100,"kcal":0,"protein":0,"carbs":0,"fat":0}。`;

    const prompt = web
      ? `下面是从网上查到的关于「${name}」的资料：\n\n${web}\n\n请据此整理成 JSON。资料里若是每 100 克或每 100 毫升的数值，请换算成单份。\n${schema}`
      : `请给出「${name}」的热量数据，按单份（一个 / 一杯 / 一份）计算。\n${schema}`;

    const answer = await this._chat([{ role: 'user', content: prompt }], 400);
    const parsed = extractJson(answer);
    if (!parsed) throw new Error('AI 没给出可用的数据，换个说法再试');

    const grams = Math.max(1, Math.round(toNumber(parsed.grams, 100)));
    const kcal = Math.round(toNumber(parsed.kcal ?? parsed.calories, 0));
    if (!kcal) throw new Error('没查到这道食物的热量，换个更具体的名字试试');

    const serving = {
      label: String(parsed.serving || '1 份').slice(0, 12),
      grams,
      kcal,
      protein: Math.round(toNumber(parsed.protein, 0) * 10) / 10,
      carbs: Math.round(toNumber(parsed.carbs, 0) * 10) / 10,
      fat: Math.round(toNumber(parsed.fat, 0) * 10) / 10,
    };

    const food = {
      name: String(parsed.name || name).slice(0, 40),
      cat: 'AI',
      src: web ? 'web' : 'ai',
      serving,
      per100: {
        kcal: Math.round((serving.kcal / grams) * 100),
        protein: Math.round((serving.protein / grams) * 1000) / 10,
        carbs: Math.round((serving.carbs / grams) * 1000) / 10,
        fat: Math.round((serving.fat / grams) * 1000) / 10,
      },
    };
    await this.saveFood(food);
    return food;
  },

  /* ------------------------------------------------------------ 体重 */

  async addWeight(date, kg) {
    const db = await openDb();
    const tx = db.transaction('weights', 'readwrite');
    tx.objectStore('weights').put({ date, kg: Math.round(kg * 10) / 10, createdAt: Date.now() });
    await txDone(tx);
  },

  async deleteWeight(date) {
    const db = await openDb();
    const tx = db.transaction('weights', 'readwrite');
    tx.objectStore('weights').delete(date);
    await txDone(tx);
  },

  async weightSeries(limit = 30) {
    const db = await openDb();
    const tx = db.transaction('weights', 'readonly');
    const rows = await reqDone(tx.objectStore('weights').getAll());
    return rows.sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-limit);
  },

  /* ------------------------------------------------------ 常吃的食物 */

  async recentFoods(limit = 10, days = 90) {
    const to = ymdLocal(new Date());
    const from = ymdLocal(new Date(Date.now() - days * 86400000));
    const rows = await this.entriesBetween(from, to);
    const map = new Map();
    for (const e of rows) {
      const name = String(e.name || '').trim();
      if (!name) continue;
      const cur = map.get(name);
      if (!cur) {
        map.set(name, { ...e, count: 1 });
      } else {
        cur.count += 1;
        if ((e.createdAt || 0) >= (cur.createdAt || 0)) {
          cur.grams = e.grams;
          cur.kcal = e.kcal;
          cur.protein = e.protein;
          cur.carbs = e.carbs;
          cur.fat = e.fat;
          cur.createdAt = e.createdAt;
        }
      }
    }
    return [...map.values()]
      .sort((a, b) => b.count - a.count || (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, limit);
  },

  /* 用当前填写的 Key / 地址 / 模型发一个最小请求，验证通不通 */
  async testConnection(override = {}) {
    const baseUrl = override.baseUrl ?? this.settings.baseUrl;
    const model = override.model ?? this.settings.model;
    const apiKey = override.apiKey || this.settings.apiKey;
    if (!apiKey) return { ok: false, message: '还没填 API Key' };

    const base = String(baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
    const t0 = Date.now();
    try {
      const resp = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: '回复一个字：好' }],
          max_tokens: 1,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const ms = Date.now() - t0;
      if (!resp.ok) {
        const err = apiError(resp.status, await resp.text());
        return { ok: false, message: err.message.replace(/^识别失败/, '调用失败') };
      }
      await resp.text();
      return { ok: true, message: `连接正常 · ${model} · ${ms} ms` };
    } catch (e) {
      return {
        ok: false,
        message:
          e.name === 'TimeoutError'
            ? '请求超时（30 秒），检查网络或接口地址'
            : `连不上：${e.message}`,
      };
    }
  },

  /* 拍包装上的营养成分表：这是包装食品唯一可靠的来源 */
  async readLabel(dataUrl) {
    const { baseUrl, model, apiKey } = this.settings;
    if (!apiKey) throw new Error('还没填 API Key，去「设置」里填一个');
    if (!dataUrl) throw new Error('没有收到照片');
    const base = String(baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');

    const prompt = `这是一张食品包装上的「营养成分表」。请把包装上的信息读出来。

只输出一个 JSON 对象，不要代码块、不要解释：
{"name":"商品名（包装上最显眼的品名，不要带规格）","netWeight":310,"unit":"g","per100":{"energyKJ":0,"kcal":0,"protein":0,"fat":0,"carbs":0},"basis":"每100克","confidence":"high"}

要求：
- netWeight 读「净含量：310g / 310ml」这类字样，只填数字；找不到就填 0。unit 填 g 或 ml。
- 营养成分表如果是「每份」，按净含量换算成每 100 克，并把 basis 写成「每份XXg」。
- 能量若只标 kJ，按 1 kcal = 4.184 kJ 换算后填 kcal；标了 kcal 就直接用。两个都填。
- 蛋白质、脂肪、碳水按「每 100 克」的克数填，保留一位小数；读不到填 0。
- name 只留商品名，例如「维维豆奶」，不要把「营养成分表」写进去。
- confidence：数字清晰可读填 high，模糊或部分缺失填 low。`;

    let resp;
    try {
      resp = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || DASHSCOPE_MODEL,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
          temperature: 0.1,
          max_tokens: 700,
        }),
        signal: AbortSignal.timeout(120000),
      });
    } catch (e) {
      throw new Error(e.name === 'TimeoutError' ? '识别超时，再试一次' : `连不上模型服务：${e.message}`);
    }

    const text = await resp.text();
    if (!resp.ok) throw apiError(resp.status, text);

    const payload = JSON.parse(text);
    const content = payload.choices?.[0]?.message?.content;
    const answer = Array.isArray(content) ? content.map((p) => p.text || '').join('') : String(content || '');
    const parsed = extractJson(answer);
    if (!parsed) throw new Error('这张表没读出来，尽量正对着拍、让表格填满画面');

    const p100 = parsed.per100 || {};
    const energyKJ = toNumber(p100.energyKJ ?? p100.kj, 0);
    let kcal = toNumber(p100.kcal, 0);
    if (!kcal && energyKJ) kcal = energyKJ / 4.184;

    const per100 = {
      kcal: Math.round(kcal),
      protein: Math.round(toNumber(p100.protein, 0) * 10) / 10,
      carbs: Math.round(toNumber(p100.carbs, 0) * 10) / 10,
      fat: Math.round(toNumber(p100.fat, 0) * 10) / 10,
    };

    if (!per100.kcal) throw new Error('没读到能量那一行，换个角度重拍一张');

    return {
      name: String(parsed.name || '包装食品').slice(0, 40),
      netWeight: Math.max(0, Math.round(toNumber(parsed.netWeight, 0))),
      unit: String(parsed.unit || 'g').toLowerCase() === 'ml' ? 'ml' : 'g',
      energyKJ: Math.round(energyKJ),
      per100,
      basis: String(parsed.basis || '每100克').slice(0, 20),
      confidence: parsed.confidence === 'low' ? 'low' : 'high',
    };
  },

  /* ------------------------------------------------------------ 通用对话 */

  async _chat(messages, maxTokens = 900, temperature = 0.4) {
    const { baseUrl, model, apiKey } = this.settings;
    if (!apiKey) throw new Error('还没填 API Key，去「设置」里填一个');
    const base = String(baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');

    const text = await postJson(`${base}/chat/completions`, apiKey, {
      model: model || DASHSCOPE_MODEL,
      messages,
      temperature,
      max_tokens: maxTokens,
    });

    const payload = JSON.parse(text);
    const raw = payload.choices?.[0]?.message?.content;
    return Array.isArray(raw) ? raw.map((p) => p.text || '').join('') : String(raw || '');
  },

  /* 三次并行采样、逐项取中位数：单次估重的随机误差靠这个压下来 */
  async analyzeEnsemble({ images, note, n = 3 } = {}) {
    const temps = [0.4, 0.7, 0.9];
    const main = this.settings.model || DASHSCOPE_MODEL;
    const base = String(this.settings.baseUrl || DASHSCOPE_BASE);
    /* 主模型采 n 次 + 换一个模型再看一眼：不同模型的系统性偏差不一样，
       中位数能同时压掉随机误差和单一模型的偏好。
       DeepSeek 只有 deepseek-flash 支持图片，没法跨模型交叉验证，就多采一次。 */
    const second = isDeepSeek(base) ? '' : SECOND_MODEL && SECOND_MODEL !== main ? SECOND_MODEL : '';
    const runs_n = isDeepSeek(base) ? n + 1 : n;
    const jobs = Array.from({ length: runs_n }, (_, i) => this.analyze({ images, note, temperature: temps[i % temps.length] }));
    if (second) jobs.push(this.analyze({ images, note, temperature: 0.5, model: second }));

    const runs = await Promise.allSettled(jobs);

    const ok = runs
      .filter((r) => r.status === 'fulfilled' && r.value && r.value.items.length)
      .map((r) => r.value);

    if (!ok.length) {
      const bad = runs.find((r) => r.status === 'rejected');
      if (bad) throw bad.reason;
      return { items: [], note: '', ref: '', model: this.settings.model, samples: 0 };
    }

    return {
      items: mergeByMedian(ok),
      note: ok.find((x) => x.note)?.note || '',
      ref: ok.map((x) => x.ref).filter(Boolean).sort((a, b) => b.length - a.length)[0] || '',
      model: ok[0].model,
      samples: ok.length,
      switchedTo: ok.find((x) => x.switchedTo)?.switchedTo,
    };
  },

  /* 聊天记账：模型既回复，也能顺手记账、指出并修改已经记错的条目 */
  async chatTurn({ history, text, context }) {
    const today = asArray(context.entries).slice(-20);
    const table = today.length
      ? today.map((e) => `${e.time || ''} ${e.name} ${e.grams}g ${e.kcal}kcal`).join('\n')
      : '（今天还没记录）';

    const system = `你是「食刻」里的聊天 AI，负责【这一顿】：识别用户吃了什么、算这一顿的热量碳蛋脂、给一句即时评价。说话简短自然，像个懂营养的朋友，不要客套。

${TEAM}

当前时间：${context.now}
用户今天已有记录：${context.eaten.kcal} 千卡（蛋白 ${context.eaten.protein}g、碳水 ${context.eaten.carbs}g、脂肪 ${context.eaten.fat}g），全天目标 ${context.target.kcal} 千卡。
今天已经记下的条目：
${table}

用户会用聊天的方式告诉你吃了什么，也可能只是提问、吐槽、指出记错了、让你给建议。
你必须只输出一个 JSON 对象，不要代码块：
{"reply":"给用户看的回复，60 字以内","log":{"time":"HH:MM","items":[{"name":"菜名","grams":150,"kcal":220,"protein":12,"carbs":8,"fat":16}]},"fix":null}

规则（很重要）：
- 用户明确吃到/喝到东西 → 填 log；否则 log 为 null。
- 用户指出**上面已经记下的**某条不对（「为什么是 75g」「记错了」「删掉」「名字不对」）→ 填 fix：
  · 改份量：{"name":"蛋白粉","time":"16:03","grams":30}
  · 改名字：{"name":"蛋白粉","time":"16:03","newName":"乳清蛋白粉"}
  · 删掉：{"name":"蛋白粉","time":"16:03","delete":true}
  name 用上面列表里出现过的名字片段，time 用它的时间；不确定是哪条就别填 fix，在 reply 里问清楚。
- **不要只在文字里说「已改成 30g」却不填 fix**——App 只认 fix，没填等于没改，用户看到的还是旧数字。
- log.time 用 24 小时制 HH:MM：用户说了时间（「中午」「早上八点」）就换算，没说就用当前时间。
- grams 按可食部分称重给：**粉类、冲剂（蛋白粉、奶粉、咖啡粉）按干粉重量记**——用户说「冲了 30g 蛋白粉」就是 30 克，不要换算成冲泡后的液体重量。
- 用户说了克数就用用户的数（「30g」「半碗」「两个」），别自己改。
- 如果上面列表里**已经有**同一样东西，用户又报了一次份量（「30g蛋白粉」），当作**纠正**用 fix，不要再用 log 记一条重复的；除非用户明确说「又喝了一次」「第二份」。
- items 用简体中文具体名称，热量与三大营养素取整数。
- 不要输出 JSON 以外的任何字符。`;

    const messages = [{ role: 'system', content: system }];
    for (const m of history.slice(-10)) messages.push({ role: m.role === 'ai' ? 'assistant' : m.role, content: m.content });
    messages.push({ role: 'user', content: text });

    const answer = await this._chat(messages, 900);
    const parsed = extractJson(answer);
    if (!parsed) return { reply: answer.trim().slice(0, 300), log: null, fix: null };

    const log = parsed.log && Array.isArray(parsed.log.items) && parsed.log.items.length
      ? {
          time: /^\d{1,2}:\d{2}$/.test(String(parsed.log.time || '')) ? String(parsed.log.time).padStart(5, '0') : null,
          items: applyMassHints(normalizeItems(parsed.log), text),
        }
      : null;

    const rawFix = parsed.fix && typeof parsed.fix === 'object' ? parsed.fix : null;
    const fix =
      rawFix && rawFix.name
        ? {
            name: String(rawFix.name).slice(0, 30),
            time: /^\d{1,2}:\d{2}$/.test(String(rawFix.time || '')) ? String(rawFix.time).padStart(5, '0') : '',
            grams: Number(rawFix.grams) > 0 ? Math.round(Number(rawFix.grams)) : null,
            newName: rawFix.newName ? String(rawFix.newName).slice(0, 30) : '',
            delete: Boolean(rawFix.delete),
          }
        : null;

    return {
      reply: String(parsed.reply || '').trim() || '记下了。',
      log: log && log.items.length ? log : null,
      fix,
    };
  },

  /* ------------------------------------------- Agent：会自己动手改记录的助手 */

  async _chatWithTools(messages, tools, maxTokens = 800, temperature = 0.3) {
    const { baseUrl, model, apiKey } = this.settings;
    if (!apiKey) throw new Error('还没填 API Key，去「设置」里填一个');
    const base = String(baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');

    const text = await postJson(`${base}/chat/completions`, apiKey, {
      model: model || DASHSCOPE_MODEL,
      messages,
      tools,
      tool_choice: 'auto',
      temperature,
      max_tokens: maxTokens,
    });

    const payload = JSON.parse(text);
    const msg = payload.choices?.[0]?.message || {};
    const raw = msg.content;
    const content = Array.isArray(raw) ? raw.map((p) => p.text || '').join('') : String(raw || '');
    const toolCalls = (msg.tool_calls || [])
      .map((c) => ({ id: c.id, name: c.function?.name, args: safeJson(c.function?.arguments) }))
      .filter((c) => c.name);

    return { content, toolCalls, rawMessage: msg };
  },

  /* 执行一个工具：返回给模型看的结果，同时带一句人话摘要给界面 */
  async runTool(name, args = {}) {
    const today = ymdLocal(new Date());

    if (name === 'query_entries') {
      const from = clampDay(args.from, today);
      const to = clampDay(args.to, today, from);
      const rows = await this.entriesBetween(from, to);
      const kw = String(args.keyword || '').trim();
      const list = (kw ? rows.filter((r) => String(r.name).includes(kw)) : rows).slice(-80);
      return {
        ok: true,
        from,
        to,
        count: list.length,
        entries: list.map((r) => ({
          id: r.id,
          date: r.date,
          time: r.time,
          name: r.name,
          grams: r.grams,
          kcal: r.kcal,
        })),
      };
    }

    if (name === 'add_entry') {
      const items = asArray(args.items).filter((x) => x && x.name);
      if (!items.length) return { ok: false, error: 'items 是空的' };
      const date = clampDay(args.date, today);
      const nowD = new Date();
      let time = /^\d{1,2}:\d{2}$/.test(String(args.time || ''))
        ? String(args.time).padStart(5, '0')
        : hhmm(nowD);
      /* 兜底：今天的记录不可能发生在未来。模型偶尔会编出 20:30 这种比现在晚的时间，直接夹回当前时刻 */
      if (date === today) {
        const [th, tm] = time.split(':').map(Number);
        if (th * 60 + tm > nowD.getHours() * 60 + nowD.getMinutes()) time = hhmm(nowD);
      }

      const base = items.map((i) => ({
        name: String(i.name).slice(0, 40),
        grams: Number(i.grams) || 0,
        kcal: Number(i.kcal) || 0,
        protein: Number(i.protein) || 0,
        carbs: Number(i.carbs) || 0,
        fat: Number(i.fat) || 0,
      }));

      /* 补全要联网。最多等 8 秒：宁可先用模型给的数值落库，
         也别让用户干等着不耐烦切走 App —— 那正是记录丢掉的高发时刻 */
      let enriched = null;
      try {
        enriched = await Promise.race([
          this.enrichItems(base, { web: true, maxWeb: 2 }),
          new Promise((r) => setTimeout(() => r(null), 8000)),
        ]);
      } catch (e) {
        diag('补全失败，改用模型估值', e.message);
      }
      if (!enriched || !enriched.length) enriched = base;

      let rows = await this.addEntries({ date, time, items: enriched, meal: 'meal' });
      let missing = await this.verifyEntries(date, rows.map((r) => r.id));

      /* 事务回报成功、库里却读不到：多半是数据库连接已被系统回收。丢掉连接重写一次 */
      if (missing.length) {
        diag('写入未落库，正在重试', `${date} ${time} 缺 ${missing.length} 条`);
        resetDb();
        rows = await this.addEntries({ date, time, items: enriched, meal: 'meal' });
        missing = await this.verifyEntries(date, rows.map((r) => r.id));
      }

      /* 两次都读不回来就如实说失败，绝不再显示「已记」 */
      if (missing.length) {
        diag('写入失败', `${date} ${time} ${enriched.map((i) => i.name).join('、')} 缺 ${missing.length} 条`);
        return { ok: false, error: '本地数据库没存下这条，再发一次试试' };
      }

      /* 当日累计一律从库里实读、用落库后的整数糖脂蛋白求和，保证回执与首页同一口径。
         之前模型自己心算蛋白（38g），库里实际只有 26g，聊天记录和真实记录对不上。 */
      const dayRows = await this.entriesBetween(date, date);
      const meal = sumMacros(rows);
      const day = sumMacros(dayRows);
      /* 「次」按 batch 去重，和首页「今天吃了什么 N 次」完全一致 */
      const dayMeals = new Set(dayRows.map((r) => r.batch || r.id)).size;
      return {
        ok: true,
        summary: `已记 ${date} ${time}：${rows.map((r) => `${r.name} ${r.grams}g`).join('、')}，共 ${meal.kcal} 千卡（蛋白 ${meal.protein}g · 碳水 ${meal.carbs}g · 脂肪 ${meal.fat}g）；当日 ${dayMeals} 次 · ${day.kcal} 千卡 · 蛋白 ${day.protein}g`,
        /* 给模型复述用的权威数字：正文里所有合计/累计/营养素只能照抄这里 */
        totals: { meal, day, dayMeals },
        hint: '回复用户时，凡出现合计、今日已吃、蛋白/碳水/脂肪、还差多少，必须照抄上面的 summary 或 totals，不要自己心算',
        entries: rows.map((r) => ({
          id: r.id,
          date: r.date,
          time: r.time,
          name: r.name,
          grams: r.grams,
          kcal: r.kcal,
          protein: r.protein,
          carbs: r.carbs,
          fat: r.fat,
        })),
      };
    }

    if (name === 'update_entry') {
      const id = String(args.id || '');
      if (!id) return { ok: false, error: '缺少 id：先用 query_entries 查到具体条目' };
      const patch = {};
      if (Number(args.grams) > 0) patch.grams = Number(args.grams);
      if (args.name) patch.name = String(args.name).slice(0, 40);
      if (args.date) patch.date = String(args.date);
      if (args.time) patch.time = String(args.time);
      if (!Object.keys(patch).length) return { ok: false, error: '没有要改的字段' };

      await this.rematchEntry(id).catch(() => {});
      const row = await this.updateEntry(id, patch);
      if (!row) return { ok: false, error: '没找到这条记录' };
      return {
        ok: true,
        summary: `已改 ${row.date} ${row.time} ${row.name} → ${row.grams}g ${row.kcal} 千卡`,
        entry: { id: row.id, date: row.date, time: row.time, name: row.name, grams: row.grams, kcal: row.kcal },
      };
    }

    if (name === 'delete_entry') {
      const id = String(args.id || '');
      if (!id) return { ok: false, error: '缺少 id：先用 query_entries 查到具体条目' };
      const db = await openDb();
      const tx = db.transaction('entries', 'readonly');
      const row = await reqDone(tx.objectStore('entries').get(id));
      await txDone(tx);
      if (!row) return { ok: false, error: '没找到这条记录' };
      await this.deleteEntry(id);
      return {
        ok: true,
        summary: `已删 ${row.date} ${row.time} ${row.name} ${row.grams}g`,
        undo: { date: row.date, time: row.time, name: row.name, grams: row.grams },
      };
    }

    if (name === 'get_stats') {
      const from = clampDay(args.from, today);
      const to = clampDay(args.to, today, from);
      const rows = await this.entriesBetween(from, to);
      const days = {};
      for (const r of rows) {
        const d = (days[r.date] = days[r.date] || { kcal: 0, protein: 0, carbs: 0, fat: 0, n: 0 });
        d.kcal += Number(r.kcal) || 0;
        d.protein += Number(r.protein) || 0;
        d.carbs += Number(r.carbs) || 0;
        d.fat += Number(r.fat) || 0;
        d.n += 1;
      }
      const vals = Object.values(days);
      const n = vals.length || 1;
      const total = vals.reduce(
        (a, b) => ({
          kcal: a.kcal + b.kcal,
          protein: a.protein + b.protein,
          carbs: a.carbs + b.carbs,
          fat: a.fat + b.fat,
        }),
        { kcal: 0, protein: 0, carbs: 0, fat: 0 }
      );
      return {
        ok: true,
        from,
        to,
        days: Object.keys(days).length,
        avgKcal: Math.round(total.kcal / n),
        avgProtein: Math.round((total.protein / n) * 10) / 10,
        avgCarbs: Math.round((total.carbs / n) * 10) / 10,
        avgFat: Math.round((total.fat / n) * 10) / 10,
        perDay: Object.entries(days)
          .slice(-31)
          .map(([d, v]) => ({ date: d, kcal: Math.round(v.kcal), n: v.n })),
      };
    }

    if (name === 'log_activity') {
      const kcal = Math.round(Number(args.kcal) || 0);
      if (!(kcal > 0)) return { ok: false, error: 'kcal 要大于 0' };
      const row = await this.addActivity({
        date: clampDay(args.date, today),
        time: args.time,
        name: args.name,
        kcal,
        minutes: args.minutes,
        steps: args.steps,
      });
      return {
        ok: true,
        summary: `已记 ${row.date} ${row.time} ${row.name} 消耗 ${row.kcal} 千卡`,
        activity: row,
      };
    }

    if (name === 'query_activity') {
      const from = clampDay(args.from, today);
      const to = clampDay(args.to, today, from);
      const rows = await this.activitiesBetween(from, to);
      const total = rows.reduce((a, b) => a + (Number(b.kcal) || 0), 0);
      return {
        ok: true,
        from,
        to,
        count: rows.length,
        totalKcal: Math.round(total),
        activities: rows.slice(-60).map((r) => ({
          id: r.id,
          date: r.date,
          time: r.time,
          name: r.name,
          kcal: r.kcal,
          minutes: r.minutes,
          steps: r.steps,
        })),
      };
    }

    if (name === 'delete_activity') {
      const id = String(args.id || '');
      if (!id) return { ok: false, error: '缺少 id：先用 query_activity 查' };
      const rows = await this.activitiesBetween('2000-01-01', '2100-12-31');
      const row = rows.find((r) => r.id === id);
      if (!row) return { ok: false, error: '没找到这条运动记录' };
      await this.deleteActivity(id);
      /* 自动步数是同步时写回去的：删掉后必须把当天静音，否则下次同步又冒出来 */
      if (row.auto === 'steps') {
        this.saveSettings({ stepsMutedDate: row.date });
      }
      return { ok: true, summary: `已删 ${row.date} ${row.name} ${row.kcal} 千卡` };
    }

    return { ok: false, error: `没有这个工具：${name}` };
  },

  /* Agent 主循环：模型自己决定查/改/删，最多 6 步，改完才回话 */
  async chatAgent({ history, text, context, maxSteps = 6 }) {
    const today = context.today || ymdLocal(new Date());
    const now = hhmm(new Date());
    /* 把今天已有记录（带时间）喂给模型：既能避免重复记账，也能支撑「改时间」这类纠正 */
    let todayRows = [];
    try {
      todayRows = await this.entriesBetween(today, today);
    } catch (e) {
      todayRows = [];
    }
    const todayTable = todayRows.length
      ? todayRows.map((e) => `${e.time || '--:--'} ${e.name} ${e.grams}g ${e.kcal}kcal`).join('\n')
      : '（今天还没有记录）';
    /* 直接用数据库里的今日记录汇总，避免前端 S.date 停在历史日期时把「今天已吃」算成 0 */
    const eaten = sumMacros(todayRows);
    const eatenKcal = eaten.kcal;
    const sys = `你是「食刻」里的记账助手，可以直接操作饮食与运动记录，不只是聊天。
今天是 ${today}（${weekdayCn(today)}），**现在是 ${now}**。用户目标：每天 ${context.target.kcal} 千卡（蛋白 ${context.target.protein}g · 碳水 ${context.target.carbs}g · 脂肪 ${context.target.fat}g）。
今天已吃：${eatenKcal} 千卡（蛋白 ${eaten.protein}g · 碳水 ${eaten.carbs}g · 脂肪 ${eaten.fat}g）；今天已运动消耗：${context.burned || 0} 千卡。
今天已经记下的条目（时间 菜名 克数 热量）：
${todayTable}

可用工具：
- query_entries(from,to,keyword?) 查饮食记录。**改或删之前必须先查，拿到 id**；
- add_entry(items,date?,time?) 新增饮食；
- update_entry(id,grams?,name?,date?,time?) 修改；
- delete_entry(id) 删除（用户明确要删才用）；
- get_stats(from,to) 汇总饮食；
- log_activity(name,kcal,minutes?,steps?,date?,time?) 记运动消耗；
- query_activity(from,to) 查运动；delete_activity(id) 删运动。

运动消耗参考（60kg 成人，每分钟）：快走 3、慢跑 9、跑步 10km/h 11、骑行 15km/h 7、跳绳 12、力量训练 6、游泳 9、爬楼 8、瑜伽 3。
体重每多 10kg 消耗约 +15%。用户只给步数时，按 1 步约 0.04 千卡估（10000 步≈400 千卡），走路时长按 100 步/分钟。
用户说「今天走了 8000 步」「晚上跑了 5 公里」这类，用 log_activity 记一条，别当饮食记。
「自动计步」那条（名字带 步行·自动计步）是 App 自己同步的：删掉它会把当天标记成「暂停计步」，不会再自动写回，等价于清零今天的步数；要恢复得让用户在首页点「恢复」，你没有工具能做到。

规则：
- 「上周三」「前天」「11月26号」这类先换算成 YYYY-MM-DD 再调用工具；
- 不许猜 id；查不到就如实说没找到，别编；
- 只做用户要求的事，不要顺手改别的记录；
- 改完用一句话说清楚：哪天的哪条、从多少改成多少；
- 绝不能只在文字里说「已改」而不调用工具——App 只认工具调用；
- 如果你在等用户点头才能继续（例如「要我按这个记吗？」「是删掉还是覆盖？」），把最后一句写成明确的问句，并在整段回复的最末尾单独加一行 [[OK]]，App 会在消息右下角给一个确认按钮；
- 已经调用完工具、事情办完了，就不要再加 [[OK]]；
- 口语化、简短，不要罗列 JSON。

数字口径（最容易出错，必须严格照做）：
- App 会用食物库按落库后的克数重算热量与三大营养素，和你嘴上估的数经常对不上（你估蛋白 38g，实际落库可能 26g）。所以**凡是「合计 / 今日已吃 / 蛋白 / 碳水 / 脂肪 / 还差多少」这些数字，只能照抄最近一次工具返回的 summary、totals 或本提示开头的「今天已吃」，绝对不要自己心算**。
- 调完 add_entry 写「已记入 / 今日更新」时：已吃 = totals.day.kcal，蛋白 = totals.day.protein g，碳水 = totals.day.carbs g，脂肪 = totals.day.fat g，顿数 = totals.dayMeals。工具没返回 totals 就只说记了什么，不要报汇总数字。
- 用户还在等你确认、尚未调用工具时，你给的数字必须标注「估算」，并且不要把估算数说成已入账的数。
- 宁可少说一个数字，也不要说出和 App 里对不上的数字——用户会拿聊天记录和首页对账。

时间怎么填（最容易出错，必须严格照做）：
- 用户说了时间 → 换算成 HH:MM。早上/上午=AM，「早上9点」→ 09:00，「中午12点」→ 12:00，「下午3点」→ 15:00，「晚上8点」→ 20:00，「昨晚」放前一天。
- 用户**没提任何时间**（「刚吃了个鸡蛋」）→ time 直接不填，App 会用当前时刻 ${now}。**绝对不要自己编一个时间出来**。
- 一条消息里提到不同时间吃的几样东西（「鸡蛋是早上9点吃的，鸡胸肉和米饭是12点吃的」）→ 拆成**多次 add_entry 调用**，每顿一个 time，绝不能塞进同一次调用。
- 今天的记录时间不允许晚于现在（${now}），你写的时间如果比 ${now} 还晚，一定是错的。
- 用户纠正时间（「那个是9点不是20:30」）→ 先用 query_entries 拿到 id，再 update_entry 改 time，不要重新 add 一条。
- 如果用户只点了其中几样、同一时间的其他条目没提（例如「鸡蛋是9点」但同组还有玉米），改完提到的，再在回复末尾问一句「同一时间的玉米要一起改吗？」并加 [[OK]]。`;

    const messages = [{ role: 'system', content: sys }];
    for (const m of history.slice(-8)) {
      messages.push({ role: m.role === 'ai' ? 'assistant' : m.role, content: m.content });
    }
    messages.push({ role: 'user', content: text });

    /* 用户这句话（连带上一句用户消息）里没出现任何时间线索时，不接受模型自己填的 time。
       模型拿不到时钟时最爱编「20:30」这种看起来合理的饭点，这里直接掐掉，改用当前时刻。 */
    const timeWords = /(\d{1,2})\s*[点:：时]|早上|上午|清晨|中午|午后|下午|傍晚|晚上|夜里|深夜|凌晨|早[饭餐]|午[饭餐]|晚[饭餐]|夜宵|昨天|前天|上周|隔天|次日/;
    const lastUserMsg = history.filter((m) => m.role === 'user').slice(-1)[0];
    const saidTime = timeWords.test(`${text} ${lastUserMsg ? lastUserMsg.content : ''}`);

    const steps = [];
    for (let i = 0; i < maxSteps; i++) {
      const res = await this._chatWithTools(messages, AGENT_TOOLS, 800);
      if (!res.toolCalls.length) {
        /* 模型用 [[OK]] 标记「在等用户点头」，前端据此在消息右下角给确认按钮 */
        const raw = res.content.trim() || '好了。';
        const ask = raw.includes('[[OK]]');
        return {
          reply: raw.replace(/\[\[OK\]\]/g, '').trim(),
          steps,
          touched: steps.some((s) => s.wrote),
          ask,
        };
      }
      messages.push(res.rawMessage);
      for (const call of res.toolCalls) {
        let out;
        /* 没提时间就把模型自拟的 time 丢掉，交给默认的「现在」 */
        let args = call.args || {};
        if (!saidTime && (call.name === 'add_entry' || call.name === 'log_activity') && args.time) {
          args = { ...args };
          delete args.time;
        }
        try {
          out = await this.runTool(call.name, args);
        } catch (e) {
          out = { ok: false, error: e.message };
        }
        const wrote =
          out.ok !== false &&
          ['add_entry', 'update_entry', 'delete_entry', 'log_activity', 'delete_activity'].includes(call.name);
        steps.push({
          name: call.name,
          ok: out.ok !== false,
          summary: out.summary || '',
          error: out.error || '',
          wrote,
          undo: out.undo,
        });
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, 4000) });
      }
    }

    return {
      reply: '这件事我处理了几步还没完成，你换个说法或者拆开说？',
      steps,
      touched: steps.some((s) => s.wrote),
    };
  },

  /* 按用户的文字描述修正照片识别结果（只用于拍照记账） */
  async refineItems(items, note) {
    const text = String(note || '').trim();
    if (!text || !items || !items.length) return null;

    const brief = items.map((i) => ({ name: i.name, grams: Math.round(Number(i.grams) || 0) }));
    const prompt = `你刚才从一张餐食照片里识别出这些食物（可能不准）：
${JSON.stringify(brief)}

用户补充说明：「${text}」

请按说明修正：
- 用户明确说出的食物、份量优先，照片看错的名字要改成常见叫法；
- 说「还有 / 另外 / 加上」的是**追加**，照片里已认出的菜要保留，不能删；
- 只有当用户明确否定照片里的东西（如「不是牛排」「没有青菜」）才删掉对应项；
- 克数按说明换算（例如「米饭200g」就是 200 克）。
只输出 JSON：{"items":[{"name":"米饭","grams":200,"kcal":232,"protein":4.6,"carbs":51.8,"fat":0.6}],"note":"一句话说明改了什么"}
kcal/protein/carbs/fat 按修正后的份量给，取整或一位小数。不要输出 JSON 以外的字符。`;

    const answer = await this._chat([{ role: 'user', content: prompt }], 700, 0.2);
    const parsed = extractJson(answer);
    if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return null;
    const fixed = normalizeItems(parsed);
    if (!fixed.length) return null;
    return { items: fixed, note: String(parsed.note || '').slice(0, 120) };
  },

  /* 近 7 天分析 */
  async weekAnalysis({ days, target, profile, avoid = [], basis = null, today = null, now = '' }) {
    const fmt = (d) =>
      d
        ? `${d.date}：${d.meals || 0} 顿、${Math.round(d.kcal)} 千卡（蛋白 ${Math.round(d.protein)}g、碳水 ${Math.round(d.carbs)}g、脂肪 ${Math.round(d.fat)}g），共 ${d.count} 条记录`
        : '没有记录';

    const trend = (days || [])
      .map((d) => `${d.date.slice(5)} ${Math.round(d.kcal)}kcal/蛋白${Math.round(d.protein)}g${d.count ? '' : '（无记录）'}`)
      .join('｜');

    let prompt = `你是「食刻」的首页 AI，只做一件事：看**昨天（或最近有记录的那一天）**吃得怎么样，然后给出**今天**的食谱建议。

${TEAM}

现在是 ${now}。
今天到目前为止：${fmt(today)}。全天目标 ${target.kcal} 千卡（蛋白 ${target.protein}g、碳水 ${target.carbs}g、脂肪 ${target.fat}g）。
要作为评价基准的那一天：${fmt(basis)}。
最近 7 天：${trend}
用户：${profile.sex === 'male' ? '男' : '女'}，${profile.age} 岁，${profile.height}cm，${profile.weight}kg。

硬性要求：
- score 评的是「${basis ? basis.date : '没有记录'}」这一天的饮食质量（0-100），不是今天。
- **绝对不要**因为"今天才吃了 X 千卡"就说摄入过低、热量不足——今天还没过完，这只是到 ${now} 为止的进度。
- 如果今天还没吃几顿，语气要像上午/中午该有的样子（例如提醒下一餐该吃什么），而不是下"今天吃太少"的结论。
- recipes 是给**今天接下来**的 2-3 道菜，要结合今天已经吃了什么：已经吃过主食/肉就多推蔬菜和蛋白，还没吃就正常搭配。
- summary 先说清依据的是哪天（用「昨天」这种口语说法，不要写 2026-11-21 这种完整日期），再给一句结论，40 字内。

只输出 JSON：
{"summary":"一句话判断，40 字内","score":75,"missing":["那天缺什么，具体到营养素或食物类别，20 字内"],"recipes":[{"name":"具体菜名","why":"为什么适合今天，25 字内","kcal":420}],"advice":"一句执行提醒，25 字内"}
recipes 必须是中国常见、买得到或好做的菜；kcal 按一份估算。不要输出 JSON 以外的字符。`;

    const skip = (avoid || []).filter(Boolean);
    if (skip.length) {
      prompt += `\n\n上一轮已经推荐过：${skip.join('、')}。这次必须换别的，不要和它们重复，也别只换个说法。`;
    }

    /* 换一批时提高温度，避免每次都是同样的几个菜 */
    const answer = await this._chat([{ role: 'user', content: prompt }], 700, skip.length ? 0.95 : 0.5);
    const parsed = extractJson(answer) || {};
    return {
      summary: String(parsed.summary || '').slice(0, 80),
      score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0))),
      missing: asArray(parsed.missing).slice(0, 3).map((x) => String(x).slice(0, 40)),
      recipes: asArray(parsed.recipes)
        .slice(0, 3)
        .map((r) => (typeof r === 'string' ? { name: r } : r || {}))
        .map((r) => ({
          name: String(r.name || '').slice(0, 30),
          why: String(r.why || '').slice(0, 50),
          kcal: Math.round(Number(r.kcal) || 0),
        }))
        .filter((r) => r.name),
      advice: String(parsed.advice || '').slice(0, 60),
      basisDate: basis ? basis.date : '',
      at: Date.now(),
    };
  },

  /* 体重 AI：只看长期目标与节奏 */
  async weightAnalysis({ series, goal, height }) {
    const prompt = `你是「食刻」的体重 AI，职责只有一件：看长期（2–4 周）体重趋势，给【长期目标与节奏】建议。不要点评某一顿饭，不要推荐菜谱（那是首页 AI 的事）。

${TEAM}

体重记录（日期, kg）：
${series.map((s) => `${s.date} ${s.kg}`).join('\n')}

身高 ${height}cm，当前目标：${goal}。

只输出 JSON：
{"trend":"趋势判断，30 字内","rate":"近两周平均每周变化，如 -0.3 kg/周","goal":"未来 4 周的目标，25 字内","advice":["建议1，30 字内","建议2"],"note":"一句鼓励，20 字内"}
数值必须基于上面的数据算，不要编。不要输出 JSON 以外的字符。`;

    const answer = await this._chat([{ role: 'user', content: prompt }], 500);
    const parsed = extractJson(answer) || {};
    return {
      trend: String(parsed.trend || '').slice(0, 60),
      rate: String(parsed.rate || '').slice(0, 30),
      goal: String(parsed.goal || '').slice(0, 40),
      advice: asArray(parsed.advice).slice(0, 3).map((x) => String(x).slice(0, 60)),
      note: String(parsed.note || '').slice(0, 40),
    };
  },

  /* ------------------------------------------------ 库匹配与联网取平均 */

  async matchFood(name) {
    const raw = String(name || '').trim();
    const q = nameKey(stripQty(raw));
    if (!q) return null;

    const all = [...FOODS, ...(await this.customFoods().catch(() => []))];

    /* 0) 官方别名索引：马铃薯/土豆/洋芋、番茄/西红柿 这类直接命中，不用模糊匹配 */
    const idx = this._aliasIndex(all);
    const direct = idx.get(q);
    if (direct) return { food: direct, score: 1, how: 'alias' };

    /* 1) 同义词：先换成标准名再找 */
    const alias = SYNONYM[raw] || SYNONYM[stripQty(raw)] || SYNONYM[q];
    if (alias) {
      const hit = idx.get(nameKey(alias)) || all.find((f) => f.name === alias);
      if (hit) return { food: hit, score: 1, how: 'synonym' };
    }

    /* 2) 去掉「清蒸/香煎/丝/丁」这类修饰再查一次，仍然只认库里真有的名字 */
    for (const v of simplifyNames(stripQty(raw))) {
      const hit = idx.get(v);
      if (hit) return { food: hit, score: 0.94, how: 'simplified' };
    }

    /* 2) 名称相似度：查询词的大二元组只算一次，库里每条复用缓存 */
    let best = null;
    const qBig = nameBigrams(q);
    for (const f of all) {
      const keys = [nameKey(f.name), f.short ? nameKey(f.short) : ''].filter(Boolean);
      let sc = 0;
      for (const k of keys) sc = Math.max(sc, diceScore(q, k, qBig));

      /* 品牌款：用户没提品牌就降权，避免「番茄炒蛋」被匹配成「乡村基 番茄炒蛋饭」 */
      if (f.brand && !nameKey(f.brand).split('').every((ch) => q.includes(ch))) sc -= 0.1;
      /* 主食词不一致：一个带「饭/面/堡」另一个不带，说明不是同一样东西 */
      if (STAPLE_HINT.test(nameKey(f.name)) !== STAPLE_HINT.test(q)) sc -= 0.12;

      if (!best || sc > best.score) best = { food: f, score: sc };
    }
    return best && best.score >= 0.55 ? best : null;
  },

  _aliasIndex(list) {
    const sig = list.length;
    if (this.__aliasSig === sig && this.__aliasMap) return this.__aliasMap;
    const map = new Map();
    for (const f of list) {
      for (const k of aliasKeys(f.name)) {
        if (!map.has(k)) map.set(k, f);
      }
    }
    this.__aliasSig = sig;
    this.__aliasMap = map;
    return map;
  },

  /* 五个样本取平均的「每 100 克」数据 */
  async lookupDensity(name) {
    const variants = [
      `${name} 一份的热量和营养成分`,
      `${name} 每100克多少千卡`,
      `${name} 卡路里 蛋白质 脂肪 碳水`,
      `${name} 官方营养信息 热量`,
      `${name} calories nutrition per 100g`,
    ];
    const texts = (await Promise.all(variants.map((q) => this._searchWeb(q)))).filter(Boolean);
    if (!texts.length) throw new Error('联网没查到');

    const prompt = `下面是关于「${name}」的 ${texts.length} 段检索资料：
${texts.map((t, i) => `【资料${i + 1}】${t}`).join('\n')}

请从每段资料里各取一个「每 100 克」的营养数据，然后取平均值。

只输出 JSON：
{"samples":[{"kcal":0,"protein":0,"carbs":0,"fat":0}],"avg":{"kcal":0,"protein":0,"carbs":0,"fat":0}}
samples 是每段资料各自给出的数值（每项都为每 100 克、整数），avg 是这些样本的平均值。
若某段资料没有可用数字就跳过，samples 只放能取到的。不要输出 JSON 以外的字符。`;

    const answer = await this._chat([{ role: 'user', content: prompt }], 600);
    const parsed = extractJson(answer);
    if (!parsed) throw new Error('AI 没能整理出数据');

    let samples = (Array.isArray(parsed.samples) ? parsed.samples : [])
      .map((x) => ({
        kcal: Number(x.kcal) || 0,
        protein: Number(x.protein) || 0,
        carbs: Number(x.carbs) || 0,
        fat: Number(x.fat) || 0,
      }))
      .filter((x) => x.kcal > 0);

    /* 去掉明显离群的样本（超过中位数 1.8 倍或低于 0.5 倍） */
    if (samples.length >= 3) {
      const ks = samples.map((x) => x.kcal).sort((a, b) => a - b);
      const med = ks[Math.floor(ks.length / 2)];
      samples = samples.filter((x) => x.kcal >= med * 0.5 && x.kcal <= med * 1.8);
    }
    if (!samples.length && parsed.avg) {
      const a = parsed.avg;
      if (Number(a.kcal) > 0) {
        samples = [{ kcal: Number(a.kcal), protein: Number(a.protein) || 0, carbs: Number(a.carbs) || 0, fat: Number(a.fat) || 0 }];
      }
    }
    if (!samples.length) throw new Error('五个样本都没有取到有效数字');

    const avg = ['kcal', 'protein', 'carbs', 'fat'].reduce((acc, k) => {
      acc[k] = Math.round((samples.reduce((a, b) => a + b[k], 0) / samples.length) * 10) / 10;
      return acc;
    }, {});

    const per100 = reconcileEnergy({
      kcal: Math.round(avg.kcal),
      protein: Math.round(avg.protein * 10) / 10,
      carbs: Math.round(avg.carbs * 10) / 10,
      fat: Math.round(avg.fat * 10) / 10,
    });

    const food = {
      name: String(name).slice(0, 40),
      cat: 'AI',
      src: 'avg',
      samples: samples.length,
      per100: {
        kcal: Math.round(per100.kcal),
        protein: per100.protein,
        carbs: per100.carbs,
        fat: per100.fat,
      },
    };
    await this.saveFood(food);
    return { per100: food.per100, samples: samples.length };
  },

  /* 库外菜名做程序化拆解：A炒B → A、B 各自取成分表 + 食用油，得到每 100g 成品 */
  async dishPer100(name) {
    const raw = stripQty(String(name || ''))
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/^(家常|自制|自己做的|妈妈做的|外婆做的|现做|现炒)/, '');
    const parts = raw.split(SPLIT_VERB).map((x) => x.trim());
    const words = parts.filter((x) => x.length >= 1 && x.length <= 8);
    if (words.length < 2) return null;

    /* 「蛋」「肉」这种单字补成具体食材，否则成分表里匹配不到 */
    const full = (w) => (w.length === 1 ? SINGLE_FOOD[w] : w);
    const a = full(words[0]);
    const b = full(words[words.length - 1]);
    if (!a || !b || a === b) return null;

    const mA = await this.matchFood(a);
    const mB = await this.matchFood(b);
    if (!mA || !mB || mA.score < 0.6 || mB.score < 0.6) return null;
    if (mA.food.name === mB.food.name) return null;
    /* 拆出来还是同一道菜（说明是库里的菜名被误拆），放弃 */
    if (mA.food.name.includes(b) || mB.food.name.includes(a)) return null;

    /* 荤素搭配按「菜多肉少」（菜 65 / 肉 35），同类各半 */
    const meatA = MEATISH.test(a);
    const meatB = MEATISH.test(b);
    let ra = 0.5;
    let rb = 0.5;
    if (meatA !== meatB) {
      if (/蛋/.test(a) || /蛋/.test(b)) {
        /* 蛋在炒菜里通常是主角：带蛋那侧多给一点 */
        const eggIsA = /蛋/.test(a);
        ra = eggIsA ? 0.55 : 0.45;
        rb = 1 - ra;
      } else {
        ra = meatA ? 0.35 : 0.65;
        rb = meatA ? 0.65 : 0.35;
      }
    }

    /* 做法决定用油：炒蛋吸油，蒸煮白灼几乎不用油 */
    const method = (raw.match(SPLIT_VERB) || ['炒'])[0];
    const oil = /炸/.test(method) ? 10 : /煎|炒|爆|溜/.test(method) ? 8 : /烧|炖|焖|烩|烤/.test(method) ? 5 : 2;

    const solid = 100 - oil;
    const pa = mA.food.per100;
    const pb = mB.food.per100;
    const pick = (k) =>
      Math.round(
        ((((pa[k] || 0) * solid * ra +
          (pb[k] || 0) * solid * rb +
          (k === 'kcal' ? 899 * oil : k === 'fat' ? 100 * oil : 0)) /
          100) *
          10)
      ) / 10;

    const per100 = reconcileEnergy({
      kcal: Math.round(pick('kcal')),
      protein: pick('protein'),
      carbs: pick('carbs'),
      fat: pick('fat'),
    });

    /* 拆出来的结果要像个正经菜：太低说明拆错了（如汤水被当主料），太高也放弃 */
    if (per100.kcal < 35 || per100.kcal > 650) return null;

    return { per100, a: mA.food.name, b: mB.food.name, ratio: Math.round(ra * 100), oil };
  },

  /* 把识别结果对齐到数据库：库里有就用库，没有就拆解，再没有才联网。
     三步并发跑（库匹配与拆解全在内存/本地库），联网核对限 2 并发、最多 maxWeb 条。 */
  async enrichItems(items, { web = true, maxWeb = 3 } = {}) {
    const prep = await Promise.all(
      items.map(async (it) => {
        const aiKcal = Number(it.kcal) || 0;
        const aiGrams = Number(it.grams) || 0;
        const m = await this.matchFood(it.name);

        /* 名称里写了数量与单位（两个鸡蛋、半碗米饭）→ 直接换算，比模型估克数稳 */
        let rawGrams = Math.max(1, Math.round(aiGrams || 100));
        const q = parseQty(it.name) || parseQty(it.sizeHint);
        if (q) {
          const byQty = Math.round((q.qty * unitGrams(q.unit, m && m.food)) / 5) * 5;
          if (byQty >= 5) rawGrams = byQty;
        }
        /* 用户原话里称过的重量（「冲了 30g 蛋白粉」）优先级最高 */
        if (Number(it.massHint) > 0) rawGrams = Math.round(Number(it.massHint));

        const hit = m && m.score >= 0.7 ? m : null;
        const dish = hit ? null : await this.dishPer100(it.name);
        return { it, aiKcal, aiGrams, rawGrams, q, m: hit, dish };
      })
    );

    const slots = new Array(items.length).fill(null);
    const pending = [];

    prep.forEach((p, index) => {
      const { it, aiKcal, aiGrams, rawGrams, q, m, dish } = p;
      const portionFrom = Number(it.massHint) > 0
        ? 'mass'
        : q
          ? /^(kg|千克|克|g|ml|毫升)$/.test(q.unit) ? 'mass' : 'qty'
          : undefined;

      const byMass = Number(it.massHint) > 0 || (q && /^(kg|千克|克|g|ml|毫升)$/.test(q.unit));

      if (m) {
        const per100 = cookedPer100(m.food, it.name);
        /* 用户或名字里明确称了重量（30g、150 克），就按它算，不要被「常见一份」拉回区间 */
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

    /* 联网核对：葱花、几粒玉米这种小配菜不值得查 */
    const worth = pending.filter((p) => p.rawGrams >= 15 || p.aiKcal >= 30);
    const budget = web ? worth.slice(0, maxWeb) : [];
    await runLimit(budget, 2, async (p) => {
      try {
        const d = await this.lookupDensity(p.it.name);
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
        /* 查不到就落到 AI 原始值 */
      }
    });

    for (const p of pending) {
      if (!slots[p.index]) {
        slots[p.index] = { ...p.it, grams: p.rawGrams, source: 'ai', conf: 'ai' };
      }
    }

    return mergeSameName(slots.filter(Boolean));
  },

  async analyze({ images, note, temperature, model }) {
    const { baseUrl, apiKey } = this.settings;
    if (!apiKey) {
      throw new Error('还没有配置 API Key。点右上角「设置 → AI 拍照识别」填入阿里云百炼的 Key。');
    }
    if (!images?.length) throw new Error('没有收到照片');

    const base = String(baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
    const primary = model || this.settings.model || DASHSCOPE_MODEL;
    const explicit = Boolean(model);

    try {
      return await this._callVision(base, apiKey, primary, images, note, '', temperature);
    } catch (e) {
      /* 这个 Key 可能没开通该模型（403）或模型名不存在（404）——自动换默认模型再试一次 */
      const canRetry = (e.status === 403 || e.status === 404) && primary !== FALLBACK_MODEL;
      if (!canRetry || explicit) throw e;
      const res = await this._callVision(base, apiKey, FALLBACK_MODEL, images, note, '', temperature);
      this.saveSettings({ model: FALLBACK_MODEL });
      return { ...res, switchedTo: FALLBACK_MODEL };
    }
  },

  async _callVision(base, apiKey, model, images, note, promptText, temperature = 0.2) {
    const content = [{ type: 'text', text: promptText || buildPrompt(note) }];
    for (const url of images.slice(0, 3)) content.push({ type: 'image_url', image_url: { url } });

    const url = `${base}/chat/completions`;
    const body = {
      model,
      messages: [{ role: 'user', content }],
      temperature,
      /* 一份识别结果 JSON 里条目多时 1600 不够，容易被截断成不完整 JSON */
      max_tokens: 3000,
    };

    /* 百炼与 DeepSeek 都支持 JSON 模式，能明显提高「只回 JSON」的遵从度；
       部分兼容接口不认这个字段，报 400 时去掉再试一次 */
    const jsonMode = /deepseek\.com|dashscope|aliyuncs/i.test(base);
    let text;
    try {
      text = await postJson(url, apiKey, jsonMode ? { ...body, response_format: { type: 'json_object' } } : body);
    } catch (e) {
      if (jsonMode && e.status === 400) {
        text = await postJson(url, apiKey, body);
      } else {
        throw e;
      }
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('模型返回的内容无法解析');
    }

    const msg = payload.choices?.[0]?.message || {};
    const raw = msg.content;
    let answer = Array.isArray(raw) ? raw.map((p) => p.text || '').join('') : String(raw || '');

    /* 有的模型把答案放在 reasoning_content 里、content 为空 */
    if (!answer.trim() && msg.reasoning_content) answer = String(msg.reasoning_content);

    const parsed = extractJson(answer);
    if (!parsed) {
      /* 把模型实际说了什么带出来，方便判断是「看图看不懂」还是「格式不听话」 */
      const peek = answer.replace(/\s+/g, ' ').trim().slice(0, 140);
      throw new Error(`模型（${model}）没有按要求返回 JSON：${peek || '（返回内容为空）'}`);
    }

    return { items: normalizeItems(parsed), note: String(parsed.note || ''), ref: String(parsed.ref || ''), model };
  },
};

/* -------------------------------------------------------------- 解析工具 */

function apiError(status, text) {
  let code = '';
  let detail = String(text || '').slice(0, 400);
  try {
    const j = JSON.parse(text);
    code = j.error?.code || j.code || j.error?.type || '';
    detail = j.error?.message || j.message || detail;
  } catch {
    /* 保留原文 */
  }

  const label = code ? `${status} ${code}` : String(status);
  let hint;

  if (status === 401) {
    hint = 'API Key 无效或已失效，到百炼控制台「API-KEY」重新生成一个，注意别复制到换行或空格。';
  } else if (status === 403) {
    hint =
      '接口拒绝访问（Key 有效但没权限）。最常见是这个 Key 没有该模型的调用权限：' +
      '到百炼控制台 → API-KEY，把「权限」改成「全部」，或在设置里换一个模型（如 qwen3-vl-plus）。' +
      '其次检查：账号是否已开通百炼（需实名）、Key 是否属于子业务空间且该空间无模型授权、' +
      '地域是否匹配（国际站 Key 要用 dashscope-intl 地址）、免费额度是否耗尽。';
  } else if (status === 400 && /image|vision|multimodal/i.test(detail)) {
    hint = '这个模型不支持图片输入。DeepSeek 请用 deepseek-flash（v4-pro 只能读文字）。';
  } else if (status === 400 && /supported API model names/i.test(detail)) {
    hint =
      '模型名不对。DeepSeek 官方只认两个名字：deepseek-flash（支持图片，拍照识别用这个）和 ' +
      'deepseek-v4-pro（纯文本）。DeepSeek-V4.1-Flash-1017 这类是底层版本号，不能直接填。' +
      '在设置里点一下「DeepSeek 官方」会自动填对。';
  } else if (status === 404) {
    hint = '模型名或接口地址不存在，检查设置里的这两项，或点下面的模型标签换一个。';
  } else if (status === 429) {
    hint = '调用太频繁或额度用尽，等一会儿再试。';
  } else if (status === 400 && /DataInspection|inappropriate/i.test(detail)) {
    hint = '这张图被内容安全策略拦下了，换一张照片。';
  } else {
    hint = detail;
  }

  const raw = detail && detail !== hint ? `｜原始信息：${String(detail).slice(0, 160)}` : '';
  const err = new Error(`识别失败（${label}）：${hint}${raw}`);
  err.status = status;
  return err;
}

/* ------------------------------------------------------------ Agent 工具 */

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'query_entries',
      description: '查某几天的饮食记录。修改或删除之前必须先调用它拿到条目的 id。',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: '开始日期 YYYY-MM-DD' },
          to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
          keyword: { type: 'string', description: '可选，按菜名过滤，例如「牛肉面」' },
        },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_entry',
      description: '新增一条饮食记录。克数按用户说的填，没说的按常见一份估。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD，不填就是今天' },
          time: { type: 'string', description: 'HH:MM。用户没提时间就别填，不填即当前时刻；不同时间吃的东西要拆成多次调用' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                grams: { type: 'number' },
                kcal: { type: 'number' },
                protein: { type: 'number' },
                carbs: { type: 'number' },
                fat: { type: 'number' },
              },
              required: ['name'],
            },
          },
        },
        required: ['items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_entry',
      description: '修改已有的一条记录（克数、名字、时间、日期）。id 必须来自 query_entries。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          grams: { type: 'number' },
          name: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          time: { type: 'string', description: 'HH:MM' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_entry',
      description: '删除一条记录。只有用户明确说要删时才用。id 必须来自 query_entries。',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_stats',
      description: '汇总一段时间的日均热量与三大营养素，用于回答「上周平均吃了多少」这类问题。',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'YYYY-MM-DD' },
          to: { type: 'string', description: 'YYYY-MM-DD' },
        },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_activity',
      description: '记一条运动消耗。用户说「跑了5公里」「走了8000步」「健身1小时」时用。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '运动名称，如 跑步/快走/健身/游泳/骑行' },
          kcal: { type: 'number', description: '消耗千卡，按时长与体重估' },
          minutes: { type: 'number', description: '时长（分钟）' },
          steps: { type: 'number', description: '步数' },
          date: { type: 'string', description: 'YYYY-MM-DD，不填就是今天' },
          time: { type: 'string', description: 'HH:MM' },
        },
        required: ['name', 'kcal'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_activity',
      description: '查某几天的运动消耗记录。',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'YYYY-MM-DD' },
          to: { type: 'string', description: 'YYYY-MM-DD' },
        },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_activity',
      description: '删掉一条运动记录，id 来自 query_activity。',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
];

function safeJson(s) {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
}

function clampDay(v, today, fallback) {
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback || today;
}

function weekdayCn(day) {
  const d = new Date(`${day}T00:00:00`);
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
}

/* 统一请求层：超时、429/5xx 自动重试一次。手机网络抖动时少报一次错。 */
async function postJson(url, apiKey, body, timeoutMs = 120000) {
  /* DeepSeek 默认开 thinking，做识别/短回复只会更慢更贵，显式关掉 */
  const payload = /deepseek\.com/i.test(url) && body && !body.thinking
    ? { ...body, thinking: { type: 'disabled' } }
    : body;

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      lastErr = new Error(
        e.name === 'TimeoutError'
          ? `请求超时（${Math.round(timeoutMs / 1000)} 秒），网络不畅或图片太大`
          : `连不上模型服务：${e.message}（检查网络或接口地址）`
      );
      if (attempt === 1) throw lastErr;
      await new Promise((r) => setTimeout(r, 800));
      continue;
    }

    const text = await resp.text();
    if (resp.ok) return text;

    const err = apiError(resp.status, text);
    const retriable = resp.status === 429 || resp.status >= 500;
    if (!retriable || attempt === 1) throw err;
    lastErr = err;
    await new Promise((r) => setTimeout(r, 900));
  }
  throw lastErr || new Error('请求失败');
}

/* 并发上限：联网核对一次要打 5 个检索，全放开容易被限流 */
async function runLimit(list, limit, fn) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const i = cursor++;
      await fn(list[i], i);
    }
  });
  await Promise.all(workers);
}

function buildPrompt(note) {
  const extra = note ? `\n用户拍照时的补充说明（份量以它为准）：${note}` : '';
  return `你是一位经验丰富的中国注册营养师，擅长只看照片推算份量。请识别这张餐食照片里所有食物，估算可食部分重量与营养成分。${extra}

按三步走，最后只输出 JSON。

第一步 · 定标：先在画面里找熟悉的参照物，用它的已知尺寸推尺度。
  一元硬币直径 2.5cm；银行卡 8.56×5.4cm；筷子一根长约 25cm（方头宽 0.5cm）；
  瓷勺全长约 15cm（勺面约 4×6cm）；饭碗口直径约 11cm、高 5cm；汤碗 13–15cm；面碗 16–18cm；
  家常菜盘直径 20–23cm；快餐分格盘一格约 12×10cm；易拉罐高 12.2cm、直径 6.6cm；
  手机长约 15cm、宽 7cm；成人掌宽约 8cm、掌长 18cm。
  把用到的参照物写进 ref（如「筷子 25cm，碗口约 12cm」）；一个都没有就写「无参照物」。

第二步 · 估体积：不要直接拍脑袋给克数。每项先在心里回答：
  ① 铺开有多大（占碗口/盘子的几成、大致直径多少）；② 堆了多高（和餐具边缘、参照物比）；
  ③ 体积多少毫升。把这三点浓缩成 sizeHint。
  常见堆高：米饭平碗约 3cm、堆满约 5cm；炒菜平铺 2–3cm；汤按碗容积；
  一块肉约 1.5–2cm 厚；带汤面条 350–450ml；汉堡/三明治按成品厚度。
  常见密度（g/ml）：米饭 0.75、熟面条 0.65、炒菜 0.6–0.7、汤 1.0、肉类 0.9、叶菜 0.3–0.4。

第三步 · 校准（很重要，模型普遍估小）：
  - 一碗米饭（11cm 碗、八分满）通常 180–220g，不是 100g；
  - 家常菜与外卖的油比看上去多，炒菜按可见油脂计入，不要按水煮估；
  - 克数取整到 5g（如 185、200、245），不要一律给 100/150 这种整数；
  - 俯拍且没有参照物时，取你估算区间的偏大一侧。

输出要求：
1. 只输出一个 JSON 对象，不要解释、不要代码块。
2. 结构：{"ref":"用到的参照物","items":[{"name":"米饭","grams":200,"sizeHint":"占碗口八分满，约3cm高","kcal":232,"protein":4.6,"carbs":51.8,"fat":0.6}],"note":"一句话点评"}
3. name 用简体中文写具体菜名（如「西红柿炒鸡蛋」），不要写「食物」「菜」「主食」这类笼统词；
   同一道菜用最常见的那一个叫法（水煮蛋不要写成煮鸡蛋/白煮蛋，玉米粒统一写甜玉米粒），别换说法。
4. grams 为可食部分重量（克）；kcal/protein/carbs/fat 按这个份量给，取整。
5. 汤类、饮品单独列出；油炸、红烧注意油脂热量。
6. 照片里没有食物就返回 {"ref":"","items":[],"note":"未识别到食物"}。`;
}

/* 从用户原话里抠出「30g 蛋白粉」「米饭 200 克」这类明确称重：
   模型常把 30g 干粉换算成「冲好的一杯 75g」，这里以用户说的为准 */
function extractMassHints(text) {
  const s = String(text || '');
  const out = [];
  const re = /([0-9]+(?:\.[0-9]+)?)\s*(kg|千克|克|g|ml|毫升)\s*([\u4e00-\u9fa5A-Za-z]{0,8})/gi;
  let m;
  while ((m = re.exec(s))) {
    const grams = Math.round(parseFloat(m[1]) * (/kg|千克/i.test(m[2]) ? 1000 : 1));
    if (grams > 0 && grams <= 5000) {
      out.push({ grams, word: String(m[3] || '').replace(/[的了喝吃和跟与、，。！？,.!?]/g, '') });
    }
  }
  return out;
}

function applyMassHints(items, text) {
  const hints = extractMassHints(text);
  if (!hints.length || !items.length) return items;
  const norm = (x) => nameKey(x);
  for (const h of hints) {
    let target = null;
    if (h.word) {
      target =
        items.find((it) => {
          const n = norm(it.name);
          const w = norm(h.word);
          return n && w && (n.includes(w) || w.includes(n));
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

/* 模型有时把本该是数组的字段写成字符串，统一成数组再用 */
function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined || v === '') return [];
  return [v];
}

function toNumber(v, fallback = 0) {
  const n = typeof v === 'string' ? parseFloat(v.replace(/[^\d.-]/g, '')) : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/* ---------------------------------------------- 份量：数量词 × 单位 → 克 */
/* 「两个鸡蛋」「半碗米饭」「3 片面包」这类写法直接按数量换算，不交给模型猜克数 */
const CN_QTY = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5, 俩: 2 };
/* 这些字是词的一部分，不是数量：三明治、四季豆、五花肉、八宝粥、二锅头… */
const QTY_WORD = /^(三明治|四季豆|四喜|五花|八宝|十全|一品|二锅头|七喜|什锦|杂锦|十字)/;
const QTY_UNIT = '(kg|千克|克|g|ml|毫升|个|只|枚|颗|粒|片|块|根|条|串|碗|盘|杯|瓶|罐|盒|袋|勺|份|张|把)';

function parseQty(text) {
  const s = String(text || '');
  if (!s || QTY_WORD.test(s)) return null;
  const m = s.match(new RegExp(`([0-9]+(?:\\.[0-9]+)?|[一二两三四五六七八九十半俩])\\s*${QTY_UNIT}`));
  if (!m) return null;
  const q = /^[0-9]/.test(m[1]) ? parseFloat(m[1]) : CN_QTY[m[1]];
  /* 克/毫升可以很大（500g 米饭），按个/碗论的上限只到 20 */
  const mass = /^(kg|千克|克|g|ml|毫升)$/.test(m[2]);
  if (!q || q <= 0 || q > (mass ? 5000 : 20)) return null;
  return { qty: q, unit: m[2] };
}

/* 把「两个」「半碗」这类数量词从名字里剥掉再进库匹配：
   「两个鸡蛋」要能命中「鸡蛋」，而不是靠模糊相似度去猜 */
function stripQty(text) {
  const s = String(text || '');
  if (!s) return s;
  const peeled = s
    .replace(new RegExp(`([0-9]+(?:\\.[0-9]+)?|[一二两三四五六七八九十半俩])\\s*${QTY_UNIT}`, 'g'), '')
    .trim();
  return peeled.length >= 1 ? peeled : s;
}

/* 单位换算成克：库里有单份重量就用库里的 */
function unitGrams(unit, food) {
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
    default: /* 个 / 只 / 枚 */
      return serve || (cat === '肉蛋' ? 50 : cat === '水果' ? 150 : 100);
  }
}

/* ------------------------------------------ 库外菜名：程序化拆成主料 + 油 */
/* 库里 232 道菜，用户吃的多是变体（莴笋炒肉、洋葱炒蛋）。这类名字能按
   「主料 + 配料 + 食用油」拆开，每样都取成分表的真实值，比让模型猜整道菜稳。 */
const SPLIT_VERB = /(清炒|爆炒|干煸|白灼|红烧|炒|炖|烧|焖|烩|溜|爆|拌|蒸|煮|煎|炸|烤)/;
const OIL_G = 8; /* 每 100g 成品约 8g 油：家常炒菜含底油与挂油 */
const MEATISH = /(肉|鸡|鸭|鱼|虾|牛|羊|猪|排骨|蹄|培根|香肠|火腿|蛋|豆腐|干子)/;
/* 单字食材补全：洋葱炒蛋 → 洋葱 + 鸡蛋 */
const SINGLE_FOOD = {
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

/* 每类食物的常见单份克数：库里有单份数据就用库里的，没有就按类别兜底 */
const CAT_PORTION = {
  主食: 150,
  肉蛋: 100,
  蔬菜: 150,
  水果: 150,
  豆奶: 250,
  零食: 50,
  油脂: 10,
  其他: 100,
  菜肴: 200,
  包装食品: 250,
  饮品: 500,
  快餐: 200,
  汉堡: 200,
  轻食: 250,
  便利店: 150,
};

function portionPrior(food) {
  if (food && food.serving && food.serving.grams > 0) return food.serving.grams;
  return CAT_PORTION[food && food.cat] || 150;
}

/* 葱花、香菜这类点缀：只有整条就是它时才算，避免「蒜蓉生菜」被当成一小撮蒜蓉 */
const GARNISH = /^(葱花|香菜|姜末|姜丝|蒜末|蒜蓉|蒜泥|小米辣|辣椒圈|白芝麻|黑芝麻|芝麻|香葱|葱|蒜)$/;

/* 只挡明显不合理的值：小于常见一份的 0.3 倍、或大于 3 倍，才拉回边界 */
function clampPortion(grams, food, itemName) {
  const prior = portionPrior(food);
  let lo = Math.max(10, Math.round((prior * 0.3) / 5) * 5);
  let hi = Math.round((prior * 3) / 5) * 5;

  /* 点缀类按名字判断（库名和识别名任一命中都算），并且保证下界不超过上界 */
  if (GARNISH.test(food.name) || GARNISH.test(String(itemName || ''))) {
    lo = 2;
    hi = 20;
  }
  if (hi < lo) hi = lo;

  if (grams < lo) return { grams: lo, fixed: 'min', prior };
  if (grams > hi) return { grams: hi, fixed: 'max', prior };
  return { grams, fixed: null, prior };
}

/* 这条数据有多可信：high=库里有正式名，mid=库里相近项，recipe=主料拆解，
   check=库值与照片估计差一半以上，值得看一眼 */
function confLevel(m, kcal, aiKcal, aiGrams, grams, corrected) {
  let level = 'mid';
  if (m && (m.how === 'alias' || m.how === 'synonym' || m.score >= 0.94)) level = 'high';
  /* 份量是我们按用户说的数量/克数主动改过的，差异来自改份量本身，不算「对不上」 */
  if (corrected) return level;
  /* 按「每 100 克」比较：份量被换算过时，直接比总数会误判 */
  if (aiKcal > 0 && aiGrams > 0 && grams > 0) {
    const aiPer100 = (aiKcal / aiGrams) * 100;
    const myPer100 = (kcal / grams) * 100;
    const r = myPer100 / aiPer100;
    if (r > 1.7 || r < 0.6) return 'check';
  }
  return level;
}

/* 同一样东西识别成两条（米饭 / 米饭）就并成一条，克数与营养相加 */
function mergeSameName(items) {
  const map = new Map();
  const out = [];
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

/* 库里是单一食材（生菜、青椒、鸡胸肉）时，名字带「炒/煎/炸」就得补油，
   不然一盘蒜蓉生菜只算 23 千卡。成品菜（分类=菜肴）本身已含油，不再补。 */
const COOK_OIL = /(炒|煎|炸|爆|溜|红烧|干煸|烤|蒜蓉|蒜香|葱油|油泼|炝)/;
const RAW_CATS = /^(蔬菜|肉蛋|主食|水果|豆奶|油脂|其他)$/;

function cookedPer100(food, name) {
  const p = food && food.per100;
  const n = String(name || '');
  if (!p || !RAW_CATS.test(food.cat || '') || !COOK_OIL.test(n)) return p;
  const oil = /炸/.test(n) ? 10 : /炒|爆|溜/.test(n) ? 6 : 5;
  const keep = (100 - oil) / 100;
  return reconcileEnergy({
    kcal: Math.round(p.kcal * keep + 8.99 * oil),
    protein: Math.round(p.protein * keep * 10) / 10,
    carbs: Math.round(p.carbs * keep * 10) / 10,
    fat: Math.round((p.fat * keep + oil) * 10) / 10,
  });
}

/* 三大营养素折算出的能量：蛋白 4、碳水 4、脂肪 9 */
function macroEnergy(protein, carbs, fat) {  return 4 * Number(protein || 0) + 4 * Number(carbs || 0) + 9 * Number(fat || 0);
}

/* 能量与三大营养素对不上时，以宏量折算值为准（4/4/9 是物理关系，热量是估算） */
function reconcileEnergy(o, tolerance = 0.15) {
  const kcal = Number(o.kcal) || 0;
  const protein = Number(o.protein) || 0;
  const carbs = Number(o.carbs) || 0;
  const fat = Number(o.fat) || 0;
  const calc = macroEnergy(protein, carbs, fat);
  if (!calc) return o;
  if (kcal > 0 && Math.abs(calc - kcal) / kcal <= tolerance) return o;
  return { ...o, kcal: Math.round(calc), energyFixed: true };
}

function normalizeItems(raw) {
  let list = raw;
  if (!Array.isArray(list)) {
    if (raw && Array.isArray(raw.items)) list = raw.items;
    else if (raw && Array.isArray(raw.foods)) list = raw.foods;
    else list = [];
  }
  return list
    .map((it) => {
      const name = String(it.name || it.food || '').trim();
      const grams = Math.round(toNumber(it.grams ?? it.weight, 0));
      const protein = Math.round(toNumber(it.protein ?? it.protein_g, 0));
      const carbs = Math.round(toNumber(it.carbs ?? it.carbohydrate ?? it.carbs_g, 0));
      const fat = Math.round(toNumber(it.fat ?? it.fat_g, 0));
      let kcal = Math.round(toNumber(it.kcal ?? it.calories ?? it.calorie ?? it.energy, 0));
      if (!kcal && (protein || carbs || fat)) kcal = Math.round(macroEnergy(protein, carbs, fat));
      const hint = String(it.sizeHint || it.size || '').slice(0, 40);
      const out = reconcileEnergy({ name, grams, kcal, protein, carbs, fat });
      if (hint) out.sizeHint = hint;
      return out;
    })
    .filter((it) => it.name);
}

function extractJson(text) {
  const cleaned = String(text || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    /* 继续尝试 */
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      /* 继续尝试 */
    }
  }
  const aStart = cleaned.indexOf('[');
  const aEnd = cleaned.lastIndexOf(']');
  if (aStart >= 0 && aEnd > aStart) {
    try {
      return { items: JSON.parse(cleaned.slice(aStart, aEnd + 1)) };
    } catch {
      /* 放弃 */
    }
  }
  return null;
}
