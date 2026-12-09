/**
 * A private Chromium owned by this plugin, with real tabs and ref-based targets.
 *
 * The window used to borrow another plugin's browser. This module is the
 * standalone path: one headful Chromium on a throwaway profile, driven over CDP,
 * streamed with `Page.startScreencast`, and exposed as a small set of pages the
 * tools can navigate, snapshot, click, type, press and scroll.
 *
 * Two things make the tools usable by a model rather than by a human reading
 * CSS: `snapshot` tags every actionable element with a short ref (`e3`) and
 * returns their boxes and labels, and `click`/`type` accept that ref. A ref only
 * lives until the next navigation or snapshot, which the tool descriptions say.
 *
 * No DSH imports here, so the controller can be exercised from a script.
 *
 * @module dsh-ai-work-pip/browser
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function chromeCandidates() {
  const candidates = [];
  const push = (value) => {
    if (typeof value === 'string' && value.length > 0 && !candidates.includes(value)) candidates.push(value);
  };
  const programFiles = process.env.ProgramFiles ?? 'C:/Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA ?? '';
  push(programFiles + '/Google/Chrome/Application/chrome.exe');
  push(programFilesX86 + '/Google/Chrome/Application/chrome.exe');
  if (localAppData.length > 0) push(localAppData + '/Google/Chrome/Application/chrome.exe');
  push(programFiles + '/Microsoft/Edge/Application/msedge.exe');
  push(programFilesX86 + '/Microsoft/Edge/Application/msedge.exe');
  if (localAppData.length > 0) push(localAppData + '/Microsoft/Edge/Application/msedge.exe');
  push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  push('/usr/bin/google-chrome');
  push('/usr/bin/google-chrome-stable');
  push('/usr/bin/chromium');
  push('/usr/bin/chromium-browser');
  push('/snap/bin/chromium');
  return candidates;
}

/** Explicit path first, then well-known installs, then PATH lookup. */
function findChrome(explicit) {
  if (typeof explicit === 'string' && explicit.length > 0) {
    try {
      if (fs.existsSync(explicit)) return explicit;
    } catch {
      /* fall through to the defaults */
    }
  }
  for (const candidate of chromeCandidates()) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* a blocked path is simply not this candidate */
    }
  }
  if (process.platform === 'win32') {
    try {
      const found = spawnSync('where', ['chrome'], { encoding: 'utf8', timeout: 3000 });
      const first = String(found.stdout ?? '')
        .split(/\r?\n/)
        .find((line) => line.trim().length > 0);
      if (first !== undefined) return first.trim();
    } catch {
      /* no PATH lookup on this platform */
    }
  }
  return null;
}

function launchArgs(port, userDataDir, width, height, headless) {
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-extensions',
    '--disable-sync',
    '--disable-component-update',
    '--disable-default-apps',
    '--hide-scrollbars',
    '--mute-audio',
  ];
  if (headless) args.push('--headless=new');
  return args;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => reject(new Error('could not determine the assigned port')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

/** A minimal CDP client over one WebSocket. */
class Cdp {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
  }

  async connect() {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        socket.removeEventListener('error', onError);
        resolve();
      };
      const onError = (event) => {
        socket.removeEventListener('open', onOpen);
        reject(event instanceof Error ? event : new Error('cdp connect failed'));
      };
      socket.addEventListener('open', onOpen, { once: true });
      socket.addEventListener('error', onError, { once: true });
    });
    socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      } catch {
        return;
      }
      if (message.id !== undefined && this.pending.has(message.id)) {
        const settle = this.pending.get(message.id);
        this.pending.delete(message.id);
        settle(message);
        return;
      }
      if (typeof message.method === 'string') {
        for (const handler of this.handlers.get(message.method) ?? []) {
          try {
            handler(message.params);
          } catch {
            /* a subscriber must not kill the stream */
          }
        }
      }
    });
    socket.addEventListener('close', () => {
      this.closed = true;
      for (const settle of this.pending.values()) settle({ error: { message: 'cdp closed' } });
      this.pending.clear();
    });
    return this;
  }

  send(method, params = {}) {
    if (this.closed || this.socket === null) return Promise.resolve({ error: { message: 'cdp closed' } });
    const id = ++this.nextId;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        this.pending.delete(id);
        resolve({ error: { message: String(error) } });
      }
    });
  }

  async call(method, params = {}) {
    const result = await this.send(method, params);
    if (result !== null && typeof result === 'object' && result.error !== undefined) {
      throw new Error(String(result.error.message ?? result.error));
    }
    return result === null || typeof result !== 'object' ? undefined : result.result;
  }

  on(method, handler) {
    const list = this.handlers.get(method) ?? [];
    list.push(handler);
    this.handlers.set(method, list);
    return () => {
      const current = this.handlers.get(method) ?? [];
      this.handlers.set(method, current.filter((entry) => entry !== handler));
    };
  }

  close() {
    this.closed = true;
    try {
      this.socket?.close();
    } catch {
      /* already gone */
    }
  }
}

