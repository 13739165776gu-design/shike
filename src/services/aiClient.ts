import {
  DASHSCOPE_BASE,
  DASHSCOPE_MODEL,
  FALLBACK_MODEL,
  isDeepSeek,
  loadSettings,
  saveSettings,
  SECOND_MODEL,
} from '../db/settingsStore';
import { customFoods, saveFood } from '../db/foodStore';
import type { EnrichedItem, FoodItem, Per100, UserProfile } from '../types';
import {
  asArray,
  enrichItemsCore,
  extractJson,
  mergeByMedian,
  normalizeItems,
  reconcileEnergy,
  toNumber,
} from './foodMatcher';

class ApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export function apiError(status: number, text: string): ApiError {
  let code = '';
  let detail = String(text || '').slice(0, 400);
  try {
    const j = JSON.parse(text);
    code = j.error?.code || j.code || j.error?.type || '';
    detail = j.error?.message || j.message || detail;
  } catch {
    // keep raw
  }

  const label = code ? `${status} ${code}` : String(status);
  let hint: string;
  if (status === 401) {
    hint = 'API Key 无效或已失效，请检查是否多复制了空格或换行。';
  } else if (status === 403) {
    hint = '接口拒绝访问（Key 有效但没该模型权限），请切换 qwen3-vl-plus 或在控制台开通权限。';
  } else if (status === 400 && /image|vision|multimodal/i.test(detail)) {
    hint = '当前模型不支持图片输入。DeepSeek 请用 deepseek-flash。';
  } else if (status === 404) {
    hint = '模型名或接口地址不存在，请检查设置。';
  } else if (status === 429) {
    hint = '调用太频繁或额度用尽，请稍后再试。';
  } else {
    hint = detail;
  }
  return new ApiError(`请求失败（${label}）：${hint}`, status);
}

export async function postJson(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  timeoutMs = 120000
): Promise<string> {
  const payload =
    /deepseek\.com/i.test(url) && body && !body.thinking
      ? { ...body, thinking: { type: 'disabled' } }
      : body;

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const err = e as Error;
      lastErr = new Error(
        err.name === 'TimeoutError'
          ? `请求超时（${Math.round(timeoutMs / 1000)} 秒），网络不畅或图片太大`
          : `连不上模型服务：${err.message}`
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

export async function testConnection(override: { baseUrl?: string; model?: string; apiKey?: string } = {}): Promise<{
  ok: boolean;
  message: string;
}> {
  const s = loadSettings();
  const baseUrl = override.baseUrl ?? s.baseUrl;
  const model = override.model ?? s.model;
  const apiKey = override.apiKey ?? s.apiKey;
  if (!apiKey) return { ok: false, message: '还没填 API Key' };

  const base = String(baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
  const t0 = Date.now();
  try {
    const resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: '回复一个字：好' }], max_tokens: 1 }),
      signal: AbortSignal.timeout(30000),
    });
    const ms = Date.now() - t0;
    if (!resp.ok) {
      const err = apiError(resp.status, await resp.text());
      return { ok: false, message: err.message };
    }
    await resp.text();
    return { ok: true, message: `连接正常 · ${model} · ${ms} ms` };
  } catch (e) {
    const err = e as Error;
    return {
      ok: false,
      message: err.name === 'TimeoutError' ? '请求超时（30 秒），检查网络或接口地址' : `连不上：${err.message}`,
    };
  }
}

