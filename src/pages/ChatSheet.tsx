import { Camera, Check, Image, ScanText, Search, Send, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  activitiesBetween,
  addEntries,
  addMessage,
  clearAsk,
  messagesSince,
  searchFoods,
} from '../db/foodStore';
import { hhmm, ymdLocal } from '../db/index';
import { calcTargets, loadProfile, loadSettings } from '../db/settingsStore';
import { isTrainingDay } from '../db/workoutStore';
import { analyzePhoto, enrichItems, readNutritionLabel } from '../services/aiClient';
import { runChatAgent } from '../services/chatAgent';
import type { ChatMessage, FoodItem } from '../types';

interface ChatSheetProps {
  open: boolean;
  date: string;
  onClose: () => void;
  onDataChanged: () => void;
  onToast: (msg: string) => void;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function ChatSheet({ open, date, onClose, onDataChanged, onToast }: ChatSheetProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<FoodItem[]>([]);

  const listRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const sevenDaysAgo = Date.now() - 7 * 86400000;
    messagesSince(sevenDaysAgo).then((rows) => {
      setMessages(rows);
      setTimeout(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }), 50);
    });
  }, [open]);

  useEffect(() => {
    if (!searchOpen) return;
    searchFoods(searchQ, 30).then(setSearchResults);
  }, [searchOpen, searchQ]);

  if (!open) return null;

  async function sendText(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if ((!text && !pendingPhoto) || busy) return;
    setBusy(true);
    setInput('');

    try {
      // 拍照识别分支
      if (pendingPhoto) {
        const photo = pendingPhoto;
        setPendingPhoto(null);
        const userMsg = await addMessage({
          role: 'user',
          content: text ? `[餐食照片] ${text}` : '[餐食照片] 帮我识别热量',
          ts: Date.now(),
        });
        setMessages((m) => [...m, userMsg]);

        const vision = await analyzePhoto({ images: [photo], note: text });
        if (!vision.items.length) {
          const aiMsg = await addMessage({ role: 'ai', content: '照片里没识别到食物，换个角度拍试试？', ts: Date.now() });
          setMessages((m) => [...m, aiMsg]);
          return;
        }
        const enriched = await enrichItems(vision.items, { web: true, maxWeb: 2 });
        const rows = await addEntries({ date, items: enriched, thumb: photo, note: vision.note });
        const totalKcal = rows.reduce((a, r) => a + r.kcal, 0);
        const totalP = rows.reduce((a, r) => a + r.protein, 0);
        const summary = `已记 ${date} ${hhmm()}：${rows.map((r) => `${r.name} ${r.grams}g`).join('、')}，共 ${totalKcal} 千卡（蛋白 ${totalP}g）`;
        const aiMsg = await addMessage({
          role: 'ai',
          content: `${vision.note || '已按照片识别并校对营养库。'}\n· ${summary}`,
          ts: Date.now(),
        });
        setMessages((m) => [...m, aiMsg]);
        onDataChanged();
        return;
      }

      // 文本双轨 Agent 分支（饮食 + 力量训练 + 运动）
      const userMsg = await addMessage({ role: 'user', content: text, ts: Date.now() });
      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);

      const today = ymdLocal(new Date());
      const [trainState, acts] = await Promise.all([
        isTrainingDay(today),
        activitiesBetween(today, today),
      ]);
      const target = calcTargets(loadProfile(), {
        isTrainingDay: trainState.isTrain,
        trainDayBonusKcal: loadSettings().trainDayBonusKcal,
      });
      const burned = acts.reduce((a, x) => a + (x.kcal || 0), 0);

      const res = await runChatAgent({
        history: nextHistory,
        text,
        target,
        burned,
        today,
      });

      const stepLines = res.steps
        .filter((s) => s.wrote && s.summary)
        .map((s) => `· ${s.summary}`);
      const errLines = res.steps
        .filter((s) => !s.ok && s.error)
        .map((s) => `⚠ ${s.error}`);
      const fullContent = [res.reply, ...stepLines, ...errLines].filter(Boolean).join('\n');

      const aiMsg = await addMessage({
        role: 'ai',
        content: fullContent,
        ts: Date.now(),
        ask: res.ask && !stepLines.length ? 1 : 0,
      });
      setMessages((m) => [...m, aiMsg]);
      if (res.touched) onDataChanged();
    } catch (e) {
      const errMsg = await addMessage({
        role: 'ai',
        content: `出错了：${(e as Error).message}`,
        ts: Date.now(),
      });
      setMessages((m) => [...m, errMsg]);
    } finally {
      setBusy(false);
      setTimeout(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }), 60);
    }
  }

  async function handleLabelFile(file: File) {
    setBusy(true);
    try {
      const url = await fileToDataUrl(file);
      const userMsg = await addMessage({ role: 'user', content: '[包装营养成分表]', ts: Date.now() });
      setMessages((m) => [...m, userMsg]);
      const info = await readNutritionLabel(url);
      const grams = info.netWeight || 100;
      const kcal = Math.round((info.per100.kcal * grams) / 100);
      await addEntries({
        date,
        items: [
          {
            name: info.name,
            grams,
            kcal,
            protein: Math.round((info.per100.protein * grams) / 10) / 10,
            carbs: Math.round((info.per100.carbs * grams) / 10) / 10,
            fat: Math.round((info.per100.fat * grams) / 10) / 10,
            per100: info.per100,
            source: 'label',
          },
        ],
      });
      const aiMsg = await addMessage({
        role: 'ai',
        content: `已读取营养表并入账：${info.name} ${grams}${info.unit}，共 ${kcal} 千卡`,
        ts: Date.now(),
      });
      setMessages((m) => [...m, aiMsg]);
      onDataChanged();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function quickAddFood(food: FoodItem) {
    const g = food.serving?.grams || 100;
    const kcal = Math.round((food.per100.kcal * g) / 100);
    await addEntries({
      date,
      items: [
        {
          name: food.name,
          grams: g,
          kcal,
          protein: Math.round((food.per100.protein * g) / 10) / 10,
          carbs: Math.round((food.per100.carbs * g) / 10) / 10,
          fat: Math.round((food.per100.fat * g) / 10) / 10,
          per100: food.per100,
          source: 'db',
        },
      ],
    });
    setSearchOpen(false);
    onDataChanged();
    onToast(`已记 ${food.name} ${g}g（${kcal} kcal）`);
  }

  async function handleConfirmOk(msg: ChatMessage) {
    if (msg.id) await clearAsk(msg.id);
    setMessages((list) => list.map((m) => (m.id === msg.id ? { ...m, ask: 0 } : m)));
    await sendText('就这样，按你刚才说的执行');
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet">
        <div className="sheet-head">
          <Sparkles size={18} style={{ color: 'var(--accent)' }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>AI 饮食 & 训练助手</div>
            <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>
              直接说吃了什么，或说「卧推60kg 4组8次」即可双轨入库
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </div>

        <div className="sheet-body" ref={listRef} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {messages.length === 0 && (
            <div className="card" style={{ margin: '10px 0', fontSize: 12.5, color: 'var(--ink-2)' }}>
              试试这样跟我说：
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {[
                  '中午吃了150g鸡胸肉和200g米饭',
                  '今天练胸：卧推60kg 4组8次，蝴蝶机45kg 3组12次',
                  '今天还能吃多少蛋白？',
                ].map((q) => (
                  <button key={q} type="button" className="pill" onClick={() => sendText(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, idx) => {
            const isLast = idx === messages.length - 1;
            const isUser = m.role === 'user';
            return (
              <div key={m.id || idx} style={{ display: 'flex', flexDirection: 'column' }}>
                <div className={`chat-bubble ${isUser ? 'chat-user' : 'chat-ai'}`}>
                  {m.content}
                  {!isUser && isLast && m.ask === 1 && !busy && (
                    <div style={{ marginTop: 8, textAlign: 'right' }}>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => handleConfirmOk(m)}>
                        <Check size={14} /> 确认执行
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {busy && (
            <div className="chat-bubble chat-ai" style={{ color: 'var(--ink-3)', display: 'inline-flex', alignItems: 'center' }}>
              正在处理并核对本地库
              <span className="typing-dots" aria-hidden="true">
                <i /><i /><i />
              </span>
            </div>
          )}
        </div>

        {/* 快捷工具栏 + 输入区 */}
        <div className="sheet-foot">
          {pendingPhoto && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <img src={pendingPhoto} alt="待识别" style={{ width: 48, height: 48, borderRadius: 10, objectFit: 'cover' }} />
              <span style={{ fontSize: 12, color: 'var(--ink-3)', flex: 1 }}>可补充说明（如：米饭200g、少油），点发送识别</span>
              <button type="button" onClick={() => setPendingPhoto(null)}><X size={16} /></button>
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <button type="button" className="pill" onClick={() => cameraRef.current?.click()}>
              <Camera size={13} /> 拍照
            </button>
            <button type="button" className="pill" onClick={() => galleryRef.current?.click()}>
              <Image size={13} /> 相册
            </button>
            <button type="button" className="pill" onClick={() => labelRef.current?.click()}>
              <ScanText size={13} /> 营养表
            </button>
            <button type="button" className="pill" onClick={() => setSearchOpen((o) => !o)}>
              <Search size={13} /> 搜食物库
            </button>
          </div>

          {searchOpen && (
            <div style={{ marginBottom: 8, maxHeight: 190, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 12, padding: 8, background: 'var(--bg)' }}>
              <input
                className="input"
                style={{ padding: '7px 10px', marginBottom: 6 }}
                placeholder="搜 1,882 条离线营养库..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
              />
              {searchResults.slice(0, 12).map((f) => (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => quickAddFood(f)}
                  style={{ display: 'flex', width: '100%', padding: '6px 4px', fontSize: 12.5, borderBottom: '1px solid var(--line-soft)' }}
                >
                  <span>{f.name}</span>
                  <span style={{ marginLeft: 'auto', color: 'var(--ink-3)' }}>
                    {f.serving ? `${f.serving.grams}g · ${f.serving.kcal}kcal` : `${f.per100.kcal}kcal/100g`}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              placeholder="说吃了什么，或说今天练了什么..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && sendText()}
            />
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => sendText()}>
              <Send size={16} />
            </button>
          </div>

          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setPendingPhoto(await fileToDataUrl(f));
              e.target.value = '';
            }}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setPendingPhoto(await fileToDataUrl(f));
              e.target.value = '';
            }}
          />
          <input
            ref={labelRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleLabelFile(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </>
  );
}
