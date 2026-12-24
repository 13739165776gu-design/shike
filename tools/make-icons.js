'use strict';

/* 生成启动图标与开屏图：纯 Node 光栅化（SDF 抗锯齿）+ zlib 编码 PNG，无第三方依赖
 *
 * 图形语言：深绿底 + 白色「餐盘环」+ 从盘中长出的叶片
 *   - 环 = 份量 / 进度 / 控制
 *   - 叶 = 健康饮食
 * 绿色是主色，白只用在线条上，保证 48px 下依然认得出。
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

/* 深绿渐变的上下两端 */
const G_TOP = [74, 163, 119]; // #4AA377
const G_BOT = [32, 112, 79]; // #20704F
const LEAF = [186, 230, 202]; // #BAE6CA 浅薄荷
const WHITE = [255, 255, 255];
const CREAM = [244, 248, 243]; // #F4F8F3 极浅绿

const TAB = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TAB[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(w, h, rgba) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const cover = (d) => clamp01(0.5 - d);

function sdRoundRect(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdCircle(px, py, cx, cy, radius) {
  return Math.hypot(px - cx, py - cy) - radius;
}

/* 带端帽的圆弧：start 为起始角（弧度，0 = 右、PI/2 = 下），span 为跨过的弧度 */
function sdArc(px, py, cx, cy, r, w, start, span) {
  const dx = px - cx;
  const dy = py - cy;
  const len = Math.hypot(dx, dy);
  let delta = Math.atan2(dy, dx) - start;
  while (delta < 0) delta += Math.PI * 2;
  while (delta > Math.PI * 2) delta -= Math.PI * 2;
  if (delta <= span) return Math.abs(len - r) - w / 2;

  const cap = (a) => {
    const ex = cx + r * Math.cos(a);
    const ey = cy + r * Math.sin(a);
    return Math.hypot(px - ex, py - ey) - w / 2;
  };
  return Math.min(cap(start), cap(start + span));
}

/* 叶片：两个等半径圆的交集。halfLen 为长轴（沿着 angle 方向），halfWidth 为短轴 */
function sdLeaf(px, py, cx, cy, halfLen, halfWidth, angle) {
  const R = (halfWidth + (halfLen * halfLen) / halfWidth) / 2;
  const c = ((halfLen * halfLen) / halfWidth - halfWidth) / 2;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  const v = dx * ca + dy * sa;
  const u = -dx * sa + dy * ca;
  const d1 = Math.hypot(u - c, v) - R;
  const d2 = Math.hypot(u + c, v) - R;
  return Math.max(d1, d2);
}

function blend(dst, i, rgb, a) {
  if (a <= 0) return;
  const da = dst[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  for (let k = 0; k < 3; k++) {
    dst[i + k] = Math.round((rgb[k] * a + dst[i + k] * da * (1 - a)) / outA);
  }
  dst[i + 3] = Math.round(outA * 255);
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/* 画笔：把一个 SDF 以纯色填充到缓冲区 */
function fillShape(buf, w, bmpW, x0, y0, x1, y1, sdf, rgb, alpha = 1) {
  const xa = Math.max(0, Math.floor(x0));
  const xb = Math.min(w, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0));
  const yb = Math.min(buf.length / 4 / bmpW, Math.ceil(y1));
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      if (d > 0.9) continue;
      const a = cover(d);
      if (a > 0) blend(buf, (y * bmpW + x) * 4, rgb, a * alpha);
    }
  }
}

/* 三个候选标记，选定后再收成唯一一种 */
function paintMark(buf, w, bmpW, box, style) {
  const { x: bx, y: by, s: S } = box;
  const span = { x0: bx, y0: by, x1: bx + S, y1: by + S };
  const fill = (sdf, rgb, alpha = 1) =>
    fillShape(buf, w, bmpW, span.x0, span.y0, span.x1, span.y1, sdf, rgb, alpha);

  if (style === 'plate') {
    /* 白盘 + 盘中的叶形镂空（叶用底色透出） */
    const cx = bx + 0.5 * S;
    const cy = by + 0.5 * S;
    fill(
      (px, py) =>
        Math.max(sdCircle(px, py, cx, cy, 0.315 * S), -sdLeaf(px, py, cx, cy, 0.212 * S, 0.089 * S, -0.62)),
      WHITE
    );
    return;
  }

  if (style === 'leafin') {
    /* 细环 = 一份的量，环内一枚薄荷绿叶 */
    const cx = bx + 0.5 * S;
    const cy = by + 0.5 * S;
    fill((px, py) => Math.abs(sdCircle(px, py, cx, cy, 0.245 * S)) - 0.035 * S, WHITE);
    fill((px, py) => sdLeaf(px, py, cx, cy, 0.30 * S, 0.115 * S, -0.6), LEAF);
    return;
  }

  /* bowl：碗 + 从中长出的叶 */
  const cx = bx + 0.5 * S;
  const cy = by + 0.655 * S;
  const r = 0.285 * S;
  fill((px, py) => sdArc(px, py, cx, cy, r, 0.09 * S, -0.16, Math.PI + 0.32), WHITE);
  fill((px, py) => sdLeaf(px, py, bx + 0.5 * S, by + 0.325 * S, 0.20 * S, 0.075 * S, -Math.PI / 2), WHITE);
}

function gradientTile(buf, w, h, cx, cy, half, radius, top, bottom) {
  for (let y = 0; y < h; y++) {
    const t = clamp01((y - (cy - half)) / (half * 2));
    const col = [
      Math.round(top[0] + (bottom[0] - top[0]) * t),
      Math.round(top[1] + (bottom[1] - top[1]) * t),
      Math.round(top[2] + (bottom[2] - top[2]) * t),
    ];
    for (let x = 0; x < w; x++) {
      const a = cover(sdRoundRect(x + 0.5, y + 0.5, cx, cy, half, half, radius));
      if (a > 0) blend(buf, (y * w + x) * 4, col, a);
    }
  }
}

function circleTile(buf, w, h, cx, cy, radius, top, bottom) {
  for (let y = 0; y < h; y++) {
    const t = clamp01((y - (cy - radius)) / (radius * 2));
    const col = [
      Math.round(top[0] + (bottom[0] - top[0]) * t),
      Math.round(top[1] + (bottom[1] - top[1]) * t),
      Math.round(top[2] + (bottom[2] - top[2]) * t),
    ];
    for (let x = 0; x < w; x++) {
      const a = cover(sdCircle(x + 0.5, y + 0.5, cx, cy, radius));
      if (a > 0) blend(buf, (y * w + x) * 4, col, a);
    }
  }
}

/* 传统图标：整块圆角方形 + 标记 */
function launcher(size, mode) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const content = mode === 'fg' ? size * 0.94 : size * 0.90;
  const box = { x: cx - content / 2, y: cy - content / 2, s: content };

  if (mode !== 'fg') {
    gradientTile(buf, size, size, cx, cy, size / 2, size * 0.235, G_TOP, G_BOT);
  }
  paintMark(buf, size, size, box, 'plate');
  return png(size, size, buf);
}

