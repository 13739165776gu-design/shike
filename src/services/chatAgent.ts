import {
  activitiesBetween,
  addActivity,
  addEntries,
  deleteActivity,
  deleteEntry,
  entriesBetween,
  getEntryById,
  rematchEntry,
  updateEntry,
  verifyEntries,
} from '../db/foodStore';
import { diag, hhmm, resetDb, sumMacros, uid, weekdayCn, ymdLocal } from '../db/index';
import { DASHSCOPE_BASE, DASHSCOPE_MODEL, loadProfile, loadSettings, saveSettings } from '../db/settingsStore';
import {
  listExercises,
  matchExerciseByName,
  saveSession,
  sessionsBetween,
} from '../db/workoutStore';
import type { ChatMessage, DailyTargets, MuscleGroup, SessionExercise, WorkoutSession } from '../types';
import { enrichItems, postJson } from './aiClient';
import { asArray } from './foodMatcher';

function safeJson(s: unknown): Record<string, unknown> {
  try {
    return JSON.parse(String(s || '{}'));
  } catch {
    return {};
  }
}

function clampDay(v: unknown, today: string, fallback?: string): string {
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback || today;
}

export const AGENT_TOOLS = [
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
          keyword: { type: 'string', description: '可选，按菜名过滤' },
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
          time: { type: 'string', description: 'HH:MM。用户没提时间就别填，不填即当前时刻' },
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
      description: '修改已有饮食记录（克数、名字、时间、日期）。id 必须来自 query_entries。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          grams: { type: 'number' },
          name: { type: 'string' },
          date: { type: 'string' },
          time: { type: 'string' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_entry',
      description: '删除一条饮食记录。id 必须来自 query_entries。',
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
      name: 'log_workout_session',
      description: '记录一次力量训练（动作、重量 kg、次数、组数）。用户说「卧推60kg 4组8次」「今天练背做了高位下拉」时使用。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD，不填就是今天' },
          templateName: { type: 'string', description: '可选，如 练胸日 / 推日' },
          note: { type: 'string', description: '可选备注' },
          exercises: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: '动作名称，如 平板杠铃卧推、高位下拉' },
                muscle: { type: 'string', description: '胸/背/腿/肩/手臂/核心/有氧' },
                sets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      weight: { type: 'number', description: '重量 kg，自重填 0' },
                      reps: { type: 'number', description: '每组次数（有氧可填分钟）' },
                    },
                    required: ['reps'],
                  },
                },
              },
              required: ['name', 'sets'],
            },
          },
        },
        required: ['exercises'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_workouts',
      description: '查某几天的力量训练记录（动作、组数、总容量）。',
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
      description: '记一条运动消耗（跑步、快走、步数、游泳等有氧消耗）。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          kcal: { type: 'number' },
          minutes: { type: 'number' },
          steps: { type: 'number' },
          date: { type: 'string' },
          time: { type: 'string' },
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
          from: { type: 'string' },
          to: { type: 'string' },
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

export interface AgentStep {
  name: string;
  ok: boolean;
  summary: string;
  error: string;
  wrote: boolean;
}

export interface AgentResult {
  reply: string;
  steps: AgentStep[];
  touched: boolean;
  ask: boolean;
}

export async function runAgentTool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const today = ymdLocal(new Date());

  if (name === 'query_entries') {
    const from = clampDay(args.from, today);
    const to = clampDay(args.to, today, from);
    const rows = await entriesBetween(from, to);
    const kw = String(args.keyword || '').trim();
    const list = (kw ? rows.filter((r) => String(r.name).includes(kw)) : rows).slice(-80);
    return {
      ok: true,
      from,
      to,
      count: list.length,
      entries: list.map((r) => ({ id: r.id, date: r.date, time: r.time, name: r.name, grams: r.grams, kcal: r.kcal })),
    };
  }

  if (name === 'add_entry') {
    const items = asArray(args.items as Array<Record<string, unknown>>).filter((x) => x && x.name);
    if (!items.length) return { ok: false, error: 'items 是空的' };
    const date = clampDay(args.date, today);
    const nowD = new Date();
    let time = /^\d{1,2}:\d{2}$/.test(String(args.time || ''))
      ? String(args.time).padStart(5, '0')
      : hhmm(nowD);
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

    let enriched = null;
    try {
      enriched = await Promise.race([
        enrichItems(base, { web: true, maxWeb: 2 }),
        new Promise<null>((r) => setTimeout(() => r(null), 8000)),
      ]);
    } catch (e) {
      diag('补全失败，改用模型估值', (e as Error).message);
    }
    const finalItems = enriched && enriched.length ? enriched : base;

    let rows = await addEntries({ date, time, items: finalItems, meal: 'meal' });
    let missing = await verifyEntries(date, rows.map((r) => r.id));
    if (missing.length) {
      diag('写入未落库，正在重试', `${date} ${time} 缺 ${missing.length} 条`);
      resetDb();
      rows = await addEntries({ date, time, items: finalItems, meal: 'meal' });
      missing = await verifyEntries(date, rows.map((r) => r.id));
    }
    if (missing.length) {
      diag('写入失败', `${date} ${time} 缺 ${missing.length} 条`);
      return { ok: false, error: '本地数据库没存下这条，再发一次试试' };
    }

    const dayRows = await entriesBetween(date, date);
    const meal = sumMacros(rows);
    const day = sumMacros(dayRows);
    const dayMeals = new Set(dayRows.map((r) => r.batch || r.id)).size;

    return {
      ok: true,
      summary: `已记 ${date} ${time}：${rows.map((r) => `${r.name} ${r.grams}g`).join('、')}，共 ${meal.kcal} 千卡（蛋白 ${meal.protein}g · 碳水 ${meal.carbs}g · 脂肪 ${meal.fat}g）；当日 ${dayMeals} 次 · ${day.kcal} 千卡 · 蛋白 ${day.protein}g`,
      totals: { meal, day, dayMeals },
      hint: '回复用户时，凡出现合计、今日已吃、蛋白/碳水/脂肪、还差多少，必须照抄上面的 summary 或 totals，不要自己心算',
      entries: rows.map((r) => ({
        id: r.id, date: r.date, time: r.time, name: r.name, grams: r.grams,
        kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat,
      })),
    };
  }

  if (name === 'update_entry') {
    const id = String(args.id || '');
    if (!id) return { ok: false, error: '缺少 id：先用 query_entries 查到具体条目' };
    const patch: { grams?: number; name?: string; date?: string; time?: string } = {};
    if (Number(args.grams) > 0) patch.grams = Number(args.grams);
    if (args.name) patch.name = String(args.name).slice(0, 40);
    if (args.date) patch.date = String(args.date);
    if (args.time) patch.time = String(args.time);
    if (!Object.keys(patch).length) return { ok: false, error: '没有要改的字段' };
    await rematchEntry(id).catch(() => {});
    const row = await updateEntry(id, patch);
    if (!row) return { ok: false, error: '没找到这条记录' };
    return {
      ok: true,
      summary: `已改 ${row.date} ${row.time} ${row.name} → ${row.grams}g ${row.kcal} 千卡`,
      entry: { id: row.id, date: row.date, time: row.time, name: row.name, grams: row.grams, kcal: row.kcal },
    };
  }

  if (name === 'delete_entry') {
    const id = String(args.id || '');
    if (!id) return { ok: false, error: '缺少 id' };
    const row = await getEntryById(id);
    if (!row) return { ok: false, error: '没找到这条记录' };
    await deleteEntry(id);
    return { ok: true, summary: `已删 ${row.date} ${row.time} ${row.name} ${row.grams}g` };
  }

  if (name === 'log_workout_session') {
    const rawEx = asArray(args.exercises as Array<Record<string, unknown>>).filter((x) => x && x.name);
    if (!rawEx.length) return { ok: false, error: '没有提供训练动作' };
    const date = clampDay(args.date, today);
    const catalog = await listExercises();
    const validMuscles = new Set<MuscleGroup>(['胸', '背', '腿', '肩', '手臂', '核心', '有氧']);

    const exercises: SessionExercise[] = rawEx.map((ex) => {
      const matched = matchExerciseByName(String(ex.name), catalog);
      const muscle: MuscleGroup =
        matched?.muscle ||
        (validMuscles.has(ex.muscle as MuscleGroup) ? (ex.muscle as MuscleGroup) : '胸');
      const rawSets = asArray(ex.sets as Array<Record<string, unknown>>);
      const sets = (rawSets.length ? rawSets : [{ weight: 0, reps: 10 }]).map((s) => ({
        id: uid(),
        weight: Math.max(0, Number(s.weight) || 0),
        reps: Math.max(1, Math.round(Number(s.reps) || 10)),
        done: true,
        ts: Date.now(),
      }));
      return {
        exerciseId: matched ? matched.id : 'ex-ai-' + uid().slice(0, 6),
        name: matched ? matched.name : String(ex.name).slice(0, 30),
        muscle,
        restSec: 90,
        sets,
      };
    });

    const profile = loadProfile();
    const session: WorkoutSession = {
      id: uid(),
      date,
      startTime: hhmm(new Date()),
      templateName: args.templateName ? String(args.templateName).slice(0, 24) : 'AI 对话记录训练',
      parts: [...new Set(exercises.map((e) => e.muscle))],
      warmupsDone: [],
      exercises,
      totalVolume: 0,
      estKcal: 0,
      note: String(args.note || '').slice(0, 80),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const saved = await saveSession(session, profile.weight);
    const totalSets = saved.exercises.reduce((a, e) => a + e.sets.length, 0);
    return {
      ok: true,
      summary: `已记训练 ${date}（${saved.parts.join('·')}）：${saved.exercises.map((e) => `${e.name} ${e.sets.length}组`).join('、')}，共 ${totalSets} 组 · 总容量 ${saved.totalVolume} kg`,
      session: {
        id: saved.id,
        date: saved.date,
        parts: saved.parts,
        totalSets,
        totalVolume: saved.totalVolume,
        estKcal: saved.estKcal,
      },
    };
  }

  if (name === 'query_workouts') {
    const from = clampDay(args.from, today);
    const to = clampDay(args.to, today, from);
    const rows = await sessionsBetween(from, to);
    return {
      ok: true,
      from,
      to,
      count: rows.length,
      sessions: rows.map((s) => ({
        id: s.id,
        date: s.date,
        parts: s.parts,
        totalVolume: s.totalVolume,
        exercises: s.exercises.map((e) => ({
          name: e.name,
          sets: e.sets.filter((x) => x.done).map((x) => `${x.weight}kg×${x.reps}`),
        })),
      })),
    };
  }

  if (name === 'log_activity') {
    const kcal = Math.round(Number(args.kcal) || 0);
    if (!(kcal > 0)) return { ok: false, error: 'kcal 要大于 0' };
    const row = await addActivity({
      date: clampDay(args.date, today),
      time: args.time ? String(args.time) : undefined,
      name: String(args.name || '运动'),
      kcal,
      minutes: Number(args.minutes) || 0,
      steps: Number(args.steps) || 0,
    });
    return { ok: true, summary: `已记 ${row.date} ${row.time} ${row.name} 消耗 ${row.kcal} 千卡`, activity: row };
  }

  if (name === 'query_activity') {
    const from = clampDay(args.from, today);
    const to = clampDay(args.to, today, from);
    const rows = await activitiesBetween(from, to);
    return {
      ok: true,
      from,
      to,
      count: rows.length,
      totalKcal: Math.round(rows.reduce((a, b) => a + (Number(b.kcal) || 0), 0)),
      activities: rows.slice(-60),
    };
  }

  if (name === 'delete_activity') {
    const id = String(args.id || '');
    if (!id) return { ok: false, error: '缺少 id' };
    const rows = await activitiesBetween('2000-01-01', '2100-12-31');
    const row = rows.find((r) => r.id === id);
    if (!row) return { ok: false, error: '没找到这条运动记录' };
    await deleteActivity(id);
    if (row.auto === 'steps') {
      saveSettings({ stepsMutedDate: row.date });
    }
    return { ok: true, summary: `已删 ${row.date} ${row.name} ${row.kcal} 千卡` };
  }

  return { ok: false, error: `未知工具：${name}` };
}

export async function runChatAgent(params: {
  history: ChatMessage[];
  text: string;
  target: DailyTargets;
  burned: number;
  today?: string;
  maxSteps?: number;
}): Promise<AgentResult> {
  const s = loadSettings();
  if (!s.apiKey) throw new Error('还没填 API Key，请先到「设置」填写');
  const base = String(s.baseUrl || DASHSCOPE_BASE).replace(/\/+$/, '');
  const today = params.today || ymdLocal(new Date());
  const now = hhmm(new Date());

  const [todayRows, todaySessions] = await Promise.all([
    entriesBetween(today, today).catch(() => []),
    sessionsBetween(today, today).catch(() => []),
  ]);

  const todayTable = todayRows.length
    ? todayRows.map((e) => `${e.time || '--:--'} ${e.name} ${e.grams}g ${e.kcal}kcal`).join('\n')
    : '（今天还没有饮食记录）';

  const workoutSummary = todaySessions.length
    ? todaySessions
        .map(
          (ws) =>
            `${ws.parts.join('·')}（${ws.exercises.map((e) => `${e.name} ${e.sets.filter((x) => x.done).length}组`).join('、')}，容量 ${ws.totalVolume}kg）`
        )
        .join('；')
    : '（今天还没有力量训练记录）';

  const eaten = sumMacros(todayRows);
  const sys = `你是「食刻」里的饮食与力量训练双轨记账助手，可以直接操作饮食、力量训练和运动消耗记录。
今天是 ${today}（${weekdayCn(today)}），**现在是 ${now}**。
今日模式：${params.target.isTrainingDay ? `训练日（已自动加餐 +${params.target.bonusKcal} 千卡）` : '休息日'}。
今日目标：${params.target.kcal} 千卡（蛋白 ${params.target.protein}g · 碳水 ${params.target.carbs}g · 脂肪 ${params.target.fat}g）。
今天已吃：${eaten.kcal} 千卡（蛋白 ${eaten.protein}g · 碳水 ${eaten.carbs}g · 脂肪 ${eaten.fat}g）；运动消耗：${params.burned} 千卡。
今天力量训练：${workoutSummary}
今天饮食条目：
${todayTable}

规则：
- 饮食记账用 add_entry，力量训练（如「卧推60kg 4组8次」）用 log_workout_session，跑步/步数消耗用 log_activity。
- 改或删之前必须先查询拿到 id，绝不编造 id；绝不能只在嘴上说「已记/已改」而不调用工具。
- 数字口径铁律：凡是「合计 / 今日已吃 / 蛋白 / 碳水 / 脂肪 / 总容量」，必须严格照抄工具返回的 summary 或 totals，绝不心算。
- 时间规则：用户没提时间就不要填 time（默认当前时刻 ${now}）；今天的时间不能晚于 ${now}。
- 等待用户确认时，末尾单独加一行 [[OK]]；已执行工具后不要加 [[OK]]。
- 口语化、简短自然，结合今日训练状态给出练后饮食/蛋白建议。`;

  const messages: Array<Record<string, unknown>> = [{ role: 'system', content: sys }];
  for (const m of params.history.slice(-8)) {
    messages.push({ role: m.role === 'ai' ? 'assistant' : m.role, content: m.content });
  }
  messages.push({ role: 'user', content: params.text });

  const timeWords =
    /(\d{1,2})\s*[点:：时]|早上|上午|清晨|中午|午后|下午|傍晚|晚上|夜里|深夜|凌晨|早[饭餐]|午[饭餐]|晚[饭餐]|夜宵|昨天|前天|上周|隔天|次日/;
  const lastUserMsg = params.history.filter((m) => m.role === 'user').slice(-1)[0];
  const saidTime = timeWords.test(`${params.text} ${lastUserMsg ? lastUserMsg.content : ''}`);

  const steps: AgentStep[] = [];
  const maxSteps = params.maxSteps ?? 6;

  for (let i = 0; i < maxSteps; i++) {
    const rawResp = await postJson(`${base}/chat/completions`, s.apiKey, {
      model: s.model || DASHSCOPE_MODEL,
      messages,
      tools: AGENT_TOOLS,
      tool_choice: 'auto',
      temperature: 0.3,
      max_tokens: 900,
    });
    const payload = JSON.parse(rawResp);
    const msg = payload.choices?.[0]?.message || {};
    const rawContent = msg.content;
    const content = Array.isArray(rawContent)
      ? rawContent.map((p: { text?: string }) => p.text || '').join('')
      : String(rawContent || '');
    const toolCalls = (msg.tool_calls || [])
      .map((c: { id: string; function?: { name?: string; arguments?: string } }) => ({
        id: c.id,
        name: c.function?.name || '',
        args: safeJson(c.function?.arguments),
      }))
      .filter((c: { name: string }) => c.name);

    if (!toolCalls.length) {
      const raw = content.trim() || '好了。';
      const ask = raw.includes('[[OK]]');
      return {
        reply: raw.replace(/\[\[OK\]\]/g, '').trim(),
        steps,
        touched: steps.some((st) => st.wrote),
        ask,
      };
    }

    messages.push(msg);
    for (const call of toolCalls) {
      let args = call.args || {};
      if (!saidTime && (call.name === 'add_entry' || call.name === 'log_activity') && args.time) {
        args = { ...args };
        delete args.time;
      }
      let out: Record<string, unknown>;
      try {
        out = await runAgentTool(call.name, args);
      } catch (e) {
        out = { ok: false, error: (e as Error).message };
      }
      const wrote =
        out.ok !== false &&
        ['add_entry', 'update_entry', 'delete_entry', 'log_workout_session', 'log_activity', 'delete_activity'].includes(
          call.name
        );
      steps.push({
        name: call.name,
        ok: out.ok !== false,
        summary: String(out.summary || ''),
        error: String(out.error || ''),
        wrote,
      });
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, 4000) });
    }
  }

  return {
    reply: '这件事我处理了几步还没完成，你换个说法或者拆开说？',
    steps,
    touched: steps.some((st) => st.wrote),
    ask: false,
  };
}
