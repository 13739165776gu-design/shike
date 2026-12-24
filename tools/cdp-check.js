'use strict';

/* 用 CDP 打开真实页面，等它跑完初始化，再读 DOM / 控制台报错 / 截图。
   用法：node tools/cdp-check.js [url] [pngPath] */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const URL_ = process.argv[2] || 'http://127.0.0.1:5178/index.html';
const OUT = process.argv[3] || path.join(os.tmpdir(), 'shike-check.png');
const BEFORE = process.argv[4] || ''; /* 截图前在页面里执行的 JS */
const PORT = 9333;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(250);
  }
  throw new Error('调试端口没起来');
}

(async () => {
  const profile = path.join(os.tmpdir(), 'edge-cdp-' + Date.now());
  const edge = spawn(EDGE, [
    `--remote-debugging-port=${PORT}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${profile}`,
    '--window-size=420,900',
    'about:blank',
  ]);

  try {
    await waitJson(`http://127.0.0.1:${PORT}/json/version`);
    const list = await waitJson(`http://127.0.0.1:${PORT}/json/list`);
    const target = list.find((t) => t.type === 'page') || list[0];
    const ws = new WebSocket(target.webSocketDebuggerUrl);

    let id = 0;
    const waiting = new Map();
    const logs = [];

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && waiting.has(msg.id)) {
        const { resolve, reject } = waiting.get(msg.id);
        waiting.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        logs.push('console.error: ' + msg.params.args.map((a) => a.value || a.description || '').join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        logs.push('exception: ' + (d.exception?.description || d.text));
      }
    };

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const mid = ++id;
        waiting.set(mid, { resolve, reject });
        ws.send(JSON.stringify({ id: mid, method, params }));
      });

    await new Promise((r) => (ws.onopen = r));
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 420,
      height: 900,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await send('Page.navigate', { url: URL_ });
    await sleep(4000);

    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return r.result?.value;
    };

    if (BEFORE) {
      const r = await evalJs(BEFORE);
      console.log('预执行:', typeof r === 'string' ? r : JSON.stringify(r));
      await sleep(900);
    }

    const info = await evalJs(`(() => ({
      hero: (document.querySelector('#hero')?.innerText || '').replace(/\\n+/g, ' | '),
      day: (document.querySelector('#dayList')?.innerText || '').replace(/\\n+/g, ' | ').slice(0, 120),
      version: (window.APP_VERSION || (document.querySelector('.set-row .val')?.textContent || '')),
      db: typeof Store !== 'undefined' ? 'ok' : 'missing',
      errs: (window.__errs || []).join(' ; ')
    }))()`);

    console.log('页面信息:', JSON.stringify(info, null, 2));
    if (logs.length) console.log('日志:\n' + logs.join('\n'));
    else console.log('日志: 无报错');

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
    console.log('截图:', OUT);
    ws.close();
  } finally {
    edge.kill();
  }
})().catch((e) => {
  console.error('ERR', e.message);
  process.exitCode = 1;
});