/** One page target and its CDP session. */
class Page {
  constructor(id, cdp) {
    this.id = id;
    this.cdp = cdp;
    this.url = 'about:blank';
    this.title = '';
    this.loading = false;
    /** ref -> label, valid until the next snapshot or navigation. */
    this.refs = new Map();
    this.console = [];
    this.errors = [];
    this.network = [];
  }
}

/** The tag used to address elements from a snapshot. */
const KEY_CODES = {
  Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, Insert: 45,
  Home: 36, End: 35, PageUp: 33, PageDown: 34, Space: 32,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
};

const REF_ATTR = 'data-pip-ref';

export class Browser {
  constructor(options = {}) {
    this.width = options.width ?? 1280;
    this.height = options.height ?? 800;
    this.quality = options.quality ?? 72;
    this.headless = options.headless !== false;
    this.chromePath = typeof options.chromePath === 'string' ? options.chromePath : '';
    this.log = options.log ?? (() => {});
    this.process = null;
    this.userDataDir = null;
    this.browserCdp = null;
    this.pages = new Map();
    this.activeId = null;
    this.seq = 0;
    this.frameListeners = new Set();
    this.stateListeners = new Set();
    this.starting = null;
    this.exited = false;
    this.liveTimer = null;
  }

  state() {
    return {
      tabs: [...this.pages.values()].map((page) => ({
        id: page.id,
        url: page.url,
        title: page.title,
        loading: page.loading,
        errors: page.errors.length,
      })),
      activeTabId: this.activeId,
      running: this.process !== null && !this.exited,
      mode: 'cdp',
    };
  }

