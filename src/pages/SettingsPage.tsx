import { Download, Moon, RefreshCw, ShieldCheck, Sun, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clearAllData, exportAllData, importAllData } from '../db/foodStore';
import { APP_VERSION, getDiagnostics } from '../db/index';
import {
  applyThemeToDom,
  loadProfile,
  loadSettings,
  modelsFor,
  PROVIDERS,
  saveProfile,
  saveSettings,
} from '../db/settingsStore';
import { testConnection } from '../services/aiClient';
import { isNativeApp, NativeNotify, NativeSteps, NativeUpdater } from '../services/nativeBridge';
import type { ColorMode, ThemeId } from '../types';

interface SettingsPageProps {
  onDataChanged: () => void;
  onToast: (msg: string) => void;
}

const THEMES: Array<{ id: ThemeId; name: string; color: string }> = [
  { id: 'green', name: '浅绿', color: '#4f9d77' },
  { id: 'orange', name: '暖橙', color: '#c4653c' },
  { id: 'blue', name: '雾蓝', color: '#3f7ea8' },
  { id: 'pink', name: '藕粉', color: '#b85c7b' },
  { id: 'purple', name: '紫藤', color: '#7a6bb0' },
  { id: 'gray', name: '石墨', color: '#5c6570' },
];

export function SettingsPage({ onDataChanged, onToast }: SettingsPageProps) {
  const [settings, setSettings] = useState(loadSettings());
  const [profile, setProfile] = useState(loadProfile());
  const [testMsg, setTestMsg] = useState('');
  const [testing, setTesting] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');
  const [updateApkUrl, setUpdateApkUrl] = useState('');
  const [updateFallbacks, setUpdateFallbacks] = useState<string[]>([]);
  const [dlState, setDlState] = useState<{
    active: boolean;
    pct: number;
    receivedMB: string;
    totalMB: string;
    statusText: string;
    error: string;
  }>({ active: false, pct: 0, receivedMB: '0', totalMB: '', statusText: '', error: '' });
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isNativeApp()) return;
    const handles: Array<{ remove: () => Promise<void> }> = [];
    let alive = true;
    (async () => {
      const h1 = await NativeUpdater.addListener('start', () => {
        if (!alive) return;
        setDlState({ active: true, pct: 0, receivedMB: '0.0', totalMB: '', statusText: '正在连接下载服务器...', error: '' });
      });
      const h2 = await NativeUpdater.addListener('progress', (d) => {
        if (!alive) return;
        const rec = Number(d.received) || 0;
        const tot = Number(d.total) || 0;
        const pct = Number(d.pct) >= 0 ? Number(d.pct) : tot > 0 ? Math.round((rec * 100) / tot) : 0;
        setDlState({
          active: true,
          pct: Math.min(100, pct),
          receivedMB: (rec / 1048576).toFixed(2),
          totalMB: tot > 0 ? (tot / 1048576).toFixed(2) : '',
          statusText: tot > 0 ? `正在下载 ${pct}%（${(rec / 1048576).toFixed(2)} / ${(tot / 1048576).toFixed(2)} MB）` : `已下载 ${(rec / 1048576).toFixed(2)} MB...`,
          error: '',
        });
      });
      const h3 = await NativeUpdater.addListener('downloaded', (d) => {
        if (!alive) return;
        const sizeMB = ((Number(d.size) || 0) / 1048576).toFixed(2);
        setDlState({
          active: false,
          pct: 100,
          receivedMB: sizeMB,
          totalMB: sizeMB,
          statusText: `下载完成（${sizeMB} MB），正在调起系统安装器...`,
          error: '',
        });
      });
      const h4 = await NativeUpdater.addListener('error', (d) => {
        if (!alive) return;
        setDlState((prev) => ({
          ...prev,
          active: false,
          statusText: '',
          error: `下载失败：${String(d.message || '网络超时或地址不可达')}`,
        }));
      });
      [h1, h2, h3, h4].forEach((h) => h && handles.push(h));
    })();
    return () => {
      alive = false;
      handles.forEach((h) => h.remove().catch(() => {}));
    };
  }, []);

  const diagList = getDiagnostics();

  function patchSettings(patch: Partial<typeof settings>) {
    const next = saveSettings(patch);
    setSettings(next);
    applyThemeToDom(next.theme, next.colorMode);
    onDataChanged();
  }

  function patchProfile(patch: Partial<typeof profile>) {
    const next = saveProfile(patch);
    setProfile(next);
    onDataChanged();
  }

  async function handleTestApi() {
    setTesting(true);
    setTestMsg('');
    const res = await testConnection(settings);
    setTestMsg(res.message);
    setTesting(false);
  }

  async function handleToggleSteps(on: boolean) {
    if (on && isNativeApp()) {
      await NativeSteps.requestPermission();
    }
    patchSettings({ stepSync: on });
    onToast(on ? '已开启自动计步同步' : '已关闭自动计步');
  }

  async function handleToggleReminders(on: boolean) {
    if (on && isNativeApp()) {
      await NativeNotify.requestPermission();
      const items = [
        { id: 101, hour: 8, minute: 0, title: '食刻 · 早餐', body: '记得拍一下早餐哦' },
        { id: 102, hour: 12, minute: 0, title: '食刻 · 午餐', body: '中午吃了什么？记一笔吧' },
        { id: 103, hour: 18, minute: 0, title: '食刻 · 晚餐', body: '晚餐与今日训练记得打卡' },
      ];
      await NativeNotify.schedule(items);
    } else if (!on && isNativeApp()) {
      await NativeNotify.cancel([101, 102, 103]);
    }
    patchSettings({ reminders: { ...settings.reminders, enabled: on } });
    onToast(on ? '饭点提醒已开启' : '饭点提醒已关闭');
  }

  async function handleExport() {
    const data = await exportAllData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shike-backup-v2-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('已导出完整 JSON 备份');
  }

  async function handleImport(file: File) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const count = await importAllData(json);
      setProfile(loadProfile());
      onDataChanged();
      onToast(`成功恢复 ${count} 条数据`);
    } catch (e) {
      onToast(`导入失败：${(e as Error).message}`);
    }
  }

  async function handleClearAll() {
    if (!window.confirm('确认清空全部本地饮食、训练、体重与聊天记录吗？建议先导出备份！')) return;
    await clearAllData();
    onDataChanged();
    onToast('已清空全部本地记录');
  }

  async function handleCheckUpdate() {
    setUpdateApkUrl('');
    setUpdateFallbacks([]);
    if (!isNativeApp()) {
      setUpdateMsg(`当前版本 v${APP_VERSION}（网页预览模式）`);
      return;
    }
    try {
      const info = await NativeUpdater.check(settings.updateUrl);
      if (info?.version && info.version !== APP_VERSION) {
        setUpdateMsg(`发现新版 v${info.version}：${info.notes || ''}`);
        if (info.url) setUpdateApkUrl(info.url);
        if (Array.isArray(info.fallbackUrls)) setUpdateFallbacks(info.fallbackUrls);
      } else {
        setUpdateMsg(`已是最新版 v${APP_VERSION}`);
      }
    } catch (e) {
      setUpdateMsg(`检查失败：${(e as Error).message}`);
    }
  }

  async function handleInstallUpdate() {
    if (!updateApkUrl || dlState.active) return;
    setDlState({ active: true, pct: 0, receivedMB: '0.0', totalMB: '', statusText: '正在连接加速节点下载...', error: '' });
    try {
      const res = await NativeUpdater.install(updateApkUrl, updateFallbacks);
      if (res?.needPermission) {
        setDlState((p) => ({ ...p, active: false, statusText: '请先在系统设置中开启「允许安装未知应用」，返回后自动继续下载' }));
      }
    } catch (e) {
      setDlState((p) => ({ ...p, active: false, statusText: '', error: `下载失败：${(e as Error).message}` }));
    }
  }

  return (
    <div className="page">
      {/* 视觉主题与深色模式 */}
      <div className="card" style={{ marginTop: 6 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>外观与深色模式</h2>
        <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
          {(
            [
              { id: 'light', label: '浅色', icon: <Sun size={13} /> },
              { id: 'dark', label: '深色（健身房护眼）', icon: <Moon size={13} /> },
              { id: 'system', label: '跟随系统', icon: null },
            ] as Array<{ id: ColorMode; label: string; icon: React.ReactNode }>
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              className={`pill ${settings.colorMode === m.id ? 'active' : ''}`}
              onClick={() => patchSettings({ colorMode: m.id })}
            >
              {m.icon} {m.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`pill ${settings.theme === t.id ? 'active' : ''}`}
              onClick={() => patchSettings({ theme: t.id })}
            >
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: t.color }} />
              {t.name}
            </button>
          ))}
        </div>
      </div>

      {/* 身体数据与训练联动参数 */}
      <div className="card">
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>身体数据 & 训练联动</h2>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ fontSize: 12 }}>
            性别
            <select
              className="input"
              value={profile.sex}
              onChange={(e) => patchProfile({ sex: e.target.value as 'male' | 'female' })}
            >
              <option value="male">男</option>
              <option value="female">女</option>
            </select>
          </label>
          <label style={{ fontSize: 12 }}>
            年龄
            <input
              className="input"
              type="number"
              value={profile.age}
              onChange={(e) => patchProfile({ age: Number(e.target.value) || 25 })}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            身高 (cm)
            <input
              className="input"
              type="number"
              value={profile.height}
              onChange={(e) => patchProfile({ height: Number(e.target.value) || 170 })}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            体重 (kg)
            <input
              className="input"
              type="number"
              step="0.1"
              value={profile.weight}
              onChange={(e) => patchProfile({ weight: Number(e.target.value) || 60 })}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            训练日加餐热量 (kcal)
            <input
              className="input"
              type="number"
              step="50"
              value={settings.trainDayBonusKcal}
              onChange={(e) => patchSettings({ trainDayBonusKcal: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            默认组间休息 (秒)
            <input
              className="input"
              type="number"
              step="15"
              value={settings.defaultRestSec}
              onChange={(e) => patchSettings({ defaultRestSec: Math.max(15, Number(e.target.value) || 90) })}
            />
          </label>
        </div>
      </div>

      {/* AI 服务商与 API Key */}
      <div className="card">
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>AI 模型与 API Key</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {PROVIDERS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`pill ${settings.provider === p.id ? 'active' : ''}`}
              onClick={() =>
                patchSettings({
                  provider: p.id,
                  baseUrl: p.baseUrl || settings.baseUrl,
                  model: p.model || settings.model,
                })
              }
            >
              {p.name}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            className="input"
            placeholder="接口地址（OpenAI 兼容）"
            value={settings.baseUrl}
            onChange={(e) => patchSettings({ baseUrl: e.target.value })}
          />
          <input
            className="input"
            placeholder="模型名称，如 qwen3-vl-plus"
            value={settings.model}
            onChange={(e) => patchSettings({ model: e.target.value })}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {modelsFor(settings.baseUrl).map((m) => (
              <button
                key={m}
                type="button"
                className={`pill ${settings.model === m ? 'active' : ''}`}
                onClick={() => patchSettings({ model: m })}
              >
                {m}
              </button>
            ))}
          </div>
          <input
            className="input"
            type="password"
            placeholder="API Key（仅存本机，不上传）"
            value={settings.apiKey}
            onChange={(e) => patchSettings({ apiKey: e.target.value.trim() })}
          />
          <button type="button" className="btn btn-soft" disabled={testing} onClick={handleTestApi}>
            {testing ? '测试中...' : '测试模型连接'}
          </button>
          {testMsg && <div style={{ fontSize: 12, color: 'var(--accent-ink)' }}>{testMsg}</div>}
        </div>
      </div>

      {/* 原生能力：计步与提醒 */}
      <div className="card">
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>计步与提醒</h2>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ flex: 1 }}>自动计步折算消耗</span>
          <input
            type="checkbox"
            checked={settings.stepSync}
            onChange={(e) => handleToggleSteps(e.target.checked)}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ flex: 1 }}>三餐定时提醒（08:00 / 12:00 / 18:00）</span>
          <input
            type="checkbox"
            checked={settings.reminders.enabled}
            onChange={(e) => handleToggleReminders(e.target.checked)}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ flex: 1 }}>交互触觉震动反馈（记组/PR/计时）</span>
          <input
            type="checkbox"
            checked={settings.haptics !== false}
            onChange={(e) => patchSettings({ haptics: e.target.checked })}
          />
        </div>
      </div>

      {/* 数据备份、自检与版本 */}
      <div className="card">
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>数据与版本</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-soft btn-sm" onClick={handleExport}>
            <Download size={14} /> 导出 JSON 备份
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => importRef.current?.click()}>
            <Upload size={14} /> 从备份恢复
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={handleClearAll}>
            <Trash2 size={14} /> 清空数据
          </button>
        </div>
        <input
          ref={importRef}
          type="file"
          accept="application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImport(f);
            e.target.value = '';
          }}
        />

        <details style={{ marginTop: 12, fontSize: 12, color: 'var(--ink-2)' }}>
          <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}>
            <ShieldCheck size={14} /> 数据自检日志（最近 {diagList.length} 条异常）
          </summary>
          {diagList.length === 0 ? (
            <div style={{ marginTop: 6, color: 'var(--ink-3)' }}>写入正常，暂无异常记录。</div>
          ) : (
            <ul style={{ marginTop: 6 }}>
              {diagList.map((d, i) => (
                <li key={i} style={{ padding: '3px 0' }}>
                  [{d.at}] {d.tag}：{d.detail}
                </li>
              ))}
            </ul>
          )}
        </details>

        <div style={{ marginTop: 12 }}>
          <label style={{ fontSize: 11.5, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>
            检查更新地址（GitHub）
          </label>
          <input
            className="input"
            style={{ fontSize: 12 }}
            value={settings.updateUrl}
            onChange={(e) => patchSettings({ updateUrl: e.target.value.trim() })}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line-soft)' }}>
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>食刻 v{APP_VERSION}</span>
          <span className="sp" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleCheckUpdate}>
            <RefreshCw size={13} /> 检查更新
          </button>
        </div>
        {updateMsg && <div style={{ fontSize: 12, color: 'var(--accent-ink)', marginTop: 6 }}>{updateMsg}</div>}
        {dlState.statusText && (
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--ink-2)', marginBottom: 4 }}>{dlState.statusText}</div>
            <div className="mbar" style={{ height: 6 }}>
              <i style={{ width: `${dlState.pct}%` }} />
            </div>
          </div>
        )}
        {dlState.error && (
          <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }}>{dlState.error}</div>
        )}
        {updateApkUrl && (
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ flex: 1 }}
              disabled={dlState.active}
              onClick={handleInstallUpdate}
            >
              {dlState.active ? `下载中 ${dlState.pct}%` : '立即下载并安装新版'}
            </button>
            <a
              href={updateApkUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-ghost btn-sm"
              style={{ textDecoration: 'none' }}
            >
              浏览器下载
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
