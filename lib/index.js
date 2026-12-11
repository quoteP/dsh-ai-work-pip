/**
 * Host half: a private Chromium plus the routes and tools that feed the window.
 *
 * The client half can borrow another plugin's browser when one is installed.
 * When none is, this half is what makes the window useful on its own: it owns
 * one headful Chromium, streams the active tab over a loopback WebSocket, and
 * gives the agent tools to navigate, snapshot (with refs), click, type, press,
 * scroll, manage tabs, and take a screenshot that is returned as a real image.
 *
 * Everything is loopback-only and lazily started: the browser boots on the first
 * state request or tool call and is killed when the plugin unloads.
 *
 * @module dsh-ai-work-pip
 */

import { WebSocketServer } from 'ws';
import { Browser } from './browser.js';
import { readConfig } from './config.js';

const STATE_PATH = '/api/ai-work-pip-browser/state';
const SOCKET_PATH = '/api/ai-work-pip-browser/socket';
const PROTOCOL = 1;

/** Services this host half needs before it can register anything. */
export const inject = ['webServer', 'tools'];

function isLoopback(req) {
  const address = req?.socket?.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function writeJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

/** Read a small JSON body from a loopback POST (the only routes that take one). */
function readJsonBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (settled) return;
      raw += chunk;
      if (raw.length > limit) {
        fail(httpError(413, 'request body is too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (raw.trim().length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch (error) {
        reject(httpError(400, 'invalid JSON body: ' + String(error)));
      }
    });
    req.on('error', fail);
  });
}

/** Lazily start one browser per host process and keep it for the session. */
class BrowserHost {
  constructor(ctx, config) {
    this.ctx = ctx;
    this.config = config;
    this.browser = null;
    this.starting = null;
    this.sinks = new Set();
    this.unsubscribers = [];
  }

  async ensure() {
    if (this.browser !== null) {
      if (this.browser.state().running) return this.browser;
      // The private Chromium can exit on its own (crash, user closing it); a
      // dead instance must be replaced instead of answering with stale tabs.
      await this.browser.close();
      this.browser = null;
    }
    if (this.starting !== null) return this.starting;
    this.starting = (async () => {
      const browser = new Browser({
        ...this.config,
        log: (message) => this.ctx.logger?.info?.('[ai-work-pip] ' + message),
      });
      try {
        await browser.start();
      } catch (error) {
        this.ctx.logger?.warn?.('[ai-work-pip] browser start failed: ' + String(error));
        this.starting = null;
        throw error;
      }
      this.browser = browser;
      this.unsubscribers.push(
        browser.onFrame((frame) => this.broadcast({ v: PROTOCOL, kind: 'frame', ...frame })),
        browser.onState((state) => this.broadcast({ v: PROTOCOL, kind: 'state', state })),
      );
      return browser;
    })().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /** One line the window can show as "what just happened". */
  announce(summary) {
    this.broadcast({ v: PROTOCOL, kind: 'action', summary, at: Date.now() });
  }

  broadcast(message) {
    const payload = JSON.stringify(message);
    for (const sink of [...this.sinks]) {
      try {
        sink(payload);
      } catch {
        this.sinks.delete(sink);
      }
    }
  }

  attach(sink) {
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  async close() {
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
    this.sinks.clear();
    const browser = this.browser;
    this.browser = null;
    if (browser !== null) await browser.close();
  }
}

const jsonRender = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }];