  onFrame(listener) {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onState(listener) {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  emitState() {
    const state = this.state();
    for (const listener of [...this.stateListeners]) {
      try {
        listener(state);
      } catch {
        /* ignore */
      }
    }
  }

  emitFrame(frame) {
    for (const listener of [...this.frameListeners]) {
      try {
        listener(frame);
      } catch {
        /* ignore */
      }
    }
  }

  active() {
    return this.activeId === null ? null : this.pages.get(this.activeId) ?? null;
  }

  async start() {
    if (this.process !== null) return this;
    if (this.browserCdp !== null || this.pages.size > 0) {
      this.browserCdp = null;
      for (const page of this.pages.values()) page.cdp.close();
      this.pages.clear();
      this.activeId = null;
    }
    if (this.starting !== null) return this.starting;
    this.starting = this.#start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /**
   * Remove browser processes and profiles left behind by a crashed host.
   *
   * A graceful unload closes the child, but a hard kill leaves Chrome alive with
   * its throwaway profile. The pid file makes that detectable: kill only a
   * process whose command line still names our profile, then delete the folder.
   */
  #sweepOrphans() {
    let entries = [];
    try {
      entries = fs.readdirSync(os.tmpdir(), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('ai-work-pip-')) continue;
      const dir = path.join(os.tmpdir(), entry.name);
      if (dir === this.userDataDir) continue;
      let record = null;
      try {
        const raw = fs.readFileSync(path.join(dir, 'dsh.pid'), 'utf8').trim();
        record = raw.startsWith('{') ? JSON.parse(raw) : { chrome: Number(raw) };
      } catch {
        continue;
      }
      const hostPid = Number(record?.host ?? 0);
      if (Number.isInteger(hostPid) && hostPid > 0 && isAlive(hostPid)) {
        // A running host still owns this browser: never touch it.
        continue;
      }
      const chromePid = Number(record?.chrome ?? 0);
      if (Number.isInteger(chromePid) && chromePid > 0 && isAlive(chromePid)) {
        // Only kill a process that still names our profile: pids are reused.
        let cmdline = '';
        try {
          const probe = spawnSync(
            'powershell',
            ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${chromePid}").CommandLine`],
            { encoding: 'utf8', timeout: 5000 },
          );
          cmdline = String(probe.stdout ?? '');
        } catch {
          cmdline = '';
        }
        if (cmdline.includes('ai-work-pip-')) {
          try {
            spawnSync('taskkill', ['/PID', String(chromePid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
            this.log('killed orphan browser ' + chromePid);
          } catch {
            /* permission or race: leave it */
          }
        }
      }
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        this.log('removed stale profile ' + dir);
      } catch {
        /* a locked profile is the OS's problem */
      }
    }
  }

  async #start() {
    this.#sweepOrphans();
    const binary = findChrome(this.chromePath);
    if (binary === null) {
      throw new Error(
        '没有找到 Chrome 或 Edge。请安装 Chrome/Edge，或在 ~/.dsh/ai-work-pip.config.json 里设置 "chromePath"（也可用环境变量 AI_WORK_PIP_CHROME_PATH）指向浏览器可执行文件。',
      );
    }
    const port = await freePort();
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-work-pip-'));
    this.userDataDir = userDataDir;
    this.exited = false;
    this.log(`launching ${binary} on port ${port}`);
    const child = spawn(binary, launchArgs(port, userDataDir, this.width, this.height, this.headless), {
      stdio: 'ignore',
      windowsHide: false,
      detached: false,
    });
    this.process = child;
    try {
      fs.writeFileSync(`${userDataDir}/dsh.pid`, JSON.stringify({ host: process.pid, chrome: child.pid ?? 0 }));
    } catch {
      /* best effort */
    }
    child.on('exit', () => {
      this.exited = true;
      this.process = null;
      this.emitState();
    });

    const version = await this.#waitForVersion(port);
    this.port = port;
    this.browserCdp = await new Cdp(version.webSocketDebuggerUrl).connect();
    // Chrome usually opens one page by itself; adopt it, or create one when the
    // profile came up empty. Creating unconditionally would leave two tabs.
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const existing = list.find((item) => item.type === 'page');
    if (existing !== undefined) await this.#attachPage(existing);
    else await this.newPage('about:blank');
    return this;
  }

  async #waitForVersion(port) {
    const deadline = Date.now() + 15000;
    for (;;) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (response.ok) return await response.json();
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`浏览器调试端口 ${port} 在 15 秒内没有打开`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  /** Create a tab, wire its events, and make it the active one. */
  async newPage(url = 'about:blank') {
    await this.start().catch(() => {});
    if (this.browserCdp === null) throw new Error('browser is not running');
    const target = await this.browserCdp.call('Target.createTarget', { url });
    const pageId = target.targetId;
    const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
    const entry = list.find((item) => item.id === pageId);
    if (entry === undefined) throw new Error('created tab was not listed by the browser');
    return this.#attachPage(entry);
  }

  /** Wire one existing page target into the tab set. */
  async #attachPage(entry) {
    const cdp = await new Cdp(entry.webSocketDebuggerUrl).connect();
    const page = new Page(entry.id, cdp);
    this.pages.set(entry.id, page);
    this.#watch(page);
    await cdp.call('Page.enable');
    await cdp.call('Runtime.enable');
    await cdp.call('Log.enable');
    await cdp.call('Network.enable');
    await this.switchTo(entry.id);
    return page;
  }

  #watch(page) {
    page.cdp.on('Page.frameNavigated', (params) => {
      const frame = params?.frame;
      if (frame === undefined || frame.parentId !== undefined) return;
      page.url = frame.url ?? '';
      page.refs.clear();
      this.emitState();
    });
    page.cdp.on('Page.loadEventFired', () => {
      void this.#refreshTitle(page);
    });
    page.cdp.on('Page.screencastFrame', (params) => {
      if (params === undefined) return;
      page.cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
      if (page.id !== this.activeId) return;
      this.seq += 1;
      this.emitFrame({
        tabId: page.id,
        seq: this.seq,
        data: String(params.data ?? ''),
        width: params.metadata?.deviceWidth ?? this.width,
        height: params.metadata?.deviceHeight ?? this.height,
      });
    });
    page.cdp.on('Runtime.exceptionThrown', (params) => {
      const text = params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'page error';
      page.errors.push({ at: Date.now(), text: String(text).slice(0, 500) });
      if (page.errors.length > 50) page.errors.shift();
    });
    page.cdp.on('Network.responseReceived', (params) => {
      const response = params?.response;
      if (response === undefined || Number(response.status) < 400) return;
      page.network.push({ at: Date.now(), status: Number(response.status), url: String(response.url ?? '').slice(0, 300) });
      if (page.network.length > 50) page.network.shift();
    });
    page.cdp.on('Network.loadingFailed', (params) => {
      if (params?.canceled === true) return;
      page.network.push({ at: Date.now(), status: 0, url: String(params?.requestId ?? ''), error: String(params?.errorText ?? 'failed').slice(0, 120) });
      if (page.network.length > 50) page.network.shift();
    });
    page.cdp.on('Runtime.consoleAPICalled', (params) => {
      const text = (params?.args ?? [])
        .map((arg) => (typeof arg.value === 'string' ? arg.value : arg.description ?? ''))
        .join(' ')
        .slice(0, 500);
      if (text.length === 0) return;
      page.console.push({ at: Date.now(), level: String(params?.type ?? 'log'), text });
      if (page.console.length > 100) page.console.shift();
    });
  }

  async #refreshTitle(page) {
    try {
      // Read url and title together: a target created with a URL has already
      // navigated by the time the watcher attaches, so frameNavigated never
      // fires for it and the tab would keep showing "about:blank".
      const result = await page.cdp.call('Runtime.evaluate', {
        expression: 'JSON.stringify({ url: location.href, title: document.title })',
        returnByValue: true,
      });
      const value = JSON.parse(typeof result?.result?.value === 'string' ? result.result.value : '{}');
      let changed = false;
      if (typeof value.url === 'string' && value.url.length > 0 && page.url !== value.url) {
        page.url = value.url;
        page.refs.clear();
        changed = true;
      }
      if (typeof value.title === 'string' && page.title !== value.title) {
        page.title = value.title;
        changed = true;
      }
      if (changed) this.emitState();
    } catch {
      /* a page without a title is not an error */
    }
  }

