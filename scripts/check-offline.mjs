#!/usr/bin/env node
/**
 * 独立模式（未安装浏览器视图）的手动探针。
 *
 * 在真实页面里模拟"上游 404 + 帧流不可用"，验证浮窗仍能靠整机快照工作，
 * 并显示「仅快照模式」。不改动任何环境，跑完自动重载页面恢复。
 *
 * 用法：node scripts/check-offline.mjs
 */
import { execFileSync } from 'node:child_process';

const DEBUG_HINT = 'dsh-browser-view';

async function findPort() {
  const out = execFileSync('powershell', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe' OR Name='DSH NEXT.exe'" | Where-Object { $_.CommandLine -match 'remote-debugging-port' } | Select-Object -First 1 -ExpandProperty CommandLine`,
  ], { encoding: 'utf8' }).trim();
  const m = /remote-debugging-port=(\d+)/.exec(out);
  if (!m) throw new Error('no remote debugging port found');
  return Number(m[1]);
}

const port = await findPort();
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === 'page' && /127\.0\.0\.1|localhost/.test(String(t.url)));
if (!page) throw new Error('no GUI page found');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

const hasSnapshot = await evaluate('window.__pipSnapshot != null');
const before = await evaluate(`document.querySelector('[data-dsh-part="pip-window"]') !== null`);
console.log(`before: window=${before} snapshot=${hasSnapshot}`);

await evaluate(`(() => {
  window.__offlineFetch = window.fetch;
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input && input.url;
    if (typeof url === 'string' && url.indexOf('/api/dsh-browser-view/state') !== -1) {
      return Promise.resolve(new Response(JSON.stringify({ state: null }), { status: 404, headers: { 'content-type': 'application/json' } }));
    }
    return window.__offlineFetch(input, init);
  };
  window.__offlineWS = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    if (typeof url === 'string' && url.indexOf('/api/dsh-browser-view/socket') !== -1) throw new Error('offline probe');
    return new window.__offlineWS(url, protocols);
  };
  return true;
})()`);

await new Promise((r) => setTimeout(r, 9000));
const after = await evaluate(`JSON.stringify({
  source: (document.querySelector('[data-dsh-part="pip-window"]') || {getAttribute: () => null}).getAttribute('data-pip-source'),
  trace: (document.querySelector('.dshPip-traceText') || {}).textContent || null,
  hint: (document.querySelector('.dshPip-hint') || {}).textContent || null,
  visible: document.querySelector('[data-dsh-part^="pip-"]') !== null,
})`);
console.log('after:', after);
await send('Page.reload', { ignoreCache: false });
console.log('restored (page reloaded)');
ws.close();
process.exit(0);