/** The tool definitions. */
function makeTools(host, ctx) {
  const tool = (name, description, parameters, execute, options = {}) => ({
    name,
    description,
    parameters,
    output: {
      schema: options.schema ?? {
        type: 'object',
        additionalProperties: false,
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
      render: options.render ?? jsonRender,
    },
    execute: async (args) => {
      try {
        const result = await execute(args ?? {});
        host.announce(`${name}: ${result?.summary ?? ''}`);
        return result;
      } catch (error) {
        host.announce(`${name}: ${String(error)}`);
        throw error;
      }
    },
  });

  const text = (value) => [{ type: 'text', text: value }];

  return [
    tool(
      'browser_navigate',
      '在插件自带的 Chromium 里打开一个 URL。默认复用当前标签页；new_tab 为 true 时新开一个标签页。返回标签页、标题与 URL。',
      {
        url: { type: 'string', required: true, description: '绝对 URL，支持 data: / file: / about:' },
        new_tab: { type: 'boolean', description: 'true 时新开标签页，默认复用当前页' },
      },
      async (args) => {
        const browser = await host.ensure();
        const result = await browser.navigate(String(args.url), { newTab: args.new_tab === true });
        return { tabId: result.tabId, url: result.url, title: result.title, summary: result.title || result.url };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            tabId: { type: 'string' },
            url: { type: 'string' },
            title: { type: 'string' },
            summary: { type: 'string' },
          },
          required: ['summary'],
        },
      },
    ),
    tool(
      'browser_snapshot',
      '把当前页面整理成带 ref 的清单：每行是 [ref] 标签 "文字" 位置，ref 形如 e3。先用它找元素，再用 browser_click/browser_type 的 ref 参数操作。ref 由元素的 id/name/结构路径推导，同一元素在多次 snapshot 之间保持稳定；页面跳转或 DOM 大改后才会失效。',
      {},
      async () => {
        const browser = await host.ensure();
        const snap = await browser.snapshot();
        return { url: snap.url, title: snap.title, items: snap.items, summary: snap.title || snap.url };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            url: { type: 'string' },
            title: { type: 'string' },
            items: { type: 'array', items: { type: 'object', additionalProperties: true } },
            summary: { type: 'string' },
          },
          required: ['summary'],
        },
        render: (_args, value) => {
          const lines = (value.items ?? []).map(
            (item) => `[${item.ref}] ${item.tag}${item.text ? ' "' + item.text + '"' : ''} @${item.box?.[0]},${item.box?.[1]} ${item.box?.[2]}x${item.box?.[3]}`,
          );
          return text(`${value.url}\n${value.title}\n${lines.join('\n')}`);
        },
      },
    ),
    tool(
      'browser_click',
      '点击页面元素。参数用 ref（来自 browser_snapshot）或 CSS selector，二选一。',
      {
        ref: { type: 'string', description: 'snapshot 返回的 ref，例如 e3' },
        selector: { type: 'string', description: 'CSS 选择器（ref 不可用时）' },
      },
      async (args) => {
        const browser = await host.ensure();
        const label = await browser.click(args);
        return { clicked: true, label, summary: 'click ' + (args.ref ?? args.selector) };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { clicked: { type: 'boolean' }, label: { type: 'string' }, summary: { type: 'string' } },
          required: ['summary'],
        },
      },
    ),
    tool(
      'browser_type',
      '把文本写进输入框（支持 React 受控输入）。参数用 ref 或 CSS selector 指定目标。',
      {
        text: { type: 'string', required: true, description: '要写入的文本' },
        ref: { type: 'string', description: 'snapshot 返回的 ref' },
        selector: { type: 'string', description: 'CSS 选择器' },
      },
      async (args) => {
        const browser = await host.ensure();
        await browser.type(args);
        return { typed: true, summary: 'type into ' + (args.ref ?? args.selector) };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { typed: { type: 'boolean' }, summary: { type: 'string' } },
          required: ['summary'],
        },
      },
    ),
    tool(
      'browser_press',
      '向页面发送一次按键：Enter / Tab / Escape / Backspace / Delete / Insert / Home / End / PageUp / PageDown / 方向键 / Space / F1-F12 / 单个字符；可带 ctrl/shift/alt/meta 修饰键。',
      {
        key: { type: 'string', required: true, description: '按键名，例如 Enter 或 a' },
        ctrl: { type: 'boolean', description: '按住 Ctrl' },
        shift: { type: 'boolean', description: '按住 Shift' },
        alt: { type: 'boolean', description: '按住 Alt' },
        meta: { type: 'boolean', description: '按住 Meta/Win' },
      },
      async (args) => {
        const browser = await host.ensure();
        await browser.press(String(args.key), { ctrl: args.ctrl === true, shift: args.shift === true, alt: args.alt === true, meta: args.meta === true });
        return { pressed: true, summary: 'press ' + String(args.key) };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { pressed: { type: 'boolean' }, summary: { type: 'string' } },
          required: ['summary'],
        },
      },
    ),
    tool(
      'browser_scroll',
      '在页面里纵向滚动若干像素，负数向上。',
      { deltaY: { type: 'number', required: true, description: '像素，正数向下' } },
      async (args) => {
        const browser = await host.ensure();
        await browser.scroll(Number(args.deltaY) || 0);
        return { scrolled: true, summary: 'scroll ' + String(args.deltaY) };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { scrolled: { type: 'boolean' }, summary: { type: 'string' } },
          required: ['summary'],
        },
      },
    ),
    tool(
      'browser_tabs',
      '管理自带浏览器的标签页：action=list 列出、select 切换（tab_id）、close 关闭（tab_id）。',
      {
        action: { type: 'string', required: true, description: 'list / select / close' },
        tab_id: { type: 'string', description: '目标标签页 id' },
      },
      async (args) => {
        const browser = await host.ensure();
        const action = String(args.action ?? 'list');
        if (action === 'select') {
          if (typeof args.tab_id !== 'string') throw new Error('select 需要 tab_id');
          await browser.switchTo(args.tab_id);
          return { tabs: browser.state().tabs, activeTabId: browser.activeId, summary: 'select ' + args.tab_id };
        }
        if (action === 'close') {
          if (typeof args.tab_id !== 'string') throw new Error('close 需要 tab_id');
          await browser.closePage(args.tab_id);
          return { tabs: browser.state().tabs, activeTabId: browser.activeId, summary: 'close ' + args.tab_id };
        }
        return { tabs: browser.state().tabs, activeTabId: browser.activeId, summary: browser.state().tabs.length + ' tabs' };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            tabs: { type: 'array', items: { type: 'object', additionalProperties: true } },
            activeTabId: { type: 'string' },
            summary: { type: 'string' },
          },
          required: ['summary'],
        },
        render: (_args, value) => {
          const lines = (value.tabs ?? []).map((tab) => `${tab.id === value.activeTabId ? '*' : ' '} ${tab.id} ${tab.title || '(untitled)'} — ${tab.url}`);
          return text(lines.join('\n'));
        },
      },
    ),
    tool(
      'browser_console',
      '读取当前标签页最近的 console 输出、页面异常，以及失败的请求（4xx/5xx / 加载失败）。用来判断页面为什么没渲染。',
      {},
      async () => {
        const browser = await host.ensure();
        const info = browser.consoleOf();
        const count = info.console.length + info.errors.length + info.network.length;
        return { ...info, summary: count + ' entries' };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            console: { type: 'array', items: { type: 'object', additionalProperties: true } },
            errors: { type: 'array', items: { type: 'object', additionalProperties: true } },
            network: { type: 'array', items: { type: 'object', additionalProperties: true } },
            summary: { type: 'string' },
          },
          required: ['summary'],
        },
        render: (_args, value) => {
          const line = (entry) =>
            entry.level !== undefined
              ? `[console:${entry.level}] ${entry.text}`
              : entry.status !== undefined
                ? `[http ${entry.status}] ${entry.url}${entry.error ? ' ' + entry.error : ''}`
                : `[error] ${entry.text}`;
          return text([...(value.errors ?? []), ...(value.console ?? []), ...(value.network ?? [])].map(line).join('\n') || '(no console output)');
        },
      },
    ),
    tool(
      'browser_screenshot',
      '截取当前标签页并返回图片本身（不是描述）。用于确认渲染、布局或视觉细节；默认截取整个视口。',
      {},
      async () => {
        const browser = await host.ensure();
        const shot = await browser.screenshot();
        const bytes = Buffer.from(shot.data, 'base64');
        const attachments = ctx.get('attachments');
        // A host without the attachment service can still take the picture; the
        // tool degrades to metadata instead of failing the whole call.
        if (attachments === undefined || typeof attachments.saveImage !== 'function') {
          return {
            tabId: shot.tabId,
            url: shot.url,
            title: shot.title,
            saved: false,
            reason: 'no-attachments',
            bytes: bytes.length,
            summary: 'screenshot (not stored: host has no attachments service) ' + (shot.title || shot.url),
          };
        }
        const image = await attachments.saveImage({
          data: bytes,
          mediaType: shot.mediaType,
          name: `ai-work-pip-${shot.tabId}.jpg`,
        });
        return {
          tabId: shot.tabId,
          url: shot.url,
          title: shot.title,
          saved: true,
          // The attachment is re-encoded and possibly resized: its own numbers
          // are the truth, the viewport size is only where it came from.
          width: typeof image?.width === 'number' ? image.width : shot.width,
          height: typeof image?.height === 'number' ? image.height : shot.height,
          image,
          summary: 'screenshot ' + (shot.title || shot.url),
        };
      },
      {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            tabId: { type: 'string' },
            url: { type: 'string' },
            title: { type: 'string' },
            saved: { type: 'boolean' },
            reason: { type: 'string' },
            bytes: { type: 'integer' },
            width: { type: 'integer' },
            height: { type: 'integer' },
            image: { type: 'object', additionalProperties: true },
            summary: { type: 'string' },
          },
          required: ['summary'],
        },
        render: (_args, value) => {
          if (value.saved !== true || value.image === undefined) {
            return [
              {
                type: 'text',
                text: `screenshot taken but not stored (${value.reason ?? 'unknown'}): ${value.bytes ?? 0} bytes, url: ${value.url} title: ${value.title}`,
              },
            ];
          }
          const envelope = `<path>ai-work-pip:screenshot/${value.tabId}.jpg</path>\n<type>image</type>\n<content>\n${value.image?.mediaType ?? 'image/jpeg'} screenshot ${value.width ?? '?'}x${value.height ?? '?'} url: ${value.url} title: ${value.title}\n</content>`;
          return [{ type: 'text', text: envelope }, { type: 'image', attachment: value.image }];
        },
      },
    ),
  ];
}