  async switchTo(pageId) {
    const next = this.pages.get(pageId);
    if (next === undefined) return false;
    const previous = this.active();
    if (previous !== null && previous.id !== pageId) {
      await previous.cdp.call('Page.stopScreencast').catch(() => {});
    }
    this.activeId = pageId;
    await next.cdp
      .call('Page.startScreencast', {
        format: 'jpeg',
        quality: this.quality,
        maxWidth: this.width,
        maxHeight: this.height,
      })
      .catch(() => {});
    await this.#refreshTitle(next);
    this.emitState();
    return true;
  }

  async closePage(pageId) {
    const page = this.pages.get(pageId);
    if (page === undefined) return false;
    page.cdp.close();
    this.pages.delete(pageId);
    try {
      await this.browserCdp?.call('Target.closeTarget', { targetId: pageId });
    } catch {
      /* the target may already be gone */
    }
    if (this.activeId === pageId) {
      const next = [...this.pages.keys()].at(-1);
      this.activeId = null;
      if (next !== undefined) await this.switchTo(next);
    }
    if (this.pages.size === 0) await this.newPage('about:blank');
    this.emitState();
    return true;
  }

  async navigate(url, options = {}) {
    await this.start();
    const page = options.newTab === true || this.active() === null ? await this.newPage(url) : this.active();
    if (page === null) throw new Error('browser is not running');
    if (options.newTab !== true) {
      await page.cdp.call('Page.navigate', { url });
      page.refs.clear();
      await new Promise((resolve) => setTimeout(resolve, 400));
      await this.#refreshTitle(page);
    }
    return { tabId: page.id, url: page.url, title: page.title };
  }

