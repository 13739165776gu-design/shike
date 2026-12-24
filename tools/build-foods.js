'use strict';

/* 把《中国食物成分表（第6版）》的 CSV 转成 public/foods-cfct.js
 *
 * 数据来源：https://github.com/Sanotsu/china-food-composition-data
 * 原始表格是 PDF 截图经视觉模型 OCR + 人工校对，字段见 tools/data/cfct.csv 表头。
 *
 * 用法：node tools/build-foods.js
 */

const fs = require('node:fs');
const path = require('node:path');

const CSV = path.join(__dirname, 'data', 'cfct.csv');
const OUT = path.join(__dirname, '..', 'public', 'foods-cfct.js');

/* RFC4180 解析：支持双引号包裹与转义 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/* 表格里的分类 → App 里的分类 */
const CAT_MAP = {
  谷类及其制品: '主食',
  薯类淀粉及其制品: '主食',
  蔬菜类及其制品: '蔬菜',
  菌藻类: '蔬菜',
  水果类及其制品: '水果',
  畜肉类及其制品: '肉蛋',
  禽肉类及其制品: '肉蛋',
  鱼虾蟹贝类: '肉蛋',
  蛋类及其制品: '肉蛋',
  干豆类及其制品: '豆奶',
  乳类及其制品: '豆奶',
  坚果种子类: '零食',
  植物油: '油脂',
  动物油脂类: '油脂',
  其他类: '其他',
};

function num(v) {
  const n = Number(String(v || '').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

function cleanName(s) {
  return String(s || '')
    .replace(/[（(]\s*代表值\s*[)）]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function main() {
  const raw = fs.readFileSync(CSV, 'utf8').replace(/^\uFEFF/, '');
  const rows = parseCsv(raw).filter((r) => r.length > 1);
  const header = rows.shift();
  const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));

  const need = ['category', 'foodName', 'energyKCal', 'protein', 'fat', 'CHO'];
  for (const k of need) {
    if (col[k] === undefined) throw new Error(`CSV 缺少列：${k}`);
  }

  const seen = new Set();
  const out = [];
  let skippedNoEnergy = 0;
  let skippedBadMacro = 0;
  let skippedDup = 0;
  let skippedName = 0;

  for (const r of rows) {
    const name = cleanName(r[col.foodName]);
    if (!name || name.length > 24) {
      skippedName++;
      continue;
    }

    const kcal = num(r[col.energyKCal]);
    const protein = num(r[col.protein]);
    const fat = num(r[col.fat]);
    const carbs = num(r[col.CHO]);

    /* 缺能量的一律不要；宏量缺失按 0 处理 */
    if (!Number.isFinite(kcal) || kcal <= 0) {
      skippedNoEnergy++;
      continue;
    }
    const p = Number.isFinite(protein) ? Math.max(0, protein) : 0;
    const f = Number.isFinite(fat) ? Math.max(0, fat) : 0;
    const c = Number.isFinite(carbs) ? Math.max(0, carbs) : 0;

    /* 宏量全空但能量很高：多半是 OCR 掉了，跳过 */
    if (p === 0 && f === 0 && c === 0 && kcal > 40) {
      skippedBadMacro++;
      continue;
    }

    /* 4/4/9 校核：能量和宏量对不上（>35%）说明这行有问题 */
    const calc = 4 * p + 4 * c + 9 * f;
    if (calc > 0 && Math.abs(calc - kcal) / kcal > 0.35) {
      skippedBadMacro++;
      continue;
    }

    if (seen.has(name)) {
      skippedDup++;
      continue;
    }
    seen.add(name);

    const catKey = String(r[col.category] || '').split('-')[0].trim();
    const cat = CAT_MAP[catKey] || '其他';

    out.push([name, Math.round(kcal), Math.round(p * 10) / 10, Math.round(c * 10) / 10, Math.round(f * 10) / 10, cat]);
  }

  const body = out.map((t) => JSON.stringify(t)).join(',\n');
  const js = `'use strict';

/* 自动生成，请勿手改：node tools/build-foods.js
   数据来源《中国食物成分表（第6版）》，每 100 克可食部；共 ${out.length} 条。
   每条：[名称, 千卡, 蛋白质, 碳水, 脂肪, 分类] */

const CFCT_RAW = [
${body}
];
`;
  fs.writeFileSync(OUT, js);

  const byCat = {};
  for (const t of out) byCat[t[5]] = (byCat[t[5]] || 0) + 1;

  console.log('写入', OUT);
  console.log('条数', out.length);
  console.log('分类', Object.entries(byCat).map(([k, v]) => `${k}:${v}`).join(' '));
  console.log(
    '跳过：缺能量', skippedNoEnergy,
    '| 宏量异常', skippedBadMacro,
    '| 重名', skippedDup,
    '| 名称过长/为空', skippedName
  );
  console.log('文件大小', (fs.statSync(OUT).size / 1024).toFixed(0) + 'KB');
}

main();
