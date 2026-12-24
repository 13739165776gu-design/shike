'use strict';

/* 离线逻辑测试：用假 IndexedDB 在 Node 里跑 store.js 的「库匹配 / 份量换算 /
   菜名拆解」，不联网、不调模型。用法：node tools/test-logic.js */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', 'public');

const req = (v) => {
  const r = { result: v, onsuccess: null, onerror: null };
  setTimeout(() => r.onsuccess && r.onsuccess(), 0);
  return r;
};
const fakeStore = {
  getAll: () => req([]),
  get: () => req(undefined),
  put: () => req(1),
  delete: () => req(1),
  count: () => req(0),
};
const fakeTx = () => {
  const t = { objectStore: () => fakeStore, oncomplete: null, onerror: null, onabort: null };
  setTimeout(() => t.oncomplete && t.oncomplete(), 0);
  return t;
};

const ls = new Map();
const ctx = {
  console,
  setTimeout,
  clearTimeout,
  localStorage: {
    getItem: (k) => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
  },
  navigator: { onLine: false },
  document: { createElement: () => ({ getContext: () => null, style: {} }) },
  indexedDB: { open: () => ({}) },
  fetch: () => Promise.reject(new Error('no net')),
  crypto: { randomUUID: () => 'id-' + Math.random().toString(36).slice(2) },
};
ctx.window = ctx;
vm.createContext(ctx);

for (const f of ['foods-cfct.js', 'foods.js', 'store.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
ctx.__fakeDb = { transaction: fakeTx, close() {} };
vm.runInContext('dbp = Promise.resolve(__fakeDb);', ctx);

const run = (code) => vm.runInContext(code, ctx);
const show = (k, v) => console.log(k.padEnd(20), JSON.stringify(v));

(async () => {
  console.log('--- 份量解析 ---');
  show('两个鸡蛋', run('parseQty("两个鸡蛋")'));
  show('三明治', run('parseQty("三明治")'));
  show('半碗米饭', run('parseQty("半碗米饭")'));
  show('3片面包', run('parseQty("3片面包")'));
  show('鸡胸肉150g', run('parseQty("鸡胸肉150g")'));
  show('蛋白粉30g', run('parseQty("蛋白粉30g")'));
  show('1.5kg', run('parseQty("1.5kg鸡胸")'));
  show('unit g', run('unitGrams("g")'));
  show('十颗葡萄', run('parseQty("十颗葡萄")'));
  show('strip 两个鸡蛋', run('stripQty("两个鸡蛋")'));
  show('unit 碗/主食', run('unitGrams("碗",{cat:"主食"})'));

  console.log('--- 库匹配 ---');
  for (const n of ['可乐鸡翅', '番茄炒蛋', '两个鸡蛋', '半碗米饭', '蒜蓉生菜', '洋葱炒蛋', '鸡蛋', '维维豆奶']) {
    const m = await run(`Store.matchFood(${JSON.stringify(n)})`);
    show(n, m ? { n: m.food.name, s: +m.score.toFixed(2), how: m.how } : null);
  }

  console.log('--- 识别结果对齐 ---');
  const cases = [
    ['两个鸡蛋', 60, 70],
    ['半碗米饭', 100, 116],
    ['洋葱炒蛋', 180, 260],
    ['土豆炖牛肉', 250, 300],
    ['维维豆奶', 310, 130],
    ['番茄炒蛋', 200, 200],
    ['蒜蓉生菜', 150, 60],
    ['可乐鸡翅', 150, 300],
    ['米饭', 150, 174],
    ['蛋白粉30g', 75, 120],
    ['鸡胸肉150g', 100, 118],
  ];
  ctx.__cases = cases;
  const res = await run(`(async () => {
    const out = [];
    for (const [name, grams, kcal] of __cases) {
      const r = await Store.enrichItems([{ name, grams, kcal, protein: 0, carbs: 0, fat: 0 }], { web: false });
      out.push({ name, got: r.map(i => ({ g: i.grams, kcal: i.kcal, src: i.source, conf: i.conf, db: i.dbName, from: i.portionFrom })) });
    }
    return out;
  })()`);
  for (const r of res) show(r.name, r.got);

  console.log('--- 同名合并 ---');
  const merged = await run(
    `Store.enrichItems([{name:"米饭",grams:150,kcal:174,protein:4,carbs:39,fat:0.5},{name:"米饭",grams:100,kcal:116,protein:2.6,carbs:26,fat:0.3}],{web:false})`
  );
  show('merge 米饭', merged.map((i) => ({ g: i.grams, kcal: i.kcal, merged: i.merged })));

  console.log('--- 原话克数优先 ---');
  show('冲了30g蛋白粉', run('applyMassHints([{name:"蛋白粉",grams:75}], "冲了30g蛋白粉")'));
  show('150g米饭+2个鸡蛋', run('applyMassHints([{name:"米饭",grams:200},{name:"鸡蛋",grams:100}], "吃了150g米饭和2个鸡蛋")'));
  show('500ml牛奶', run('applyMassHints([{name:"牛奶",grams:250}], "喝了500ml牛奶")'));
  show('没说克数', run('applyMassHints([{name:"苹果",grams:180}], "吃了个苹果")'));

  console.log('--- 拆解单测 ---');
  show('dish 土豆炖牛肉', await run('Store.dishPer100("土豆炖牛肉")'));
  show('dish 莴笋炒肉', await run('Store.dishPer100("莴笋炒肉")'));
  show('dish 洋葱炒蛋', await run('Store.dishPer100("洋葱炒蛋")'));
})().catch((e) => {
  console.error('ERR', e);
  process.exitCode = 1;
});