/** Route + upgrade + tool registration. */
export function apply(ctx) {
  // Declared through `inject`, but read through `ctx.get` as well: a host that
  // mounts this entry before the service proxy is ready would otherwise fail
  // with "cannot get property webServer without inject".
  const read = (name) => {
    try {
      if (ctx[name] !== undefined) return ctx[name];
    } catch {
      /* the proxy refuses un-injected properties; ctx.get may still work */
    }
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };
  const webServer = read('webServer');
  const tools = read('tools');
  if (webServer === undefined || tools === undefined) {
    ctx.logger?.warn?.('[ai-work-pip] webServer/tools unavailable; host half stays idle');
    return;
  }
  const config = readConfig();
  const host = new BrowserHost(ctx, config);

  ctx.effect(() => {
    const disposeState = webServer.register({
      kind: 'exact',
      path: STATE_PATH,
      auth: 'anonymous',
      handler: (req, res) => {
        if (!isLoopback(req)) {
          writeJson(res, 403, { error: 'forbidden: loopback-only' });
          return;
        }
        if (req.method !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed: ' + req.method });
          return;
        }
        const current = host.browser;
        writeJson(res, 200, {
          state:
            current === null
              ? { tabs: [], activeTabId: null, running: false, canFocusWindow: false, mode: 'cdp' }
              : current.state(),
        });
        // Lazy on purpose: polling must not pop a Chrome window. The browser
        // starts on the first tool call (or an explicit /api request), so the
        // window only appears when the agent actually needs a page.
      },
    });

    // Diagnostics for "is the browser healthy": version, profile, age, tabs.
    const disposeHealth = webServer.register({
      kind: 'exact',
      path: '/api/ai-work-pip-browser/health',
      auth: 'anonymous',
      handler: (req, res) => {
        if (!isLoopback(req)) {
          writeJson(res, 403, { error: 'forbidden: loopback-only' });
          return;
        }
        if (req.method !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed: ' + req.method });
          return;
        }
        const browser = host.browser;
        const state = browser === null ? null : browser.state();
        writeJson(res, 200, {
          ok: true,
          running: state === null ? false : state.running,
          tabs: state === null ? 0 : state.tabs.length,
          chromeVersion: browser === null ? null : browser.chromeVersion ?? null,
          profile: browser === null ? null : browser.userDataDir ?? null,
          uptimeMs: browser === null || browser.startedAt === null ? 0 : Date.now() - browser.startedAt,
          headless: config.headless !== false,
          keepProfile: config.keepProfile === true,
        });
      },
    });

    const control = (action) => ({
      kind: 'exact',
      path: '/api/ai-work-pip-browser/' + action,
      auth: 'anonymous',
      handler: (req, res) => {
        if (!isLoopback(req)) {
          writeJson(res, 403, { error: 'forbidden: loopback-only' });
          return;
        }
        if (req.method !== 'POST') {
          writeJson(res, 405, { error: 'method not allowed: ' + req.method });
          return;
        }
        const run =
          action === 'restart'
            ? (async () => {
                if (host.browser !== null) await host.browser.close();
                host.browser = null;
                await host.ensure();
              })()
            : (async () => {
                if (host.browser !== null) await host.browser.close();
                host.browser = null;
              })();
        run.then(() => writeJson(res, 200, { ok: true, action })).catch((error) => writeJson(res, 500, { error: String(error) }));
      },
    });
    const disposeRestart = webServer.register(control('restart'));
    const disposeStop = webServer.register(control('stop'));

    // "Borrow the real window" (stage B): place and focus the visible Chromium.
    // Both are explicit POSTs, so polling /state still never pops a window.
    const windowRoute = (action, run) => ({
      kind: 'exact',
      path: '/api/ai-work-pip-browser/' + action,
      auth: 'anonymous',
      handler: (req, res) => {
        if (!isLoopback(req)) {
          writeJson(res, 403, { error: 'forbidden: loopback-only' });
          return;
        }
        if (req.method !== 'POST') {
          writeJson(res, 405, { error: 'method not allowed: ' + req.method });
          return;
        }
        run(req)
          .then((result) => writeJson(res, 200, result))
          .catch((error) =>
            writeJson(res, Number.isInteger(error?.status) ? error.status : 500, { error: String(error?.message ?? error) }),
          );
      },
    });
    // Headless answers {ok:false, reason:'headless'} with HTTP 200 on purpose:
    // the request was valid, only the window does not exist.
    const disposeWindowBounds = webServer.register(
      windowRoute('window-bounds', async (req) => {
        const body = await readJsonBody(req);
        const rect = {};
        for (const field of ['x', 'y', 'width', 'height']) {
          const raw = body[field];
          const value = typeof raw === 'string' && raw.trim().length > 0 ? Number(raw) : raw;
          if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw httpError(400, 'window-bounds 需要数值字段 x / y / width / height');
          }
          rect[field] = value;
        }
        const browser = await host.ensure();
        return browser.windowBounds(rect);
      }),
    );
    const disposeFocusWindow = webServer.register(
      windowRoute('focus-window', async () => {
        const browser = await host.ensure();
        return browser.focusWindow();
      }),
    );

    const wss = new WebSocketServer({ noServer: true });
    const disposeUpgrade = webServer.registerUpgrade({
      path: SOCKET_PATH,
      auth: 'anonymous',
      handler: (req, socket, head) => {
        if (!isLoopback(req)) {
          socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (accepted) => {
          const send = (payload) => {
            try {
              accepted.send(payload);
            } catch {
              /* a dead sink is dropped by the broadcast loop */
            }
          };
          const detach = host.attach(send);
          const hello = () => {
            const browser = host.browser;
            send(
              JSON.stringify({
                v: PROTOCOL,
                kind: 'hello',
                state: browser === null ? { tabs: [], running: false, canFocusWindow: false, mode: 'cdp' } : browser.state(),
              }),
            );
          };
          hello();
          accepted.on('message', (raw) => {
            let message;
            try {
              message = JSON.parse(String(raw));
            } catch {
              return;
            }
            if (message === null || typeof message !== 'object') return;
            const browser = host.browser;
            if (message.kind === 'attach') {
              hello();
              return;
            }
            if (message.kind === 'request-frame') {
              if (browser === null) return;
              browser
                .screenshot()
                .then((shot) => {
                  send(
                    JSON.stringify({
                      v: PROTOCOL,
                      kind: 'frame',
                      tabId: shot.tabId,
                      seq: browser.nextFrameSeq(),
                      data: shot.data,
                      width: shot.width,
                      height: shot.height,
                    }),
                  );
                })
                .catch(() => {});
              return;
            }
            if (message.kind === 'select-tab' && typeof message.tabId === 'string' && browser !== null) {
              browser.switchTo(message.tabId).catch(() => {});
              return;
            }
            if (message.kind === 'close-tab' && typeof message.tabId === 'string' && browser !== null) {
              browser.closePage(message.tabId).catch(() => {});
              return;
            }
            if (message.kind === 'pick' && browser !== null) {
              // A person clicked the picture: resolve it to an element + ref so
              // the agent can act on the same node (stable refs make that safe).
              browser
                .pickAt(message.fx, message.fy)
                .then((result) => send(JSON.stringify({ v: PROTOCOL, kind: 'pick', ...result })))
                .catch((error) =>
                  send(
                    JSON.stringify({
                      v: PROTOCOL,
                      kind: 'pick',
                      ok: false,
                      reason: 'error',
                      message: String(error?.message ?? error),
                    }),
                  ),
                );
            }
          });
          accepted.on('close', () => detach());
        });
      },
    });

    const disposers = makeTools(host, ctx).map((definition) => tools.register(definition));
    return () => {
      disposeState();
      disposeHealth();
      disposeRestart();
      disposeStop();
      disposeWindowBounds();
      disposeFocusWindow();
      disposeUpgrade();
      for (const dispose of disposers) dispose();
      wss.close();
      void host.close();
    };
  }, 'ai-work-pip: host routes');
}
