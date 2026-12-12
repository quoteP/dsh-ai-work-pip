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

import { randomUUID } from 'node:crypto';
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

/** Per-user home for state that must survive a host restart (never shared temp). */
function profileHome() {
  const home =
    typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
      ? process.env.DSH_HOME
      : path.join(os.homedir(), '.dsh');
  return path.join(home, 'ai-work-pip');
}

function readPidRecord(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'dsh.pid'), 'utf8').trim();
    const parsed = raw.startsWith('{') ? JSON.parse(raw) : { chrome: Number(raw) };
    return parsed !== null && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Turn a requested rect into the integer bounds `Browser.setWindowBounds` wants.
 *
 * Values are OS window coordinates in DIP (frame included). Callers send plain
 * JSON numbers; anything non-finite, or smaller than a pixel, is a caller bug
 * and fails instead of being guessed at.
 */
function windowRect(args) {
  const integer = (value) => {
    const parsed = typeof value === 'string' && value.trim().length > 0 ? Number(value) : value;
    return typeof parsed === 'number' && Number.isFinite(parsed) ? Math.round(parsed) : null;
  };
  const left = integer(args?.x);
  const top = integer(args?.y);
  const width = integer(args?.width);
  const height = integer(args?.height);
  if (left === null || top === null || width === null || height === null) return null;
  if (width < 1 || height < 1) return null;
  return { left, top, width, height };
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
const REF_ATTR = 'data-pip-ref';

export class Browser {
  constructor(options = {}) {
    this.launchWidth = options.width ?? 1280;
    this.launchHeight = options.height ?? 800;
    // width/height track the live viewport; the launch size stays fixed so a
    // restart after a resize still opens the configured window.
    this.width = this.launchWidth;
    this.height = this.launchHeight;
    this.quality = options.quality ?? 72;
    this.headless = options.headless !== false;
    // Distinguishes our own stale lock (same host, same Browser) from another
    // running Browser in this process.
    this.claimId = randomUUID();
    // When true the profile becomes a fixed per-user directory that survives
    // restarts, so cookies and logins borrowed through the visible window are
    // not lost the next time the host starts. Default false keeps today's path.
    this.keepProfile = options.keepProfile === true;
    this.profileDir = this.keepProfile
      ? typeof options.profileDir === 'string' && options.profileDir.length > 0
        ? options.profileDir
        : path.join(profileHome(), 'profile')
      : null;
    this.profileLockDir = null;
    this.chromePath = typeof options.chromePath === 'string' ? options.chromePath : '';
    this.log = options.log ?? (() => {});
    this.process = null;
    this.userDataDir = null;
    this.browserCdp = null;
    this.windowId = null;
    this.chromeVersion = null;
    this.startedAt = null;
    this.pages = new Map();
    this.activeId = null;
    this.seq = 0;
    this.frameListeners = new Set();
    this.lastFrameAt = 0;
    this.screencastTimer = null;
    this.stateListeners = new Set();
    this.starting = null;
    this.exited = false;
  }

  /** Restart the active page's screencast after anything that can kill it. */
  async #restartScreencast(page) {
    if (page === undefined || page === null) return false;
    try {
      await page.cdp.call('Page.stopScreencast').catch(() => {});
      await page.cdp.call('Page.startScreencast', {
        format: 'jpeg',
        quality: this.quality,
        maxWidth: this.width,
        maxHeight: this.height,
      });
      return true;
    } catch {
      return false;
    }
  }

  /** One monotonic counter for every frame, whichever path produced it. */
  nextFrameSeq() {
    this.seq += 1;
    return this.seq;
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
      canFocusWindow: !this.headless && this.process !== null,
      mode: 'cdp',
    };
  }

  /**
   * Heal a silently dead screencast.
   *
   * Chrome stops pushing frames after a navigation, a crashed renderer, or a
   * screencast session it decided to retire; nothing tells us. With listeners
   * attached and no frame for 15s, restart it — a quiet page just stays quiet,
   * but a live one starts moving again.
   */
  #startScreencastWatchdog() {
    if (this.screencastTimer !== null) return;
    this.screencastTimer = setInterval(() => {
      if (this.frameListeners.size === 0) return;
      const page = this.active();
      if (page === null) return;
      if (Date.now() - this.lastFrameAt < 15000) return;
      this.lastFrameAt = Date.now();
      void this.#restartScreencast(page);
      this.log('screencast watchdog restarted ' + page.id);
    }, 10000);
    if (typeof this.screencastTimer.unref === 'function') this.screencastTimer.unref();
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
   * A profile the caller asked to keep is never deleted, only cleaned of its
   * orphan process so the next launch can reuse the same directory.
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
      // With keepProfile the profile is where logins survive a restart: clean
      // any orphan process still holding it, but never remove the directory.
      const kept = dir === this.profileDir;
      const record = readPidRecord(dir);
      if (record === null) continue;
      const hostPid = Number(record?.host ?? 0);
      if (Number.isInteger(hostPid) && hostPid > 0 && isAlive(hostPid)) {
        // A running host still owns this browser: never touch it.
        continue;
      }
      const chromePid = Number(record?.chrome ?? 0);
      if (Number.isInteger(chromePid) && chromePid > 0 && isAlive(chromePid)) {
        // Only kill a process that still names our profile: pids are reused.
        const cmdline = this.#processCommandLine(chromePid);
        if (cmdline.toLowerCase().includes('ai-work-pip')) {
          try {
            spawnSync('taskkill', ['/PID', String(chromePid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
            this.log('killed orphan browser ' + chromePid);
          } catch {
            /* permission or race: leave it */
          }
        }
      }
      if (kept) {
        this.log('kept profile ' + dir);
        continue;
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
    // keepProfile reuses a per-user directory so cookies survive a restart; the
    // default path stays a fresh mkdtemp dir that close() deletes. A profile a
    // live host already owns is never fought over: this host gets a fallback.
    const userDataDir = this.keepProfile ? this.#claimProfileDir() : fs.mkdtempSync(path.join(os.tmpdir(), 'ai-work-pip-'));
    this.userDataDir = userDataDir;
    this.exited = false;
    this.log(`launching ${binary} on port ${port}`);
    const child = spawn(binary, launchArgs(port, userDataDir, this.launchWidth, this.launchHeight, this.headless), {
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

    try {
      const version = await this.#waitForVersion(port);
      this.port = port;
      // Kept for the /health endpoint: which build is running, and since when.
      this.chromeVersion = typeof version.Browser === 'string' ? version.Browser : null;
      this.startedAt = Date.now();
      this.browserCdp = await new Cdp(version.webSocketDebuggerUrl).connect();
      this.#startScreencastWatchdog();
      // Chrome usually opens one page by itself; adopt it, or create one when
      // the profile came up empty. Creating unconditionally would leave two tabs.
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const existing = list.find((item) => item.type === 'page');
      if (existing !== undefined) await this.#attachPage(existing);
      else await this.newPage('about:blank');
      return this;
    } catch (error) {
      // A launch that never became usable must not keep a child or the profile
      // lock: stop it exactly like a normal close, then surface the error.
      await this.close();
      throw error;
    }
  }

  /**
   * Claim the persistent profile, or a per-host fallback when a live owner has
   * it. The lock is created with O_EXCL so two hosts starting together cannot
   * both believe they own it, and a fallback never writes into (or clears) the
   * owner's marker files.
   */
  #claimProfileDir() {
    const base = this.profileDir;
    fs.mkdirSync(base, { recursive: true });
    // A marker from a host that predates the lock file is still authoritative.
    const legacy = readPidRecord(base);
    const legacyOwner = Number(legacy?.host ?? 0);
    if (Number.isInteger(legacyOwner) && legacyOwner > 0 && legacyOwner !== process.pid && isAlive(legacyOwner)) {
      return this.#fallbackProfileDir(base, 'held by live host ' + legacyOwner);
    }
    if (this.#claimLock(base) === 'claimed') {
      this.#reclaimOrphanChrome(base);
      this.profileLockDir = base;
      return base;
    }
    return this.#fallbackProfileDir(base, 'already claimed by another host');
  }

  #fallbackProfileDir(base, reason) {
    const fallback = base + '.host-' + process.pid;
    if (this.#claimLock(fallback) === 'claimed') {
      this.#reclaimOrphanChrome(fallback);
      this.profileLockDir = fallback;
      this.log('profile ' + base + ' is ' + reason + '; using ' + fallback);
      return fallback;
    }
    const unique = fallback + '-' + this.claimId.slice(0, 8);
    fs.mkdirSync(unique, { recursive: true });
    this.profileLockDir = unique;
    this.log('profile ' + base + ' is ' + reason + '; using temporary ' + unique);
    return unique;
  }

  /** Atomically take the profile lock; 'busy' means a live foreign owner. */
  #claimLock(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const lockPath = path.join(dir, 'dsh.profile.lock');
    const write = () => {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify({ host: process.pid, instance: this.claimId, at: Date.now() }));
      } finally {
        fs.closeSync(fd);
      }
    };
    try {
      write();
      return 'claimed';
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    let record = null;
    try {
      record = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    } catch {
      record = null;
    }
    const owner = Number(record?.host ?? 0);
    const live = Number.isInteger(owner) && owner > 0 && isAlive(owner);
    const ours = owner === process.pid && record?.instance === this.claimId;
    if (live && !ours) return 'busy';
    // A stale lock (dead host, or our own failed start) can be taken over.
    try {
      fs.rmSync(lockPath, { force: true });
      write();
      return 'claimed';
    } catch {
      return 'busy';
    }
  }

  /** Remove the lock only when this Browser wrote it. */
  #releaseProfile(dir) {
    const lockPath = path.join(dir, 'dsh.profile.lock');
    try {
      const record = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (Number(record?.host) === process.pid && record?.instance === this.claimId) {
        fs.rmSync(lockPath, { force: true });
      }
    } catch {
      /* no lock, or not ours */
    }
  }

  /** Kill a Chrome left behind by a dead host, but only if it names our profile. */
  #reclaimOrphanChrome(dir) {
    const record = readPidRecord(dir);
    const chromePid = Number(record?.chrome ?? 0);
    if (!Number.isInteger(chromePid) || chromePid <= 0 || !isAlive(chromePid)) return;
    const cmdline = this.#processCommandLine(chromePid).toLowerCase();
    if (!cmdline.includes(dir.toLowerCase())) return;
    try {
      spawnSync('taskkill', ['/PID', String(chromePid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
      this.log('killed orphan browser ' + chromePid);
    } catch {
      /* permission or race: leave it */
    }
  }

  #processCommandLine(pid) {
    try {
      const probe = spawnSync(
        'powershell',
        ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`],
        { encoding: 'utf8', timeout: 5000 },
      );
      return String(probe.stdout ?? '');
    } catch {
      return '';
    }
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
    // Headless pins the layout viewport to the configured size: there is no
    // window whose inner area could define it, and the PiP frame relies on a
    // stable picture. Headful deliberately leaves the viewport alone so resizing
    // the borrowed window changes it and screenshot/frame report real sizes.
    if (this.headless) {
      try {
        await cdp.call('Emulation.setDeviceMetricsOverride', {
          width: this.launchWidth,
          height: this.launchHeight,
          deviceScaleFactor: 1,
          mobile: false,
        });
        this.width = this.launchWidth;
        this.height = this.launchHeight;
      } catch {
        /* an older browser may refuse; frames then keep the window size */
      }
    }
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
      this.lastFrameAt = Date.now();
      if (params === undefined) return;
      page.cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
      // The metadata is the viewport at capture time: use it so the reported
      // size stays real after a window resize, never the configured launch size.
      const width = Math.round(Number(params.metadata?.deviceWidth ?? 0));
      const height = Math.round(Number(params.metadata?.deviceHeight ?? 0));
      if (width > 0 && height > 0) {
        this.width = width;
        this.height = height;
      }
      if (page.id !== this.activeId) return;
      this.seq = this.nextFrameSeq();
      this.emitFrame({
        tabId: page.id,
        seq: this.seq,
        data: String(params.data ?? ''),
        width: width > 0 ? width : this.width,
        height: height > 0 ? height : this.height,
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

  /** CSS viewport of a page, or null when the browser cannot answer. */
  async #viewportSize(page) {
    try {
      const metrics = await page.cdp.call('Page.getLayoutMetrics');
      const viewport = metrics?.cssVisualViewport ?? metrics?.cssLayoutViewport;
      const width = Math.round(Number(viewport?.clientWidth ?? 0));
      const height = Math.round(Number(viewport?.clientHeight ?? 0));
      if (width > 0 && height > 0) return { width, height };
    } catch {
      /* older browser: fall back to the last known size */
    }
    return null;
  }

  /** Track the real viewport (headful windows resize without an override). */
  async #measureViewport(page) {
    const size = await this.#viewportSize(page);
    if (size === null) return false;
    this.width = size.width;
    this.height = size.height;
    return true;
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
    // Headful windows may have been resized: read the real viewport first so
    // the screencast cap (and the reported frame size) follows the window.
    await this.#measureViewport(next);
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

  /**
   * Move and resize the visible Chromium window.
   *
   * The window id is looked up per call because Chrome may recreate it (and a
   * page can live in a popup window). Headless Chromium has no visible window:
   * the browser-level commands can still succeed against a virtual window, so
   * that case always reports `{ok:false, reason:'headless'}` (with the virtual
   * rect when it was readable) instead of pretending success. A headful failure
   * is a real bug and propagates.
   */
  async windowBounds(args = {}) {
    // Validate before starting: a bad request must not launch or show a browser.
    const bounds = windowRect(args);
    if (bounds === null) throw new Error('windowBounds 需要 x / y / width / height（数值，宽高为正）');
    await this.start();
    const page = this.active();
    if (page === null) throw new Error('没有活动标签页');
    try {
      const target = await this.browserCdp.call('Browser.getWindowForTarget', { targetId: page.id });
      const windowId = Number(target?.windowId);
      if (!Number.isInteger(windowId) || windowId <= 0) throw new Error('Browser.getWindowForTarget 没有返回 windowId');
      // Restore a maximized/minimized/fullscreen window first: geometry is
      // ignored while the window is in one of those states. Then place it.
      await this.browserCdp.call('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await this.browserCdp.call('Browser.setWindowBounds', { windowId, bounds });
      this.windowId = windowId;
      // Read the rect back where the browser supports it: the OS window manager
      // may clamp to the screen and the caller deserves the real values.
      let actual = bounds;
      try {
        const current = await this.browserCdp.call('Browser.getWindowBounds', { windowId });
        if (current?.bounds !== undefined) actual = current.bounds;
      } catch {
        /* readback is best effort; the window still moved */
      }
      if (this.headless) {
        // New headless exposes a virtual window: the commands succeed, but
        // nothing appears on screen, so this is not a borrowed window.
        return {
          ok: false,
          reason: 'headless',
          message: 'headless 模式下没有可见窗口（仅虚拟窗口）',
          windowId,
          bounds: actual,
          requested: bounds,
          headless: true,
        };
      }
      // Let the layout settle, then report the viewport the window now has and
      // restart the screencast so new frames use the new size as their cap.
      await new Promise((resolve) => setTimeout(resolve, 120));
      const viewport = (await this.#viewportSize(page)) ?? { width: this.width, height: this.height };
      this.width = viewport.width;
      this.height = viewport.height;
      await page.cdp.call('Page.stopScreencast').catch(() => {});
      await page.cdp
        .call('Page.startScreencast', { format: 'jpeg', quality: this.quality, maxWidth: this.width, maxHeight: this.height })
        .catch(() => {});
      return { ok: true, windowId, bounds: actual, requested: bounds, viewport, headless: false };
    } catch (error) {
      if (this.headless) return { ok: false, reason: 'headless', message: String(error?.message ?? error) };
      throw error;
    }
  }

  /**
   * Bring the active page, and the OS window that hosts it, to the front.
   *
   * Page.bringToFront is the CDP-level focus command. Headless has no visible
   * window to raise, so it reports ok:false with reason headless instead of
   * pretending the window was focused.
   */
  async focusWindow() {
    await this.start();
    const page = this.active();
    if (page === null) throw new Error('没有活动标签页');
    if (this.headless) {
      // Nothing visible can be focused; the structured reason lets HTTP and WS
      // callers gate on state().canFocusWindow instead of guessing.
      return { ok: false, reason: 'headless', message: 'headless 模式下没有可见窗口', tabId: page.id, headless: true };
    }
    await page.cdp.call('Page.bringToFront');
    return { ok: true, tabId: page.id, headless: false };
  }

  /**
   * Resolve a point on the picture to the element under it and its ref.
   *
   * A person picks what the agent should act on; the picture only gives a
   * fraction, so the point is resolved against the page viewport and then hit
   * tested in the DOM. Elements outside the last snapshot's set are tagged by
   * running one first, otherwise a pick on an unmarked node could not be named.
   */
  async pickAt(fx, fy) {
    await this.start();
    const page = this.active();
    if (page === null) throw new Error('没有活动标签页');
    const viewport = (await this.#viewportSize(page)) ?? { width: this.width, height: this.height };
    const x = Math.round(Math.min(Math.max(Number(fx) || 0, 0), 1) * viewport.width);
    const y = Math.round(Math.min(Math.max(Number(fy) || 0, 0), 1) * viewport.height);
    const marked = await this.evaluate('document.querySelectorAll("[' + REF_ATTR + ']").length > 0');
    if (marked !== true) await this.snapshot();
    const value = await this.evaluate(`(() => {
      const hit = document.elementFromPoint(${x}, ${y});
      if (hit === null) return null;
      const INTERACTIVE_TAGS = ['a', 'button', 'input', 'select', 'textarea', 'summary', 'label'];
      const INTERACTIVE_ROLES = ['button', 'link', 'checkbox', 'tab', 'menuitem', 'option', 'switch', 'radio'];
      const interactive = (el) => {
        if (el === null) return false;
        if (INTERACTIVE_TAGS.includes(el.tagName.toLowerCase())) return true;
        return INTERACTIVE_ROLES.includes(el.getAttribute('role') || '');
      };
      const refOf = (el) => (el === null ? null : el.getAttribute('${REF_ATTR}'));
      const describe = (el) => {
        const box = el.getBoundingClientRect();
        const text = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 60);
        return {
          ref: refOf(el),
          tag: el.tagName.toLowerCase(),
          text,
          box: [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)],
        };
      };
      // A person aims at what they see; a heading or a table cell is visible but
      // useless to click. Prefer the interactive element they meant: the hit
      // itself, then its ancestors, then the first interactive descendant.
      const marked = hit.closest('[' + '${REF_ATTR}' + ']');
      let target = null;
      let adjusted = false;
      // 1) the interactive ancestor (or the hit itself) is what was meant.
      for (let node = hit; node !== null; node = node.parentElement) {
        if (interactive(node) && refOf(node) !== null) {
          target = node;
          adjusted = node !== hit;
          break;
        }
      }
      // 2) otherwise the nearest container's single control: clicking the grey
      //    area of a card should hand over the one field inside it. With several
      //    controls around the point the intent is ambiguous, so nothing is
      //    swapped — a click on a heading must not silently become a random button.
      const CONTROLS = 'a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=checkbox],[role=tab]';
      if (target === null && hit.parentElement !== null && hit.parentElement !== document.body) {
        const inner = [...hit.parentElement.querySelectorAll(CONTROLS)].filter((el) => {
          if (refOf(el) === null) return false;
          const box = el.getBoundingClientRect();
          return box.width > 1 && box.height > 1;
        });
        if (inner.length === 1) {
          target = inner[0];
          adjusted = true;
        }
      }
      if (target !== null) {
        return { ...describe(target), adjusted, interactive: true };
      }
      // Nothing clickable around the point: say so instead of handing the agent
      // a heading it can only stare at.
      const fallback = marked === null ? hit : marked;
      return { ...describe(fallback), adjusted: false, interactive: false };
    })()`);
    if (value === null) return { ok: false, reason: 'empty', message: '该位置没有元素', x, y };
    if (value.interactive !== true) {
      return {
        ok: false,
        reason: 'not-interactive',
        message: '这里没有可操作的元素（只是文字或留白）；请点按钮、输入框或链接',
        ...value,
        x,
        y,
      };
    }
    if (value.ref === null) {
      return {
        ok: false,
        reason: 'no-ref',
        message: '该元素不在快照里（可能是普通文本或不可见区域）',
        ...value,
        x,
        y,
      };
    }
    return { ok: true, ...value, x, y };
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
    await this.#restartScreencast(page);
    return { tabId: page.id, url: page.url, title: page.title };
  }

  async screenshot(pageArg) {
    await this.start();
    const page = pageArg === undefined ? this.active() : this.pages.get(pageArg);
    if (page === null || page === undefined) throw new Error('没有可截图的标签页');
    const result = await page.cdp.call('Page.captureScreenshot', { format: 'jpeg', quality: this.quality });
    // Report the real viewport, not the configured launch size: a borrowed
    // headful window can be any size after windowBounds().
    const size = await this.#viewportSize(page);
    return {
      tabId: page.id,
      url: page.url,
      title: page.title,
      data: String(result?.data ?? ''),
      mediaType: 'image/jpeg',
      width: size?.width ?? this.width,
      height: size?.height ?? this.height,
    };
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
   * dozen lines it can act on, and `click e3…` needs no CSS knowledge.
   *
   * A ref is derived from the element's id/name/structural path, so the same
   * node keeps its ref across snapshots (a human pick stays valid); a navigation
   * or a large DOM change is what retires it.
   */
  async snapshot(pageId, max = 160) {
    await this.start();
    const page = pageId === undefined ? this.active() : this.pages.get(pageId);
    if (page === null || page === undefined) throw new Error('没有活动标签页');
    const expression = `(() => {
      const MAX = ${Number(max) || 160};
      const items = [];
      const used = new Set();
      /** FNV-1a: short, deterministic, no dependency. */
      // A page salt keeps refs from surviving a navigation: without it two pages
      // whose markup differs only in text gave the same ref, and a stale ref
      // clicked into an unrelated element.
      const salt = typeof performance === 'object' && performance.timeOrigin ? String(performance.timeOrigin) : '';
      const hash = (text) => {
        let h = 0x811c9dc5;
        for (let i = 0; i < text.length; i += 1) {
          h ^= text.charCodeAt(i);
          h = Math.imul(h, 0x01000193) >>> 0;
        }
        return h.toString(16).padStart(8, '0');
      };
      /**
       * A key that survives the next snapshot.
       *
       * The old counter renumbered every element on every call, so a ref a
       * person picked was silently rebound to another element afterwards. The
       * id/name/structural path below names the same node the same way twice.
       */
      const stableKey = (el) => {
        if (typeof el.id === 'string' && el.id.length > 0) return 'id:' + el.id;
        const name = el.getAttribute('name');
        if (typeof name === 'string' && name.length > 0) return 'name:' + name + '|' + (el.getAttribute('type') || '');
        const parts = [];
        let node = el;
        while (node !== null && node !== document.body && parts.length < 10) {
          const parent = node.parentElement;
          if (parent === null) break;
          let index = 0;
          for (const child of parent.children) {
            if (child === node) break;
            if (child.tagName === node.tagName) index += 1;
          }
          parts.unshift(node.tagName.toLowerCase() + ':' + index);
          node = parent;
        }
        return 'p:' + parts.join('/');
      };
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
      const readable = (el) => ['h1', 'h2', 'h3', 'h4', 'h5', 'p', 'li', 'label', 'td', 'th'].includes(el.tagName.toLowerCase());
      const walk = (el, depth) => {
        if (depth > 8 || items.length >= MAX) return;
        const box = el.getBoundingClientRect();
        const visible = box.width > 1 && box.height > 1 && el.offsetParent !== null;
        if (visible && (actionable(el) || readable(el))) {
          const label = labelOf(el);
          if (label.length > 0 || actionable(el)) {
            let ref = 'e' + hash(salt + '|' + stableKey(el));
            // Two nodes can hash alike (or share an id/name); keep both addressable.
            for (let n = 2; used.has(ref); n += 1) ref = 'e' + hash(salt + '|' + stableKey(el)) + '-' + n;
            used.add(ref);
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
    const child = this.process;
    this.process = null;
    // Ask Chromium to close itself first: a graceful shutdown flushes cookies
    // and localStorage before the profile is reused. Only fall back to a hard
    // kill when the protocol close is refused or too slow.
    await this.#closeBrowserCdp();
    const exited = child === null ? true : await this.#waitForExit(child, 3000);
    if (!exited && child !== null) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      await this.#waitForExit(child, 1500);
    }
    for (const page of this.pages.values()) page.cdp.close();
    this.pages.clear();
    this.activeId = null;
    try {
      this.browserCdp?.close();
    } catch {
      /* already gone */
    }
    this.browserCdp = null;
    this.windowId = null;
    this.startedAt = null;
    this.chromeVersion = null;
    if (this.screencastTimer !== null) {
      clearInterval(this.screencastTimer);
      this.screencastTimer = null;
    }
    if (this.userDataDir !== null) {
      const dir = this.userDataDir;
      this.userDataDir = null;
      if (this.keepProfile) {
        // Login state lives in this profile: keep the directory, but release
        // our lock and pid record so the next run can reuse it. A crash leaves
        // both behind, and the next claim only takes them over after proving
        // the recorded host is gone.
        this.#releaseProfile(dir);
        try {
          fs.rmSync(path.join(dir, 'dsh.pid'), { force: true });
        } catch {
          /* the record is best effort */
        }
        this.log('kept profile ' + dir);
      } else {
        setTimeout(() => {
          try {
            fs.rmSync(dir, { recursive: true, force: true });
          } catch {
            /* a locked profile is the OS's problem */
          }
        }, 1500);
      }
    }
    this.emitState();
  }

  /** Gracefully close Chromium over CDP, bounded so unload cannot hang. */
  async #closeBrowserCdp(timeoutMs = 1500) {
    if (this.browserCdp === null) return;
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.browserCdp.call('Browser.close').then(done, done);
    });
  }

  #waitForExit(child, timeoutMs) {
    if (child === null) return Promise.resolve(true);
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      child.once('exit', () => done(true));
    });
  }
}
