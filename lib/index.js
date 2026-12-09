/**
 * Host half: a private Chromium plus the routes and tools that feed the window.
 *
 * The client half can borrow another plugin's browser when one is installed.
 * When none is, this half is what makes the window useful on its own: it owns
 * one headful Chromium, streams its page over a loopback WebSocket, and gives
 * the agent a small set of tools to drive that page.
 *
 * Everything is loopback-only and lazily started: nothing runs until the window
 * asks for state or a tool is called, and the browser is killed when the plugin
 * unloads.
 *
 * @module dsh-ai-work-pip
 */

import { WebSocketServer } from 'ws';
import { Browser } from './browser.js';

/** Services this host half needs before it can register anything. */
export const inject = ['webServer', 'tools'];

const STATE_PATH = '/api/ai-work-pip-browser/state';
const SOCKET_PATH = '/api/ai-work-pip-browser/socket';
const PROTOCOL = 1;

function isLoopback(req) {
  const address = req?.socket?.remoteAddress ?? '';
  return (
    address === '127.0.0.1' ||
    address === '::1' ||
    address === '::ffff:127.0.0.1'
  );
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

/** Lazily start one browser per host process and keep it for the session. */
class BrowserHost {
  constructor(ctx) {
    this.ctx = ctx;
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

  /** Called from tools: one line the window can show as "what just happened". */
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

/** The tool definitions. Small on purpose: enough to browse, not a second API. */
function makeTools(host) {
  const tool = (name, description, parameters, execute) => ({
    name,
    description,
    parameters,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          summary: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          text: { type: 'string' },
          clicked: { type: 'boolean' },
          typed: { type: 'boolean' },
          pressed: { type: 'boolean' },
          scrolled: { type: 'boolean' },
        },
        required: ['summary'],
      },
      // The host requires a renderer for every tool output, and that renderer
      // returns content blocks (not a string): a compact JSON view is enough for
      // a browser step and keeps the transcript readable.
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    execute: async (args) => {
      try {
        const result = await execute(args ?? {});
        host.announce(`${name}: ${result.summary}`);
        return result;
      } catch (error) {
        host.announce(`${name}: ${String(error)}`);
        throw error;
      }
    },
  });

  return [
    tool(
      'browser_navigate',
      '在插件自带的 Chromium 里打开一个 URL，并返回页面标题。',
      { url: { type: 'string', required: true, description: '绝对 URL' } },
      async (args) => {
        const browser = await host.ensure();
        const page = await browser.navigate(String(args.url));
        return { url: page.url, title: page.title, summary: page.title || page.url };
      },
    ),
    tool(
      'browser_snapshot',
      '读取当前页面的可见文本，用来确认内容已经渲染。',
      {},
      async () => {
        const browser = await host.ensure();
        const text = await browser.evaluate('document.body === null ? "" : document.body.innerText');
        const page = browser.state().tabs[0] ?? { url: '', title: '' };
        return { url: page.url, title: page.title, text: String(text ?? '').slice(0, 4000), summary: page.title || page.url };
      },
    ),
    tool(
      'browser_click',
      '点击页面上匹配 CSS 选择器的元素。',
      { selector: { type: 'string', required: true, description: 'CSS 选择器' } },
      async (args) => {
        const browser = await host.ensure();
        const clicked = await browser.click(String(args.selector));
        if (!clicked) throw new Error('没有找到匹配的元素: ' + String(args.selector));
        return { clicked: true, summary: 'click ' + String(args.selector) };
      },
    ),
    tool(
      'browser_type',
      '把文本写进匹配 CSS 选择器的输入框，并触发 input 事件。',
      {
        selector: { type: 'string', required: true, description: 'CSS 选择器' },
        text: { type: 'string', required: true, description: '要写入的文本' },
      },
      async (args) => {
        const browser = await host.ensure();
        const typed = await browser.type(String(args.selector), String(args.text));
        if (!typed) throw new Error('没有找到匹配的输入框: ' + String(args.selector));
        return { typed: true, summary: 'type into ' + String(args.selector) };
      },
    ),
    tool(
      'browser_press',
      '向页面发送一次按键（Enter / Tab / Escape / 方向键）。',
      { key: { type: 'string', required: true, description: '按键名，例如 Enter' } },
      async (args) => {
        const browser = await host.ensure();
        await browser.press(String(args.key));
        return { pressed: true, summary: 'press ' + String(args.key) };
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
  const host = new BrowserHost(ctx);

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
              ? { tabs: [], activeTabId: null, running: false, mode: 'cdp' }
              : current.state(),
        });
        // First read is also the cue to boot; the next poll sees it running.
        if (current === null) host.ensure().catch(() => {});
      },
    });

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
          const current = host.browser;
          send(JSON.stringify({ v: PROTOCOL, kind: 'hello', state: current === null ? { tabs: [], running: false, mode: 'cdp' } : current.state() }));
          accepted.on('message', (raw) => {
            let message;
            try {
              message = JSON.parse(String(raw));
            } catch {
              return;
            }
            if (message === null || typeof message !== 'object') return;
            if (message.kind === 'attach') {
              const browser = host.browser;
              send(JSON.stringify({ v: PROTOCOL, kind: 'hello', state: browser === null ? { tabs: [], running: false, mode: 'cdp' } : browser.state() }));
              return;
            }
            if (message.kind === 'request-frame') {
              const browser = host.browser;
              if (browser === null) return;
              browser
                .screenshot()
                .then((src) => {
                  const base64 = src.slice(src.indexOf(',') + 1);
                  send(JSON.stringify({ v: PROTOCOL, kind: 'frame', tabId: message.tabId ?? null, seq: Date.now(), data: base64, width: 1280, height: 800 }));
                })
                .catch(() => {});
            }
          });
          accepted.on('close', () => detach());
        });
      },
    });

    const disposers = makeTools(host).map((definition) => tools.register(definition));
    return () => {
      disposeState();
      disposeUpgrade();
      for (const dispose of disposers) dispose();
      wss.close();
      void host.close();
    };
  }, 'ai-work-pip: host routes');
}

