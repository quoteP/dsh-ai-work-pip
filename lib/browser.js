/**
 * A private Chromium owned by this plugin.
 *
 * Why it exists: the picture-in-picture window used to borrow the browser that
 * another plugin hosts. When that plugin is absent there is no live picture at
 * all, so this module gives the window its own browser: one headful Chromium on
 * a throwaway profile, driven over CDP, streamed with `Page.startScreencast`.
 *
 * Deliberately not shared: an already-running Chrome ignores
 * `--remote-debugging-port`, so attaching to the user's browser would silently
 * do nothing. A private profile and an OS-assigned port make every start
 * independent and disposable.
 *
 * No DSH imports here, so the whole controller can be exercised from a script.
 *
 * @module dsh-ai-work-pip/browser
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/** Candidate executables, most specific first. */
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

/** The switches every launch shares. */
function launchArgs(port, userDataDir, width, height) {
  return [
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
    'about:blank',
  ];
}

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* a blocked path is simply not this candidate */
    }
  }
  return null;
}

/** Ask the OS for a free port; the browser needs it before it starts. */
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

/** A minimal CDP client over the WebSocket the browser publishes. */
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
            /* a subscriber's bug must not kill the stream */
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
      this.handlers.set(
        method,
        current.filter((entry) => entry !== handler),
      );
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

/** One private browser: process, page session, screencast and state. */
export class Browser {
  constructor(options = {}) {
    this.width = options.width ?? 1280;
    this.height = options.height ?? 800;
    this.quality = options.quality ?? 72;
    this.log = options.log ?? (() => {});
    this.process = null;
    this.userDataDir = null;
    this.browserCdp = null;
    this.pageCdp = null;
    this.pageId = null;
    this.tabs = new Map();
    this.activeTabId = null;
    this.seq = 0;
    this.frameListeners = new Set();
    this.stateListeners = new Set();
    this.starting = null;
  }

  state() {
    const tabs = [...this.tabs.values()].map((tab) => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
    }));
    return {
      tabs,
      activeTabId: this.activeTabId,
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

  async start() {
    if (this.process !== null) return this;
    if (this.browserCdp !== null || this.pageCdp !== null) {
      // A previous process exited; the CDP handles point at dead sockets.
      this.browserCdp = null;
      this.pageCdp = null;
      this.tabs.clear();
    }
    if (this.starting !== null) return this.starting;
    this.starting = this.#start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async #start() {
    const binary = findChrome();
    if (binary === null) throw new Error('没有找到 Chrome 或 Edge，无法启动自带浏览器');
    const port = await freePort();
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-work-pip-'));
    this.userDataDir = userDataDir;
    this.log(`launching ${binary} on port ${port}`);
    const child = spawn(binary, launchArgs(port, userDataDir, this.width, this.height), {
      stdio: 'ignore',
      windowsHide: false,
      detached: false,
    });
    this.process = child;
    child.on('exit', () => {
      this.exited = true;
      this.process = null;
      this.emitState();
    });

    const version = await this.#waitForVersion(port);
    this.browserCdp = await new Cdp(version.webSocketDebuggerUrl).connect();
    const target = await this.browserCdp.call('Target.createTarget', { url: 'about:blank' });
    this.pageId = target.targetId;
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((entry) => entry.id === this.pageId);
    if (page === undefined) throw new Error('created tab was not listed by the browser');
    this.pageCdp = await new Cdp(page.webSocketDebuggerUrl).connect();
    this.#watchPage();
    await this.pageCdp.call('Page.enable');
    await this.pageCdp.call('Runtime.enable');
    this.#setTab(page.id, 'about:blank', '');
    this.activeTabId = page.id;
    await this.startScreencast();
    this.emitState();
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

  #setTab(id, url, title) {
    const previous = this.tabs.get(id) ?? { id, url: '', title: '', loading: false };
    this.tabs.set(id, { ...previous, id, url, title, loading: false });
  }

  #watchPage() {
    this.pageCdp.on('Page.frameNavigated', (params) => {
      const frame = params?.frame;
      if (frame === undefined || frame.parentId !== undefined) return;
      this.#setTab(this.pageId, frame.url ?? '', this.tabs.get(this.pageId)?.title ?? '');
      this.emitState();
    });
    this.pageCdp.on('Page.loadEventFired', () => {
      void this.#refreshTitle();
    });
    this.pageCdp.on('Page.screencastFrame', (params) => {
      if (params === undefined) return;
      this.pageCdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
      this.seq += 1;
      this.emitFrame({
        tabId: this.pageId,
        seq: this.seq,
        data: String(params.data ?? ''),
        width: params.metadata?.deviceWidth ?? this.width,
        height: params.metadata?.deviceHeight ?? this.height,
      });
    });
  }

  async #refreshTitle() {
    try {
      const result = await this.pageCdp.call('Runtime.evaluate', { expression: 'document.title', returnByValue: true });
      const title = typeof result?.result?.value === 'string' ? result.result.value : '';
      const current = this.tabs.get(this.pageId);
      if (current !== undefined && current.title !== title) {
        this.tabs.set(this.pageId, { ...current, title });
        this.emitState();
      }
    } catch {
      /* a page without a title is not an error */
    }
  }

  async startScreencast() {
    if (this.pageCdp === null) return;
    await this.pageCdp.call('Page.startScreencast', {
      format: 'jpeg',
      quality: this.quality,
      maxWidth: this.width,
      maxHeight: this.height,
    });
  }

  async navigate(url) {
    await this.start();
    await this.pageCdp.call('Page.navigate', { url });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await this.#refreshTitle();
    const tab = this.tabs.get(this.pageId) ?? { url, title: '' };
    return { url: tab.url, title: tab.title };
  }

  async screenshot() {
    await this.start();
    const result = await this.pageCdp.call('Page.captureScreenshot', { format: 'jpeg', quality: this.quality });
    return `data:image/jpeg;base64,${String(result?.data ?? '')}`;
  }

  async evaluate(expression) {
    await this.start();
    const result = await this.pageCdp.call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result?.exceptionDetails !== undefined) {
      throw new Error(String(result.exceptionDetails.text ?? 'page script failed'));
    }
    return result?.result?.value;
  }

  async click(selector) {
    const found = await this.evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`,
    );
    return found === true;
  }

  async type(selector, text) {
    const found = await this.evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return false; el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
    );
    return found === true;
  }

  async press(key) {
    const code = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39 }[key] ?? 0;
    await this.start();
    await this.pageCdp.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await this.pageCdp.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
  }

  async scroll(deltaY) {
    await this.evaluate(`window.scrollBy(0, ${Number(deltaY) || 0})`);
  }

  async close() {
    try {
      this.browserCdp?.close();
      this.pageCdp?.close();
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
          /* a locked profile is the OS's problem, not the user's */
        }
      }, 1500);
    }
    this.emitState();
  }
}