export async function rawChat(
  messages: Array<Record<string, unknown>>,
  maxTokens = 900,
  temperature = 0.4
): Promise<string> {
  const s = loadSettings();
  if (!s.apiKey) throw new Error('还没填 API Key，请先到「设置」填写');
  const base = String(s.baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
  const text = await postJson(`${base}/chat/completions`, s.apiKey, {
    model: s.model || DASHSCOPE_MODEL,
    messages,
    temperature,
    max_tokens: maxTokens,
  });
  const payload = JSON.parse(text);
  const raw = payload.choices?.[0]?.message?.content;
  return Array.isArray(raw) ? raw.map((p: { text?: string }) => p.text || '').join('') : String(raw || '');
}

async function searchWeb(name: string): Promise<string> {
  const s = loadSettings();
  const base = String(s.baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
  if (!s.apiKey || !/dashscope(-intl)?\.aliyuncs\.com/.test(base)) return '';
  const url = `${base.replace(/\/compatible-mode\/v1$/, '')}/api/v1/services/aigc/text-generation/generation`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.apiKey}` },
      body: JSON.stringify({
        model: 'qwen-plus',
        input: {
          messages: [{ role: 'user', content: `${name} 每100克的热量、蛋白质、碳水、脂肪各是多少？给出具体数字和来源。` }],
        },
        parameters: { enable_search: true, result_format: 'message' },
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) return '';
    const j = await resp.json();
    if (!j.usage?.plugins?.search) return '';
    return String(j.output?.choices?.[0]?.message?.content || '').slice(0, 1500);
  } catch {
    return '';
  }
}

export async function lookupDensity(name: string): Promise<{ per100: Per100; samples: number }> {
  const variants = [
    `${name} 每100克多少千卡`,
    `${name} 卡路里 蛋白质 脂肪 碳水`,
    `${name} calories nutrition per 100g`,
  ];
  const texts = (await Promise.all(variants.map((q) => searchWeb(q)))).filter(Boolean);
  if (!texts.length) throw new Error('联网没查到');

  const prompt = `下面是关于「${name}」的 ${texts.length} 段检索资料：\n${texts.map((t, i) => `【资料${i + 1}】${t}`).join('\n')}\n只输出 JSON：{"samples":[{"kcal":0,"protein":0,"carbs":0,"fat":0}],"avg":{"kcal":0,"protein":0,"carbs":0,"fat":0}}`;
  const answer = await rawChat([{ role: 'user', content: prompt }], 600);
  const parsed = extractJson(answer);
  if (!parsed) throw new Error('AI 没能整理出数据');

  let samples = (Array.isArray(parsed.samples) ? parsed.samples : [])
    .map((x: Record<string, unknown>) => ({
      kcal: Number(x.kcal) || 0,
      protein: Number(x.protein) || 0,
      carbs: Number(x.carbs) || 0,
      fat: Number(x.fat) || 0,
    }))
    .filter((x) => x.kcal > 0);

  if (samples.length >= 3) {
    const ks = samples.map((x) => x.kcal).sort((a, b) => a - b);
    const med = ks[Math.floor(ks.length / 2)];
    samples = samples.filter((x) => x.kcal >= med * 0.5 && x.kcal <= med * 1.8);
  }
  if (!samples.length && parsed.avg && typeof parsed.avg === 'object') {
    const a = parsed.avg as Record<string, unknown>;
    if (Number(a.kcal) > 0) {
      samples = [{ kcal: Number(a.kcal), protein: Number(a.protein) || 0, carbs: Number(a.carbs) || 0, fat: Number(a.fat) || 0 }];
    }
  }
  if (!samples.length) throw new Error('无有效样本');

  const avg = {
    kcal: Math.round(samples.reduce((a, b) => a + b.kcal, 0) / samples.length),
    protein: Math.round((samples.reduce((a, b) => a + b.protein, 0) / samples.length) * 10) / 10,
    carbs: Math.round((samples.reduce((a, b) => a + b.carbs, 0) / samples.length) * 10) / 10,
    fat: Math.round((samples.reduce((a, b) => a + b.fat, 0) / samples.length) * 10) / 10,
  };
  const per100 = reconcileEnergy(avg);
  const food: FoodItem = {
    name: String(name).slice(0, 40),
    cat: 'AI',
    src: 'avg',
    samples: samples.length,
    per100: { kcal: Math.round(per100.kcal), protein: per100.protein, carbs: per100.carbs, fat: per100.fat },
  };
  await saveFood(food);
  return { per100: food.per100, samples: samples.length };
}

export async function enrichItems(
  items: EnrichedItem[],
  opts: { web?: boolean; maxWeb?: number } = {}
): Promise<EnrichedItem[]> {
  const custom = await customFoods().catch(() => []);
  return enrichItemsCore(items, {
    customFoods: custom,
    web: opts.web ?? true,
    maxWeb: opts.maxWeb ?? 2,
    lookupDensity,
  });
}

function buildVisionPrompt(note?: string): string {
  const extra = note ? `\n用户拍照时的补充说明（份量以它为准）：${note}` : '';
  return `你是一位经验丰富的中国注册营养师，擅长只看照片推算份量。请识别这张餐食照片里所有食物，估算可食部分重量与营养成分。${extra}

按三步走，最后只输出 JSON：
1. 定标：用画面中筷子(25cm)、饭碗口(11cm)、菜盘(20-23cm)等推算尺度写入 ref；
2. 估体积：估算铺开面积、堆高与密度，避免估小（一碗米饭八分满约 180-220g，炒菜计入油脂）；
3. 输出结构：{"ref":"参照物","items":[{"name":"具体简体中文菜名","grams":200,"sizeHint":"体积说明","kcal":232,"protein":4.6,"carbs":51.8,"fat":0.6}],"note":"一句话点评"}
只输出 JSON 对象，不要代码块、不要解释。`;
}

async function callVision(
  base: string,
  apiKey: string,
  model: string,
  images: string[],
  note?: string,
  temperature = 0.2
) {
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: buildVisionPrompt(note) }];
  for (const url of images.slice(0, 3)) content.push({ type: 'image_url', image_url: { url } });

  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content }],
    temperature,
    max_tokens: 3000,
  };
  const jsonMode = /deepseek\.com|dashscope|aliyuncs/i.test(base);
  let text: string;
  try {
    text = await postJson(`${base}/chat/completions`, apiKey, jsonMode ? { ...body, response_format: { type: 'json_object' } } : body);
  } catch (e) {
    if (jsonMode && (e as ApiError).status === 400) {
      text = await postJson(`${base}/chat/completions`, apiKey, body);
    } else {
      throw e;
    }
  }
  const payload = JSON.parse(text);
  const msg = payload.choices?.[0]?.message || {};
  const raw = msg.content;
  let answer = Array.isArray(raw) ? raw.map((p: { text?: string }) => p.text || '').join('') : String(raw || '');
  if (!answer.trim() && msg.reasoning_content) answer = String(msg.reasoning_content);
  const parsed = extractJson(answer);
  if (!parsed) throw new Error(`模型（${model}）未返回有效 JSON`);
  return { items: normalizeItems(parsed), note: String(parsed.note || ''), ref: String(parsed.ref || ''), model };
}

export async function analyzePhoto(params: { images: string[]; note?: string }): Promise<{
  items: EnrichedItem[];
  note: string;
  ref: string;
  model: string;
  samples: number;
}> {
  const s = loadSettings();
  if (!s.apiKey) throw new Error('还没填 API Key，请先到「设置」填写');
  const base = String(s.baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
  const primary = s.model || DASHSCOPE_MODEL;

  const runOnce = async (temp: number, m = primary) => {
    try {
      return await callVision(base, s.apiKey, m, params.images, params.note, temp);
    } catch (e) {
      const err = e as ApiError;
      if ((err.status === 403 || err.status === 404) && m !== FALLBACK_MODEL) {
        const res = await callVision(base, s.apiKey, FALLBACK_MODEL, params.images, params.note, temp);
        saveSettings({ model: FALLBACK_MODEL });
        return res;
      }
      throw e;
    }
  };

  if (!s.ensemble) {
    const r = await runOnce(0.3);
    return { ...r, samples: 1 };
  }

  const temps = [0.4, 0.7, 0.9];
  const jobs = temps.map((t) => runOnce(t));
  if (!isDeepSeek(base) && SECOND_MODEL && SECOND_MODEL !== primary) {
    jobs.push(runOnce(0.5, SECOND_MODEL));
  }
  const settled = await Promise.allSettled(jobs);
  const ok = settled
    .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof runOnce>>> => r.status === 'fulfilled' && r.value.items.length > 0)
    .map((r) => r.value);

  if (!ok.length) {
    const bad = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (bad) throw bad.reason;
    return { items: [], note: '未识别到食物', ref: '', model: primary, samples: 0 };
  }
  return {
    items: mergeByMedian(ok),
    note: ok.find((x) => x.note)?.note || '',
    ref: ok.map((x) => x.ref).filter(Boolean).sort((a, b) => b.length - a.length)[0] || '',
    model: ok[0].model,
    samples: ok.length,
  };
}

export async function readNutritionLabel(dataUrl: string) {
  const s = loadSettings();
  if (!s.apiKey) throw new Error('还没填 API Key，请先到「设置」填写');
  const base = String(s.baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
  const prompt = `这是一张食品包装上的「营养成分表」。只输出 JSON：
{"name":"商品名","netWeight":310,"unit":"g","per100":{"energyKJ":0,"kcal":0,"protein":0,"fat":0,"carbs":0},"basis":"每100克","confidence":"high"}`;

  const text = await postJson(`${base}/chat/completions`, s.apiKey, {
    model: s.model || DASHSCOPE_MODEL,
    messages: [
      { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] },
    ],
    temperature: 0.1,
    max_tokens: 700,
  });
  const payload = JSON.parse(text);
  const content = payload.choices?.[0]?.message?.content;
  const answer = Array.isArray(content) ? content.map((p: { text?: string }) => p.text || '').join('') : String(content || '');
  const parsed = extractJson(answer);
  if (!parsed) throw new Error('这张营养表没读出来，请正对拍摄');

  const p100 = (parsed.per100 || {}) as Record<string, unknown>;
  const energyKJ = toNumber(p100.energyKJ ?? p100.kj, 0);
  let kcal = toNumber(p100.kcal, 0);
  if (!kcal && energyKJ) kcal = energyKJ / 4.184;
  const per100: Per100 = {
    kcal: Math.round(kcal),
    protein: Math.round(toNumber(p100.protein, 0) * 10) / 10,
    carbs: Math.round(toNumber(p100.carbs, 0) * 10) / 10,
    fat: Math.round(toNumber(p100.fat, 0) * 10) / 10,
  };
  if (!per100.kcal) throw new Error('没读到能量行，请重拍');
  return {
    name: String(parsed.name || '包装食品').slice(0, 40),
    netWeight: Math.max(0, Math.round(toNumber(parsed.netWeight, 0))),
    unit: String(parsed.unit || 'g').toLowerCase() === 'ml' ? 'ml' : 'g',
    per100,
  };
}

export interface DailyRecipeAdvice {
  summary: string;
  score: number;
  missing: string[];
  recipes: Array<{ name: string; why: string; kcal: number }>;
  advice: string;
  basisDate: string;
  at: number;
}

export async function dailyRecommendation(params: {
  days: Array<{ date: string; kcal: number; protein: number; carbs: number; fat: number; count: number; meals: number }>;
  basis: { date: string; kcal: number; protein: number; carbs: number; fat: number; count: number; meals: number } | null;
  today: { date: string; kcal: number; protein: number; carbs: number; fat: number; count: number; meals: number };
  todayWorkoutText: string;
  target: { kcal: number; protein: number; carbs: number; fat: number; isTrainingDay: boolean };
  profile: UserProfile;
  now: string;
  avoid?: string[];
}): Promise<DailyRecipeAdvice> {
  const fmt = (d: typeof params.basis) =>
    d ? `${d.date}：${d.meals}顿、${Math.round(d.kcal)}千卡（蛋白${Math.round(d.protein)}g、碳水${Math.round(d.carbs)}g、脂肪${Math.round(d.fat)}g）` : '无记录';

  let prompt = `你是「食刻」的首页营养与训练联动 AI。
现在是 ${params.now}。
今天训练状态：${params.todayWorkoutText}（${params.target.isTrainingDay ? '训练日，已自动上调碳水/蛋白目标' : '休息日'}）。
今天已吃：${fmt(params.today)}。全天目标 ${params.target.kcal}千卡（蛋白${params.target.protein}g、碳水${params.target.carbs}g、脂肪${params.target.fat}g）。
评价基准日（昨天或最近有记录日）：${fmt(params.basis)}。
用户：${params.profile.sex === 'male' ? '男' : '女'}，${params.profile.age}岁，${params.profile.height}cm，${params.profile.weight}kg。

要求：
- score 评的是基准日（0-100），绝不拿今天半天进度说吃太少；
- recipes 推荐今天接下来的 2-3 道常见中国菜，结合今日训练状态（如练完大肌群侧重快慢碳+高蛋白）；
- 只输出 JSON：{"summary":"40字内","score":78,"missing":["缺什么"],"recipes":[{"name":"菜名","why":"25字内","kcal":420}],"advice":"25字内执行建议"}`;

  const skip = (params.avoid || []).filter(Boolean);
  if (skip.length) prompt += `\n上次已推荐：${skip.join('、')}，本次必须换新菜。`;

  const answer = await rawChat([{ role: 'user', content: prompt }], 700, skip.length ? 0.95 : 0.5);
  const parsed = extractJson(answer) || {};
  return {
    summary: String(parsed.summary || '').slice(0, 80),
    score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0))),
    missing: asArray(parsed.missing as string[]).slice(0, 3).map((x) => String(x).slice(0, 40)),
    recipes: asArray(parsed.recipes as Array<Record<string, unknown>>)
      .slice(0, 3)
      .map((r) => (typeof r === 'string' ? { name: r, why: '', kcal: 0 } : r || {}))
      .map((r) => ({
        name: String(r.name || '').slice(0, 30),
        why: String(r.why || '').slice(0, 50),
        kcal: Math.round(Number(r.kcal) || 0),
      }))
      .filter((r) => r.name),
    advice: String(parsed.advice || '').slice(0, 60),
    basisDate: params.basis ? params.basis.date : '',
    at: Date.now(),
  };
}