function roundLauncher(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  circleTile(buf, size, size, cx, cy, size / 2, G_TOP, G_BOT);
  const content = size * 0.86;
  paintMark(buf, size, size, { x: cx - content / 2, y: cy - content / 2, s: content }, 'plate');
  return png(size, size, buf);
}

function splash(w, h) {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = CREAM[0];
    buf[i * 4 + 1] = CREAM[1];
    buf[i * 4 + 2] = CREAM[2];
    buf[i * 4 + 3] = 255;
  }

  const side = Math.min(w, h) * 0.3;
  const cx = w / 2;
  const cy = h / 2;
  gradientTile(buf, w, h, cx, cy, side / 2, side * 0.235, G_TOP, G_BOT);
  const content = side * 0.84;
  paintMark(buf, w, w, { x: cx - content / 2, y: cy - content / 2, s: content }, 'plate');
  return png(w, h, buf);
}

const RES = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res');

const legacy = {
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192,
};

for (const [dir, size] of Object.entries(legacy)) {
  const target = path.join(RES, dir);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'ic_launcher.png'), launcher(size, 'full'));
  fs.writeFileSync(path.join(target, 'ic_launcher_round.png'), roundLauncher(size));
  fs.writeFileSync(path.join(target, 'ic_launcher_foreground.png'), launcher(Math.round(size * 2.25), 'fg'));
}

const splashDirs = [
  'drawable',
  'drawable-land-hdpi',
  'drawable-land-mdpi',
  'drawable-land-xhdpi',
  'drawable-land-xxhdpi',
  'drawable-land-xxxhdpi',
  'drawable-port-hdpi',
  'drawable-port-mdpi',
  'drawable-port-xhdpi',
  'drawable-port-xxhdpi',
  'drawable-port-xxxhdpi',
];

for (const dir of splashDirs) {
  const file = path.join(RES, dir, 'splash.png');
  if (!fs.existsSync(file)) continue;
  const b = fs.readFileSync(file);
  fs.writeFileSync(file, splash(b.readUInt32BE(16), b.readUInt32BE(20)));
}

/* 额外输出一张预览图，便于人工检查 */
const previewDir = path.join(__dirname, '..', 'icon-preview');
fs.mkdirSync(previewDir, { recursive: true });
function variant(size, style) {
  const buf = Buffer.alloc(size * size * 4);
  gradientTile(buf, size, size, size / 2, size / 2, size / 2, size * 0.235, G_TOP, G_BOT);
  const content = size * 0.86;
  paintMark(buf, size, size, { x: (size - content) / 2, y: (size - content) / 2, s: content }, style);
  return png(size, size, buf);
}
for (const st of ['plate']) {
  fs.writeFileSync(path.join(previewDir, `v-${st}.png`), variant(420, st));
  fs.writeFileSync(path.join(previewDir, `v-${st}-48.png`), variant(48, st));
}
fs.writeFileSync(path.join(previewDir, 'icon-512.png'), launcher(512, 'full'));
fs.writeFileSync(path.join(previewDir, 'icon-round-512.png'), roundLauncher(512));
fs.writeFileSync(path.join(previewDir, 'icon-48.png'), launcher(48, 'full'));

console.log('icons + splash written to', RES);
console.log('preview:', previewDir);