  async screenshot(pageArg) {
    await this.start();
    const page = pageArg === undefined ? this.active() : this.pages.get(pageArg);
    if (page === null || page === undefined) throw new Error('没有可截图的标签页');
    const result = await page.cdp.call('Page.captureScreenshot', { format: 'jpeg', quality: this.quality });
    return { tabId: page.id, url: page.url, title: page.title, data: String(result?.data ?? ''), mediaType: 'image/jpeg', width: this.width, height: this.height };
  }

  /** Run an expression in the active page (or a given one) and return its value. */
  async evaluate(expression, pageId) {
    await this.start();
    const page = pageId === undefined ? this.active() : this.pages.get(pageId);
    if (page === null || page === undefined) throw new Error('没有活动标签页');
    const result = await page.cdp.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result?.exceptionDetails !== undefined) throw new Error(String(result.exceptionDetails.text ?? 'page script failed'));
    return result?.result?.value;
  }

  /**
   * Tag actionable elements and return them with refs.
   *
   * The model gets labels and boxes, not raw HTML: a snapshot of a form is a
   * dozen lines it can act on, and `click e3` needs no CSS knowledge.
   */
  async snapshot(pageId, max = 160) {
    await this.start();
    const page = pageId === undefined ? this.active() : this.pages.get(pageId);
    if (page === null || page === undefined) throw new Error('没有活动标签页');
    const expression = `(() => {
      const MAX = ${Number(max) || 160};
      const items = [];
      const seen = new Set();
      let counter = 0;
      const labelOf = (el) => {
        const text = (el.innerText || '').trim();
        if (text.length > 0) return text.slice(0, 80);
        const value = typeof el.value === 'string' ? el.value : '';
        if (value.length > 0) return value.slice(0, 80);
        return (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('alt') || '').slice(0, 80);
      };
      const actionable = (el) => {
        const tag = el.tagName.toLowerCase();
        if (['a', 'button', 'input', 'select', 'textarea', 'summary'].includes(tag)) return true;
        const role = el.getAttribute('role');
        return role === 'button' || role === 'link' || role === 'checkbox' || role === 'tab' || role === 'menuitem';
      };
      const readable = (el) => ['h1', 'h2', 'h3', 'h4', 'p', 'li', 'label', 'td', 'th'].includes(el.tagName.toLowerCase());
      const walk = (el, depth) => {
        if (depth > 8 || items.length >= MAX) return;
        const box = el.getBoundingClientRect();
        const visible = box.width > 1 && box.height > 1 && el.offsetParent !== null;
        if (visible && (actionable(el) || readable(el))) {
          const label = labelOf(el);
          if (label.length > 0 || actionable(el)) {
            counter += 1;
            const ref = 'e' + counter;
            el.setAttribute('${REF_ATTR}', ref);
            items.push({
              ref,
              tag: el.tagName.toLowerCase(),
              role: el.getAttribute('role') || undefined,
              text: label,
              box: [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)],
            });
          }
        }
        for (const child of el.children) walk(child, depth + 1);
      };
      if (document.body !== null) walk(document.body, 0);
      return { url: location.href, title: document.title, scroll: [Math.round(scrollX), Math.round(scrollY)], size: [innerWidth, innerHeight], items };
    })()`;
    const result = await page.cdp.call('Runtime.evaluate', { expression, returnByValue: true });
    if (result?.exceptionDetails !== undefined) throw new Error('snapshot failed: ' + String(result.exceptionDetails.text));
    const value = result?.result?.value ?? { items: [] };
    page.refs.clear();
    for (const item of value.items ?? []) page.refs.set(item.ref, item.text);
    return value;
  }

  /** Resolve a ref or selector to a JS expression that finds the element. */
  #locator(args) {
    const ref = typeof args?.ref === 'string' && args.ref.length > 0 ? args.ref : null;
    const selector = typeof args?.selector === 'string' && args.selector.length > 0 ? args.selector : null;
    if (ref !== null) return `document.querySelector('[${REF_ATTR}="${ref.replace(/[^a-zA-Z0-9_-]/g, '')}"]')`;
    if (selector !== null) return `document.querySelector(${JSON.stringify(selector)})`;
    return null;
  }

  async click(args) {
    const locator = this.#locator(args);
    if (locator === null) throw new Error('click needs a ref or a selector');
    const outcome = await this.evaluate(
      `(() => { const el = ${locator}; if (el === null) return null; el.scrollIntoView({ block: 'center' }); el.click(); return (el.innerText || el.tagName).trim().slice(0, 60); })()`,
    );
    if (outcome === null) throw new Error('没有找到匹配的元素（ref 可能已过期，先重新 snapshot）');
    return outcome;
  }

  async type(args) {
    const locator = this.#locator(args);
    if (locator === null) throw new Error('type needs a ref or a selector');
    const text = String(args?.text ?? '');
    const outcome = await this.evaluate(
      `(() => {
        const el = ${locator};
        if (el === null) return false;
        el.scrollIntoView({ block: 'center' });
        el.focus();
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value');
        if (setter !== undefined && setter.set !== undefined) setter.set.call(el, ${JSON.stringify(text)});
        else el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    if (outcome !== true) throw new Error('没有找到匹配的输入框（ref 可能已过期，先重新 snapshot）');
  }

  /**
   * Forward one takeover message from the window to the active page.
   *
   * A person watching the pip can type and click in it; those events arrive as
   * page CSS coordinates and become real CDP input, so the page behaves as if a
   * human were in front of it (focus, shortcuts and text insertion included).
   */
  /**
   * Push frames while a person is watching in takeover mode.
   *
   * A screencast only emits on change, so a static form looks frozen. While the
   * window is in takeover the client asks for this pump and gets a fresh
   * screenshot at a steady rate; stopping is immediate.
   */
  /** The active page's layout viewport in CSS pixels. */
  async viewportSize() {
    const page = this.active();
    if (page === null) return { width: 1280, height: 800 };
    try {
      const result = await page.cdp.call('Runtime.evaluate', {
        expression: 'JSON.stringify([innerWidth, innerHeight])',
        returnByValue: true,
      });
      const parsed = JSON.parse(String(result?.result?.value ?? '[]'));
      const width = Number(parsed[0]);
      const height = Number(parsed[1]);
      if (width > 0 && height > 0) return { width, height };
    } catch {
      /* fall through to the frame default */
    }
    return { width: this.width, height: this.height };
  }

  startLive(intervalMs = 300) {
    this.stopLive();
    this.liveTimer = setInterval(() => {
      const page = this.active();
      if (page === null || this.process === null) return;
      this.screenshot()
        .then((shot) => {
          if (this.liveTimer === null) return;
          this.emitFrame({
            tabId: shot.tabId,
            seq: Date.now(),
            data: shot.data,
            width: shot.width,
            height: shot.height,
          });
        })
        .catch(() => {});
    }, Math.max(120, Number(intervalMs) || 300));
  }

  stopLive() {
    if (this.liveTimer !== null && this.liveTimer !== undefined) {
      clearInterval(this.liveTimer);
    }
    this.liveTimer = null;
  }

  async input(message) {
    const page = this.active();
    if (page === null || message === null || typeof message !== 'object') return;
    const kind = message.kind;
    // A fraction is resolved against the page's own viewport: the picture size on
    // the client and the CDP viewport can differ by DPI or zoom.
    if (Number.isFinite(message.fx) && Number.isFinite(message.fy)) {
      const viewport = await this.viewportSize();
      message = {
        ...message,
        x: Math.round(message.fx * viewport.width),
        y: Math.round(message.fy * viewport.height),
      };
    }
    try {
      fs.appendFileSync(
        path.join(os.tmpdir(), 'ai-work-pip-input.log'),
        new Date().toISOString() + ' ' + JSON.stringify({ kind: message.kind, x: message.x, y: message.y, key: message.key, text: message.text }) + '\n',
      );
    } catch {
      /* logging must never break input */
    }
    const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
    if (kind === 'pointer') {
      const type = message.type === 'mousePressed' ? 'mousePressed' : message.type === 'mouseReleased' ? 'mouseReleased' : 'mouseMoved';
      await page.cdp.call('Input.dispatchMouseEvent', {
        type,
        x: number(message.x),
        y: number(message.y),
        button: 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount: type === 'mouseMoved' ? 0 : 1,
      });
      return;
    }
    if (kind === 'scroll') {
      await page.cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: number(message.x),
        y: number(message.y),
        deltaX: 0,
        deltaY: number(message.deltaY),
      });
      return;
    }
    if (kind === 'text') {
      const text = String(message.text ?? '');
      if (text.length > 0) await page.cdp.call('Input.insertText', { text });
      return;
    }
    if (kind === 'key') {
      const key = String(message.key ?? '');
      if (key.length === 0) return;
      const bits = (message.alt ? 1 : 0) | (message.ctrl ? 2 : 0) | (message.meta ? 4 : 0) | (message.shift ? 8 : 0);
      const text = typeof message.text === 'string' && message.text.length > 0 ? message.text : undefined;
      const code = typeof message.code === 'string' && message.code.length > 0 ? message.code : key.length === 1 ? 'Key' + key.toUpperCase() : key;
      const virtualKey = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
      if (text !== undefined && bits === 0) {
        // Plain characters insert as text; shortcut and control keys stay events.
        await page.cdp.call('Input.insertText', { text });
        return;
      }
      await page.cdp.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey, modifiers: bits });
      await page.cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey, modifiers: bits });
    }
  }

  async press(key, modifiers = {}) {
    const named = {
      Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, Insert: 45, Home: 36, End: 35,
      PageUp: 33, PageDown: 34, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Space: 32,
    };
    const functionKey = /^F([1-9]|1[0-2])$/.exec(key);
    const code = named[key] ?? (functionKey === null ? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined) : 111 + Number(functionKey[1]));
    if (code === undefined) throw new Error('不支持的按键: ' + key + '（支持 Enter/Tab/Escape/Backspace/Delete/Insert/Home/End/PageUp/PageDown/方向键/Space/F1-F12/单个字符）');
    const bits = (modifiers.alt ? 1 : 0) | (modifiers.ctrl ? 2 : 0) | (modifiers.meta ? 4 : 0) | (modifiers.shift ? 8 : 0);
    const page = this.active();
    if (page === null) throw new Error('没有活动标签页');
    const base = { key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers: bits };
    const text = key.length === 1 && bits === 0 ? key : undefined;
    await page.cdp.call('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text });
    await page.cdp.call('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
  }

  async scroll(deltaY) {
    await this.evaluate(`window.scrollBy(0, ${Number(deltaY) || 0})`);
  }

  consoleOf(pageId) {
    const page = pageId === undefined ? this.active() : this.pages.get(pageId);
    return page === null || page === undefined ? { console: [], errors: [], network: [] } : { console: page.console, errors: page.errors, network: page.network };
  }

  async close() {
    this.stopLive();
    for (const page of this.pages.values()) page.cdp.close();
    this.pages.clear();
    this.activeId = null;
    try {
      this.browserCdp?.close();
    } catch {
      /* already gone */
    }
    const child = this.process;
    this.process = null;
    if (child !== null) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
    if (this.userDataDir !== null) {
      const dir = this.userDataDir;
      this.userDataDir = null;
      setTimeout(() => {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          /* a locked profile is the OS's problem */
        }
      }, 1500);
    }
    this.emitState();
  }
}
