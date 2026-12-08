#!/usr/bin/env node
/**
 * dsh-ai-work-pip · 冒烟验证
 *
 * 用真实页面 + 真实鼠标事件跑一遍关键不变量，替代每次手动点一遍。
 * 依赖：无（Node 22+ 的全局 WebSocket），浏览器端是 `@linxin666` 的 CDP Chromium。
 *
 *   node scripts/verify.mjs                 # 自动从进程命令行找调试端口
 *   node scripts/verify.mjs --port 9908     # 指定端口
 *   node scripts/verify.mjs --url 11557     # 指定页面 URL 片段（默认 127.0.0.1）
 *
 * 前置：Web GUI 已在那个浏览器里打开，且浏览器视图有一个页面（`browser_navigate` 过一次）。
 * 退出码：0 全过，1 有失败。
 */

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const pass = (name, detail) => results.push({ ok: true, name, detail });
const fail = (name, detail) => results.push({ ok: false, name, detail });
const check = async (name, fn) => {
  try {
    const detail = await fn();
    pass(name, detail ?? '');
  } catch (error) {
    fail(name, error instanceof Error ? error.message : String(error));
  }
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

/** Find the debug port of the Chromium the browser-view plugin launched. */
function discoverPort() {
  const script =
    '(Get-CimInstance Win32_Process -Filter "name=\'chrome.exe\'" | ' +
    "Where-Object { $_.CommandLine -like '*remote-debugging-port=*' -and $_.CommandLine -like '*dsh-browser-view*' } | " +
    'Select-Object -First 1 -ExpandProperty CommandLine)';
  let line = '';
  try {
    line = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
  } catch {
    return null;
  }
  const match = line.match(/remote-debugging-port=(\d+)/);
  return match === null ? null : Number(match[1]);
}

/** Minimal CDP client over the browser's per-target WebSocket. */
async function connect(port, urlFilter) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.filter((t) => t.type === 'page' && t.url.includes(urlFilter)).pop();
  if (page === undefined) {
    throw new Error(`no page target matching "${urlFilter}" (ports: ${targets.map((t) => t.url).join(', ')})`);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== undefined && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
  return {
    send(method, params = {}) {
      return new Promise((resolve) => {
        const messageId = ++id;
        pending.set(messageId, resolve);
        ws.send(JSON.stringify({ id: messageId, method, params }));
      });
    },
    close() {
      ws.close();
    },
  };
}

const port = Number(argOf('--port') ?? discoverPort());
if (!Number.isFinite(port) || port <= 0) {
  console.error('未找到浏览器调试端口；请用 --port 指定（见 START-HERE / MAINTENANCE 的说明）。');
  process.exit(1);
}
const urlFilter = argOf('--url') ?? '127.0.0.1';

const cdp = await connect(port, urlFilter);
const evaluate = async (expression, userGesture = false) => {
  const reply = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture,
  });
  if (reply.result?.exceptionDetails !== undefined) {
    throw new Error(reply.result.exceptionDetails.text ?? 'evaluate failed');
  }
  return reply.result?.result?.value;
};
const click = async (x, y) => {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(600);
};
const waitFor = async (expression, timeoutMs = 15000, label = expression) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return true;
    await sleep(300);
  }
  throw new Error(`timeout waiting for ${label}`);
};
const rectOf = (selector) =>
  evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  })()`);

/** Expand the chip into the window, so button-level checks have targets. */
async function ensureExpanded() {
  const expanded = await evaluate(`document.querySelector('[data-dsh-part="pip-window"]') !== null`);
  if (expanded) return;
  const expand = await evaluate(`(() => {
    const b = document.querySelector('[data-dsh-part="pip-chip"] button');
    if (b === null) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  assert(expand !== null, 'chip has no expand button');
  await click(expand.x, expand.y);
  await waitFor(`document.querySelector('[data-dsh-part="pip-window"]') !== null`, 4000, 'window after expand');
}

/** The window may be idle-hidden; a reload always starts by showing it again. */
async function ensureWindow() {
  const visible = await evaluate(`document.querySelector('[data-dsh-part="pip-window"], [data-dsh-part="pip-chip"]') !== null`);
  if (visible) return;
  await cdp.send('Page.reload', { ignoreCache: false });
  await waitFor(`document.querySelector('[data-dsh-part="pip-window"], [data-dsh-part="pip-chip"]') !== null`, 25000, 'window after reload');
}

console.log(`\ndsh-ai-work-pip verify · port=${port} url~${urlFilter}\n`);

await check('上游契约可读', async () => {
  const state = await evaluate(`fetch('/api/dsh-browser-view/state', { headers: { accept: 'application/json' } })
    .then((r) => r.ok ? r.json() : { status: r.status })`);
  assert(typeof state.status === 'undefined', `state route answered ${state.status}`);
  assert(Array.isArray(state.state?.tabs), 'state document has no tabs array');
  assert(typeof state.state?.running === 'boolean', 'state document has no running flag');
  return `running=${state.state.running} tabs=${state.state.tabs.length}`;
});

await check('浮窗已渲染', async () => {
  await ensureWindow();
  const kind = await evaluate(`(() => {
    if (document.querySelector('[data-dsh-part="pip-window"]') !== null) return 'window';
    if (document.querySelector('[data-dsh-part="pip-chip"]') !== null) return 'chip';
    return null;
  })()`);
  assert(kind !== null, 'neither window nor chip rendered');
  return kind;
});

await check('几何在视口内', async () => {
  const rect = (await rectOf('[data-dsh-part="pip-window"]')) ?? (await rectOf('[data-dsh-part="pip-chip"]'));
  assert(rect !== null, 'no visible window to measure');
  const viewport = await evaluate('({ w: innerWidth, h: innerHeight })');
  assert(rect.x >= 0 && rect.y >= 0, `position outside viewport: ${rect.x},${rect.y}`);
  assert(rect.x + rect.w <= viewport.w + 1, `right edge overflows: ${rect.x + rect.w} > ${viewport.w}`);
  assert(rect.y + rect.h <= viewport.h + 1, `bottom edge overflows: ${rect.y + rect.h} > ${viewport.h}`);
  return `${rect.w}×${rect.h} @ ${rect.x},${rect.y}`;
});

await check('存储形状', async () => {
  const raw = await evaluate(`window.localStorage.getItem('dsh-ai-work-pip:window-v1')`);
  // A fresh profile legitimately has nothing stored yet: defaults are the state.
  if (raw === null) return 'defaults (never persisted)';
  const stored = JSON.parse(raw);
  for (const key of ['x', 'y', 'w', 'h', 'collapsed']) {
    assert(typeof stored[key] !== 'undefined', `stored state is missing ${key}`);
  }
  assert(typeof stored.closed === 'undefined', 'stored state still carries the dismissed flag');
  return raw;
});

await check('置顶 → 系统窗 → 还原', async () => {
  await ensureWindow();
  await ensureExpanded();
  const pin = await evaluate(`(() => {
    const b = document.querySelector('[data-dsh-part="pip-window"] button[data-pip-control]');
    if (b === null) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  assert(pin !== null, 'pin button not found (is the window collapsed?)');
  await click(pin.x, pin.y);
  const mode = await waitForMode();
  const hidden = await evaluate(`document.querySelector('[data-dsh-part="pip-window"]') === null`);
  assert(hidden, 'in-page window stayed visible while floating');
  await evaluate(`(() => {
    if (documentPictureInPicture.window !== null) documentPictureInPicture.window.close();
    if (document.pictureInPictureElement !== null) document.exitPictureInPicture();
  })()`);
  await waitFor(`document.querySelector('[data-dsh-part="pip-window"]') !== null`, 8000, 'in-page window after unpin');
  return mode;
});

/** Which always-on-top channel actually opened. */
async function waitForMode() {
  for (let i = 0; i < 30; i += 1) {
    const mode = await evaluate(`(() => {
      if (documentPictureInPicture.window !== null) return 'document';
      if (document.pictureInPictureElement !== null) return 'video';
      return null;
    })()`);
    if (mode !== null) return mode;
    await sleep(200);
  }
  throw new Error('no always-on-top window opened (neither document nor video PiP)');
}

await check('关闭即清空', async () => {
  await ensureWindow();
  await ensureExpanded();
  const close = await evaluate(`(() => {
    const b = [...document.querySelectorAll('[data-dsh-part="pip-window"] button')]
      .find((el) => el.getAttribute('title') === '关闭');
    if (b === undefined) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  assert(close !== null, 'close button not found');
  await click(close.x, close.y);
  await waitFor(`document.querySelector('[data-dsh-part^="pip-"]') === null`, 4000, 'clean DOM after close');
  return 'DOM clear';
});

await check('重载后自动回来', async () => {
  await cdp.send('Page.reload', { ignoreCache: false });
  await waitFor(`document.querySelector('[data-dsh-part="pip-window"], [data-dsh-part="pip-chip"]') !== null`, 25000, 'window after reload');
  return 'shown';
});

await check('介入条可打开', async () => {
  await ensureWindow();
  await ensureExpanded();
  const button = await evaluate(`(() => {
    const b = document.querySelector('[data-pip-intervene]');
    if (b === null) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  assert(button !== null, 'intervene button not found');
  await click(button.x, button.y);
  await waitFor(`document.querySelector('.dshPip-interveneInput') !== null`, 3000, 'intervention bar');
  const buttons = await evaluate(`[...document.querySelectorAll('.dshPip-interveneButton')].map((b) => b.textContent)`);
  assert(Array.isArray(buttons) && buttons.length >= 2, 'send/stop buttons missing');
  await click(button.x, button.y);
  await sleep(250);
  return 'send + stop';
});

await check('页面切换列表可打开', async () => {
  await ensureWindow();
  await ensureExpanded();
  const clicked = await evaluate(`(() => {
    const b = document.querySelector('[data-pip-tabs]');
    if (b === null) return false;
    b.click();
    return true;
  })()`);
  if (!clicked) return 'single tab (no badge)';
  await waitFor(`document.querySelector('.dshPip-tabMenu') !== null`, 3000, 'tab menu');
  const items = await evaluate(`document.querySelectorAll('.dshPip-tabItem').length`);
  assert(items >= 1, 'tab list is empty');
  await evaluate(`document.querySelector('[data-pip-tabs]').click()`);
  await sleep(200);
  // Escape closes the menu first; the window must survive it.
  await evaluate(`document.querySelector('[data-pip-tabs]').click()`);
  await waitFor(`document.querySelector('.dshPip-tabMenu') !== null`, 3000, 'tab menu again');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await waitFor(`document.querySelector('.dshPip-tabMenu') === null`, 2000, 'menu closed by Escape');
  const alive = await evaluate(`document.querySelector('[data-dsh-part="pip-window"]') !== null`);
  assert(alive, 'Escape closed the whole window instead of the menu');
  return items + ' pages';
});

await check('Esc 关闭', async () => {
  await ensureWindow();
  await ensureExpanded();
  await evaluate(`(() => {
    const b = document.querySelector('[data-dsh-part="pip-window"] button');
    if (b !== null) b.focus();
    return b !== null;
  })()`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await waitFor(`document.querySelector('[data-dsh-part^="pip-"]') === null`, 4000, 'clean DOM after Escape');
  return 'DOM clear';
});

// Leave the page as we found it.
await cdp.send('Page.reload', { ignoreCache: false }).catch(() => {});
cdp.close();

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? '[PASS]' : '[FAIL]'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
