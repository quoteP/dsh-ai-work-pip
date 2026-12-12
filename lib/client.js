/**
 * dsh-ai-work-pip — a floating picture-in-picture window for the agent workspace.
 *
 * Where the frames come from
 * --------------------------
 * `@linxin666/dsh-client-ui-browser-view` already turns a CDP screencast into a
 * push stream: one loopback WebSocket at `/api/dsh-browser-view/socket`, protocol
 * version 1, and a read-only state document at `/api/dsh-browser-view/state`.
 * Both are anonymous and loopback-fenced by the host half. This plugin is a
 * second subscriber on that stream: it starts no browser, owns no CDP session,
 * and never writes to the installed package.
 *
 * Why the state route is polled
 * -----------------------------
 * Attaching the socket starts the stream, and in the host's default isolated
 * mode `attach` also runs the browser service's `startStreaming`, so a panel
 * that attaches before the agent ever used the browser would be a panel waiting
 * on nothing. Polling the small state document first means the window appears
 * only once a browser is actually running with a tab, and the socket connects
 * only then. The socket itself stays push-only: we send `attach` and, when a
 * static page produces no frame, `request-frame`.
 *
 * What this plugin deliberately does not do
 * -----------------------------------------
 * - It never sends `select-tab`. That command pins the watched tab in the host
 *   service and would stop the right-sidebar panel from following the agent, so
 *   the window follows whatever the agent drives and shows a tab count instead.
 * - It forwards no pointer or keyboard input to the page: the image is inert.
 * - It creates no second browser and no second CDP connection.
 *
 * Compatibility
 * -------------
 * Written against `@linxin666/dsh-client-ui-browser-view@0.4.20` and protocol
 * version 1. A different `v` is ignored rather than half-applied, and every
 * payload is narrowed before it reaches React state.
 */

window.__ModuleLoader__.load({
  id: 'dsh-ai-work-pip',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** This plugin's own identity: the slot id, the loader id, and the package name. */
    const PLUGIN_ID = 'dsh-ai-work-pip';
    /** Dictionary namespace owned by this plugin. */
    const NS = 'ai-work-pip';

    // =====================================================================
    // UPSTREAM CONTRACT
    //
    // This is the only place in this plugin that knows anything about
    // `@linxin666/dsh-client-ui-browser-view`. Everything the two packages
    // share — one read-only route, one socket, one protocol version, one tab
    // kind — is named here, so replacing or re-pointing the source touches
    // this block and nothing else.
    //
    // What the contract promises, and what happens when it is gone:
    //   ready         state route answers with a shaped document, socket speaks
    //                 protocol 1 -> the window works
    //   missing       no such plugin mounted (404) -> the window stays hidden
    //   incompatible  the route answers but the shape or the protocol is not
    //                 the one verified here -> the window stays hidden and one
    //                 diagnostic names the contract, instead of half-working
    //
    // See docs/UPSTREAM-CONTRACT.md for the full description, the tested
    // version, and what to change when the upstream moves.
    // =====================================================================
    const UPSTREAM = Object.freeze({
      /** Package whose route and socket this plugin subscribes to. */
      packageName: '@linxin666/dsh-client-ui-browser-view',
      /** Version the contract below was verified against. */
      testedVersion: '0.4.20',
      /** Tab type kind, used both to open the native tab and to filter its menu. */
      tabKind: 'browser-view',
      /** Wire protocol version of the socket; anything else is ignored. */
      protocol: 1,
      /** Read-only state document of the host half. */
      statePath: '/api/dsh-browser-view/state',
      selfStatePath: '/api/ai-work-pip-browser/state',
      selfSocketPath: '/api/ai-work-pip-browser/socket',
      /** Screencast socket of the host half. */
      socketPath: '/api/dsh-browser-view/socket',
    });

    /** Persisted window state; the version suffix allows a later migration. */
    const STORAGE_KEY = 'dsh-ai-work-pip:window-v1';
    /** Storage key from before the rename; read once then dropped. */
    const LEGACY_STORAGE_KEY = 'dsh-browser-pip:window-v1';

    /** Poll cadence while a browser is running, and while nothing is running. */
    const POLL_LIVE_MS = 1500;
    const POLL_IDLE_MS = 4000;
    /** Wait for a pushed frame before asking the host for one explicitly. */
    const ATTACH_FRAME_DELAY_MS = 700;
    /** Wait after a watched-tab change before asking for a fresh frame. */
    const SWITCH_FRAME_DELAY_MS = 350;
    /** Reconnect ceiling; a host that stays down must not spin the timer. */
    const RECONNECT_MAX_MS = 15000;
    /**
     * How long after the last browser action the window keeps showing.
     *
     * The trigger is "the agent is working on the browser", not "a browser
     * process exists": an abandoned tab from an hour ago should not keep a
     * window on screen. Activity means a browser tool action, a new watched
     * tab, or the user touching this window.
     */
    /** How long a computer-use screenshot stays interesting enough to show. */
    const PC_SNAPSHOT_WINDOW_MS = 300000;
    /** A desktop frame older than this is presented as stopped, never as live. */
    const PC_SNAPSHOT_STALE_MS = 30000;
    const ACTIVITY_WINDOW_MS = 10 * 60 * 1000;
    /** How often an idle window re-checks the activity deadline. */
    const ACTIVITY_TICK_MS = 30 * 1000;
    /** Frames kept for "what did it look like a moment ago". */
    const HISTORY_LIMIT = 5;
    /** Thumbnail width in the history strip, in CSS pixels. */
    const HISTORY_THUMB_W = 76;

    /** Window geometry, in CSS pixels. */
    const MIN_W = 300;
    const MIN_H = 200;
    const DEFAULT_W = 460;
    /** 460 wide with 34px header + 24px footer lands near the 1280×800 frame's 16:10. */
    const DEFAULT_H = 346;
    const CHIP_W = 220;
    const CHIP_H = 38;
    const MARGIN = 16;
    /** Above the frame's columns and floating panes, below menus and tooltips (1100). */
    const Z_INDEX = 1000;
    /** Pinned: above menus, tooltips and the approval layer, so nothing covers it. */
    const Z_INDEX_PINNED = 2000;

    /** Runtime dictionaries. The `locale/*.json` files only carry plugin metadata. */
    const zh = {
      'title': 'AI 工作画中画',
      'untitled': '（未命名页面）',
      'status.live': '实时',
      'status.loading': '加载中',
      'status.connecting': '连接中',
      'status.reconnecting': '重连中',
      'status.closed': '已断开',
      'status.reading': '读取中',
      'readonly': '只读预览 · 由 Agent 操作',
      'url.empty': '尚未打开页面',
      'tabs': '个标签页',
      'action.collapse': '折叠',
      'action.pin': '置顶显示',
      'action.pinPage': '置顶显示（仅页内）',
      'action.unpin': '取消置顶',
      'action.retry': '重试',
      'action.history': '最近',
      'action.restart': '重启自带浏览器',
      'action.focusWindow': '聚焦浏览器窗口',
      'action.pick': '选择元素',
      'pc.stale': '画面停在 {t}',
      'pc.lastStep': '最后一步：{step}',
      'action.openPane': '在右栏打开',
      'pick.hint': '点击画面里要操作的元素',
      'pick.send': '交给 Agent',
      'pick.failed': '这个位置没有可选元素',
      'pick.template': '请操作这个页面元素：[{ref}] {tag} “{text}”，当前页面 {url}',
      'window.unavailable': '无法聚焦浏览器窗口',
      'error.count': '个页面错误',
      'stale': '画面停在 {n} 秒前',
      'action.live': '返回实时',
      'source.pc': '整机快照',
      'source.snapshot': '快照',
      'source.pcOnly': '仅快照模式',
      'mode.self': '自带浏览器',
      'action.switchTab': '切换页面',
      'tabs.unavailable': '浏览器未连接',
      'action.closeTab': '关闭此页',
      'tabs.hint': '选页后暂停自动跟随，关掉该页或重启浏览器恢复',
      'action.intervene': '介入',
      'action.send': '发送',
      'action.stop': '停止',
      'action.stopConfirm': '确认停止',
      'intervene.placeholder': '给 Agent 一句话…',
      'intervene.unavailable': '没有可介入的会话',
      'intervene.sent': '已发送',
      'intervene.stopped': '已请求停止',
      'menu.show': '在画中画中查看（只读）',
      'action.expand': '展开',
      'action.openSidebar': '在右栏打开浏览器视图',
      'action.close': '关闭',
      'mode.isolated': '隔离浏览器',
      'mode.real': '接管浏览器',
      'error.title': '画面不可用',
      'waiting': '等待 Agent 的浏览器画面…',
    };
    const en = {
      'title': 'AI work picture-in-picture',
      'untitled': '(untitled page)',
      'status.live': 'Live',
      'status.loading': 'Loading',
      'status.connecting': 'Connecting',
      'status.reconnecting': 'Reconnecting',
      'status.closed': 'Disconnected',
      'status.reading': 'Reading',
      'readonly': 'Read-only preview · driven by the agent',
      'url.empty': 'No page open yet',
      'tabs': 'tabs',
      'action.collapse': 'Collapse',
      'action.pin': 'Keep on top',
      'action.pinPage': 'Keep on top (page only)',
      'action.unpin': 'Stop keeping on top',
      'action.retry': 'Retry',
      'action.history': 'Recent',
      'action.restart': 'Restart owned browser',
      'action.focusWindow': 'Focus browser window',
      'action.pick': 'Pick element',
      'pc.stale': 'Frame stopped at {t}',
      'pc.lastStep': 'Last step: {step}',
      'action.openPane': 'Open in sidebar',
      'pick.hint': 'Click the element the agent should use',
      'pick.send': 'Hand to agent',
      'pick.failed': 'Nothing selectable there',
      'pick.template': 'Please use this page element: [{ref}] {tag} “{text}” on {url}',
      'window.unavailable': 'Could not focus the browser window',
      'error.count': 'page errors',
      'stale': 'Frame is {n}s old',
      'action.live': 'Back to live',
      'source.pc': 'PC snapshot',
      'source.snapshot': 'Snapshot',
      'source.pcOnly': 'Snapshot only',
      'mode.self': 'Own browser',
      'action.switchTab': 'Switch page',
      'tabs.unavailable': 'Browser not connected',
      'action.closeTab': 'Close page',
      'tabs.hint': 'Picking pauses auto-follow; close the page or restart the browser to resume',
      'action.intervene': 'Intervene',
      'action.send': 'Send',
      'action.stop': 'Stop',
      'action.stopConfirm': 'Confirm stop',
      'intervene.placeholder': 'Say something to the agent…',
      'intervene.unavailable': 'No session to intervene in',
      'intervene.sent': 'Sent',
      'intervene.stopped': 'Stop requested',
      'menu.show': 'Show in picture-in-picture (read-only)',
      'action.expand': 'Expand',
      'action.openSidebar': 'Open browser view in sidebar',
      'action.close': 'Close',
      'mode.isolated': 'Isolated browser',
      'mode.real': 'Attached browser',
      'error.title': 'No picture',
      'waiting': 'Waiting for the agent’s browser…',
    };

    /** Copy used when the locale seat is unavailable: follow the document language. */
    const fallbackDict = (() => {
      try {
        const tag = (document.documentElement.lang || navigator.language || 'zh').toLowerCase();
        return tag.startsWith('zh') ? zh : en;
      } catch {
        return zh;
      }
    })();

    /**
     * Build a translator for a seat.
     *
     * The slot framework hands `t` only to a seat whose dictionary is registered
     * with a menu locale; every other path falls back to the bundled copy in the
     * document's language, so a missing dictionary never yields a raw key.
     */
    function makeCopy(translate) {
      const bound = typeof translate === 'function' ? translate : null;
      return (key) => {
        if (bound !== null) {
          try {
            const value = bound(key);
            if (typeof value === 'string' && value.length > 0) return value;
          } catch {
            /* fall through to the bundled copy */
          }
        }
        if (Object.prototype.hasOwnProperty.call(fallbackDict, key)) return fallbackDict[key];
        return Object.prototype.hasOwnProperty.call(en, key) ? en[key] : key;
      };
    }

    /** Noted latch: an absent optional dependency is mentioned once, quietly. */
    const noted = new Set();
    function noteOnce(tag, message) {
      if (noted.has(tag)) return;
      noted.add(tag);
      try {
        console.info('[dsh-ai-work-pip] ' + message);
      } catch {
        /* a console without info must not break the plugin */
      }
    }

    /** Diagnostic latch: a missing optional service is reported once, not per render. */
    const reported = new Set();
    function reportOnce(tag, error) {
      if (reported.has(tag)) return;
      reported.add(tag);
      try {
        console.warn('[dsh-ai-work-pip] ' + tag + ' is unavailable', error);
      } catch {
        /* a console without warn must not break the plugin */
      }
    }

    // ---------------------------------------------------------------------
    // Geometry
    // ---------------------------------------------------------------------

    /** Viewport size and the window bounds derived from it. */
    function limits() {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      return {
        vw,
        vh,
        maxW: Math.max(MIN_W, Math.min(Math.floor(vw * 0.8), vw - 2 * MARGIN)),
        maxH: Math.max(MIN_H, Math.min(Math.floor(vh * 0.8), vh - 2 * MARGIN)),
      };
    }

    /** Fit a size inside the viewport allowance. */
    function clampSize(rect) {
      const { maxW, maxH } = limits();
      return {
        ...rect,
        w: Math.round(Math.min(Math.max(rect.w, MIN_W), maxW)),
        h: Math.round(Math.min(Math.max(rect.h, MIN_H), maxH)),
      };
    }

    /** Keep a position inside the viewport, leaving the normal margin. */
    function clampPosition(rect) {
      return clampPositionIn(rect, { w: rect.w, h: rect.h });
    }

    /**
     * Keep a position inside the viewport for a box of an explicit size.
     *
     * The collapsed chip is much smaller than the window it stands for, so it
     * must be clamped against its own box or it can hang past the right edge.
     */
    function clampPositionIn(rect, size) {
      const { vw, vh } = limits();
      const maxX = Math.max(MARGIN, vw - size.w - MARGIN);
      const maxY = Math.max(MARGIN, vh - size.h - MARGIN);
      return {
        ...rect,
        x: Math.round(Math.min(Math.max(rect.x, MARGIN), maxX)),
        y: Math.round(Math.min(Math.max(rect.y, MARGIN), maxY)),
      };
    }

    /** Fit both size and position. */
    function clampGeometry(rect) {
      return clampPosition(clampSize(rect));
    }

    /** Bottom-right window, used before anything was stored. */
    function defaultGeometry() {
      const { vw, vh } = limits();
      const w = Math.min(DEFAULT_W, Math.max(MIN_W, vw - 2 * MARGIN));
      const h = Math.min(DEFAULT_H, Math.max(MIN_H, vh - 2 * MARGIN));
      return {
        x: Math.max(MARGIN, vw - w - MARGIN),
        y: Math.max(MARGIN, vh - h - MARGIN),
        w,
        h,
      };
    }

    /** Read the persisted window, falling back to the default placement. */
    function loadPrefs() {
      const fallback = defaultGeometry();
      let stored = null;
      try {
        stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
      } catch {
        stored = null;
      }
      if (stored === null || typeof stored !== 'object') {
        return { geometry: fallback, collapsed: false };
      }
      const number = (value, initial) => (typeof value === 'number' && Number.isFinite(value) ? value : initial);
      return {
        geometry: clampGeometry({
          x: number(stored.x, fallback.x),
          y: number(stored.y, fallback.y),
          w: number(stored.w, fallback.w),
          h: number(stored.h, fallback.h),
        }),
        collapsed: stored.collapsed === true,
      };
    }

    // ---------------------------------------------------------------------
    // Wire protocol (browser-view, version 1)
    // ---------------------------------------------------------------------

    /** Narrow one tab row; a row this plugin cannot render is dropped. */
    function normalizeTab(value) {
      if (value === null || typeof value !== 'object') return null;
      if (typeof value.id !== 'string' || value.id.length === 0) return null;
      return {
        id: value.id,
        url: typeof value.url === 'string' ? value.url : '',
        title: typeof value.title === 'string' ? value.title : '',
        loading: value.loading === true,
        errors: Number.isFinite(value.errors) && value.errors > 0 ? Math.round(value.errors) : 0,
        // Which DSH session drove this tab; the footer uses it to say whose page
        // this is. Two projects can share the one browser the host owns.
        sessionId: typeof value.sessionId === 'string' ? value.sessionId : undefined,
      };
    }

    /** Narrow the panel state document. */
    function normalizeState(value) {
      if (value === null || typeof value !== 'object' || !Array.isArray(value.tabs)) return null;
      const tabs = [];
      for (const entry of value.tabs) {
        const tab = normalizeTab(entry);
        if (tab !== null) tabs.push(tab);
      }
      return {
        tabs,
        activeTabId: typeof value.activeTabId === 'string' ? value.activeTabId : null,
        running: value.running === true,
        // "Borrow the real window": only a headful owner has a window to focus.
        canFocusWindow: value.canFocusWindow === true,
        mode: value.mode === 'cdp' ? 'cdp' : 'isolated',
        cdpEndpoint: typeof value.cdpEndpoint === 'string' ? value.cdpEndpoint : undefined,
        message: typeof value.message === 'string' && value.message.length > 0 ? value.message : undefined,
      };
    }

    /** Compare two snapshots cheaply so a poll that changed nothing does not re-render. */
    function stateSig(state) {
      if (state === null) return '';
      const tabs = state.tabs
        .map((tab) => [tab.id, tab.url, tab.title, tab.loading ? 1 : 0, tab.errors ?? 0].join('\u0001'))
        .join('\u0002');
      return [
        state.running ? 1 : 0,
        state.canFocusWindow ? 1 : 0,
        state.activeTabId === null ? '' : state.activeTabId,
        state.mode,
        state.cdpEndpoint === undefined ? '' : state.cdpEndpoint,
        state.message === undefined ? '' : state.message,
        tabs,
      ].join('\u0003');
    }

    /** Absolute socket URL, matching how the browser view derives its own. */
    function socketUrl(pathname) {
      const path = pathname === undefined ? UPSTREAM.socketPath : pathname;
      const location = window.location;
      if (
        location !== undefined &&
        (location.protocol === 'http:' || location.protocol === 'https:') &&
        typeof location.host === 'string' &&
        location.host.length > 0
      ) {
        return (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + path;
      }
      const transport = window.__DSH_TRANSPORT__;
      const base = transport === undefined || transport === null ? undefined : transport.streamBaseUrl;
      if (typeof base === 'string' && base.length > 0) {
        try {
          const parsed = new URL(base);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return (parsed.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + parsed.host + path;
          }
        } catch {
          /* an unparsable transport base falls through to "no socket" */
        }
      }
      return null;
    }

    /**
     * Subscribe to the host stream.
     *
     * Reconnects with a capped backoff, drops frames older than the one already
     * on screen, and asks for an explicit frame once per connection because a
     * static page produces no screencast frame on its own.
     */
    function connectStream(handlers, socketPath) {
      const url = socketUrl(socketPath);
      let socket = null;
      let disposed = false;
      let attempt = 0;
      let retryTimer = null;
      let frameTimer = null;
      let frameSeen = false;
      const lastSeqByTab = new Map();

      const emitStatus = (next) => {
        try {
          handlers.onStatus(next);
        } catch (error) {
          reportOnce('status-handler', error);
        }
      };

      const send = (payload) => {
        if (socket === null || socket.readyState !== 1) return false;
        try {
          socket.send(JSON.stringify(payload));
          return true;
        } catch {
          return false;
        }
      };

      const scheduleReconnect = () => {
        if (disposed) return;
        emitStatus('reconnecting');
        const delay = Math.min(500 * 2 ** Math.max(0, attempt), RECONNECT_MAX_MS);
        attempt += 1;
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          open();
        }, delay);
      };

      const open = () => {
        if (disposed) return;
        if (url === null || typeof WebSocket !== 'function') {
          emitStatus('closed');
          return;
        }
        emitStatus(attempt === 0 ? 'connecting' : 'reconnecting');
        let transport;
        try {
          transport = new WebSocket(url);
        } catch {
          socket = null;
          scheduleReconnect();
          return;
        }
        socket = transport;
        transport.onopen = () => {
          if (disposed) return;
          attempt = 0;
          frameSeen = false;
          lastSeqByTab.clear();
          emitStatus('open');
          send({ v: UPSTREAM.protocol, kind: 'attach' });
          frameTimer = window.setTimeout(() => {
            frameTimer = null;
            if (!disposed && !frameSeen) send({ v: UPSTREAM.protocol, kind: 'request-frame' });
          }, ATTACH_FRAME_DELAY_MS);
        };
        transport.onmessage = (event) => {
          if (disposed) return;
          let payload;
          try {
            payload = JSON.parse(event.data);
          } catch {
            return;
          }
          if (payload === null || typeof payload !== 'object') return;
          if (payload.v !== UPSTREAM.protocol) return;
          switch (payload.kind) {
            case 'hello':
            case 'state': {
              const state = normalizeState(payload.state);
              if (state !== null) handlers.onState(state);
              return;
            }
            case 'frame': {
              if (typeof payload.tabId !== 'string' || typeof payload.seq !== 'number') return;
              if (typeof payload.data !== 'string' || payload.data.length === 0) return;
              const previous = lastSeqByTab.get(payload.tabId);
              if (previous !== undefined && payload.seq <= previous) return;
              lastSeqByTab.set(payload.tabId, payload.seq);
              frameSeen = true;
              handlers.onFrame({
                tabId: payload.tabId,
                seq: payload.seq,
                width: typeof payload.width === 'number' ? payload.width : 0,
                height: typeof payload.height === 'number' ? payload.height : 0,
                data: payload.data,
              });
              return;
            }
            case 'action': {
              const trace = payload.trace;
              if (trace === null || typeof trace !== 'object') return;
              handlers.onAction({
                tool: typeof trace.tool === 'string' ? trace.tool : '',
                summary: typeof trace.summary === 'string' ? trace.summary : '',
                at: typeof trace.at === 'number' ? trace.at : 0,
              });
              return;
            }
            case 'pick': {
              // Answer to a click made in pick mode: the host names the element.
              if (handlers.onPick === undefined) return;
              handlers.onPick({
                ok: payload.ok === true,
                ref: typeof payload.ref === 'string' ? payload.ref : null,
                tag: typeof payload.tag === 'string' ? payload.tag : '',
                text: typeof payload.text === 'string' ? payload.text : '',
                reason: typeof payload.reason === 'string' ? payload.reason : '',
                message: typeof payload.message === 'string' ? payload.message : '',
              });
              return;
            }
            case 'error': {
              handlers.onError({
                code: typeof payload.code === 'string' ? payload.code : '',
                message: typeof payload.message === 'string' ? payload.message : '',
              });
              return;
            }
            default:
              return;
          }
        };
        transport.onerror = () => {};
        transport.onclose = (event) => {
          if (socket === transport) socket = null;
          if (disposed) return;
          // 1002 is the host refusing our protocol version. Retrying cannot help:
          // report the contract break once and stay quiet.
          if (event !== undefined && event !== null && event.code === 1002) {
            emitStatus('closed');
            handlers.onIncompatible?.('the socket closed with a protocol mismatch');
            return;
          }
          scheduleReconnect();
        };
      };

      open();

      return {
        send,
        /**
         * Drop the current transport and reconnect now.
         *
         * The retry button uses this: it must not wait out the backoff that the
         * host already failed, and it must not leave the dead socket in place if
         * `close()` never produced its event.
         */
        restart() {
          if (disposed) return;
          if (retryTimer !== null) {
            window.clearTimeout(retryTimer);
            retryTimer = null;
          }
          attempt = 0;
          const transport = socket;
          socket = null;
          if (transport !== null) {
            try {
              transport.close();
            } catch {
              /* already closed */
            }
          }
          frameSeen = false;
          open();
        },
        close() {
          if (disposed) return;
          disposed = true;
          if (retryTimer !== null) window.clearTimeout(retryTimer);
          if (frameTimer !== null) window.clearTimeout(frameTimer);
          const transport = socket;
          socket = null;
          if (transport !== null) {
            try {
              transport.close();
            } catch {
              /* closing an already-closed socket is not a failure */
            }
          }
          emitStatus('closed');
        },
      };
    }

    // ---------------------------------------------------------------------
    // Cross-application floating window (Document Picture-in-Picture)
    // ---------------------------------------------------------------------

    /**
     * Whether this environment can float a real always-on-top window.
     *
     * `documentPictureInPicture` is a renderer feature (Chromium 116+). The
     * desktop shell and a plain browser tab both expose it when the engine does,
     * so the call site only has to fall back when it is absent.
     */
    function nativePipSupported() {
      return (
        typeof window !== 'undefined' &&
        window.documentPictureInPicture !== undefined &&
        window.documentPictureInPicture !== null &&
        typeof window.documentPictureInPicture.requestWindow === 'function'
      );
    }

    /** Self-contained stylesheet of the floating window; it has no host CSS. */
    const NATIVE_PIP_CSS = [
      '*{box-sizing:border-box}',
      'html,body{margin:0;height:100%;overflow:hidden;background:var(--pip-bg,#ffffff);',
      'color:var(--pip-fg,#16181d);font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}',
      '.pipRoot{display:flex;flex-direction:column;height:100%}',
      '.pipHead{display:flex;align-items:center;gap:7px;height:32px;padding:0 6px 0 10px;',
      'background:var(--pip-bar,#f6f7f9);border-bottom:1px solid var(--pip-line,rgba(15,17,22,.1));flex:0 0 auto}',
      '.pipDot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;background:var(--pip-idle,#9aa2ae)}',
      '.pipDot[data-state="ok"]{background:var(--pip-ok,#22a06b)}',
      '.pipDot[data-state="warn"]{background:var(--pip-warn,#d98324)}',
      '.pipName{flex:0 0 auto;font-weight:600;white-space:nowrap}',
      '.pipPage{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'color:var(--pip-mute,#5d6470)}',
      '.pipActions{flex:0 0 auto;display:flex;gap:2px;margin-left:4px}',
      '.pipBtn{display:inline-flex;align-items:center;justify-content:center;height:24px;padding:0 8px;',
      'border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap}',
      '.pipBtn:hover{background:rgba(127,137,152,.2)}',
      '.pipStage{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;',
      'justify-content:center;overflow:hidden;background:var(--pip-stage,#f2f3f5)}',
      '.pipFrame{display:block;width:100%;height:100%;object-fit:contain;object-position:center top;',
      'pointer-events:none}',
      '.pipEmpty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;',
      'color:#a9b1bd;font-size:12px}',
      '.pipEmpty[hidden]{display:none}',
      '.pipFoot{display:flex;align-items:center;gap:8px;height:22px;padding:0 10px;',
      'background:var(--pip-bar,#f6f7f9);border-top:1px solid var(--pip-line,rgba(15,17,22,.1));',
      'font-size:11px;flex:0 0 auto}',
      '.pipUrl{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'color:var(--pip-mute,#5d6470);user-select:text}',
      '.pipHint{flex:0 0 auto;color:var(--pip-mute,#8b93a1)}',
    ].join('');

    /** Read one host theme token, falling back to the literal the host ships. */
    function themeValue(styles, token, fallback) {
      try {
        const value = styles.getPropertyValue(token).trim();
        return value.length > 0 ? value : fallback;
      } catch {
        return fallback;
      }
    }

    /** `HH:MM:SS` for error stamps; the date never matters inside one session. */
    function formatClock(timestamp) {
      try {
        return new Date(timestamp).toLocaleTimeString(undefined, { hour12: false });
      } catch {
        return '';
      }
    }

    /**
     * One line describing a host failure.
     *
     * Code first because it is what matches the host log; the clock and repeat
     * count answer "when" and "is this the same thing again".
     */
    function formatErrorTitle(error, copy) {
      if (error === null) return '';
      const parts = [error.message.length > 0 ? error.message : copy('error.title')];
      if (error.code.length > 0) parts.push(error.code);
      const clock = formatClock(error.at);
      if (clock.length > 0) parts.push(clock);
      if (error.count > 1) parts.push('×' + error.count);
      return parts.join(' · ');
    }

    /**
     * The host theme as CSS variables for a separate document.
     *
     * Read at open time and again whenever the host theme changes: a document
     * that inherits nothing has to be handed the palette explicitly.
     *
     * @returns variable name to value, including the stage mat tone.
     */
    function collectThemeVariables() {
      // The host declares its `--dsw-alias-*` palette on <body>, not on <html>;
      // reading the document element returns nothing and silently falls back to
      // the light defaults, which is why a dark host got a white floating window.
      const host = window.document.body === null ? window.document.documentElement : window.document.body;
      const hostStyles = window.getComputedStyle(host);
      return {
        '--pip-bg': themeValue(hostStyles, '--dsw-alias-bg-overlay', '#ffffff'),
        '--pip-fg': themeValue(hostStyles, '--dsw-alias-label-primary', '#16181d'),
        '--pip-bar': themeValue(hostStyles, '--dsw-alias-bg-layer-1', '#f6f7f9'),
        '--pip-mute': themeValue(hostStyles, '--dsw-alias-label-secondary', '#5d6470'),
        '--pip-line': themeValue(hostStyles, '--dsw-alias-border-l1', 'rgba(15,17,22,.1)'),
        '--pip-ok': themeValue(hostStyles, '--dsw-alias-state-success-primary', '#22a06b'),
        '--pip-warn': themeValue(hostStyles, '--dsw-alias-state-warn-primary', '#d98324'),
        '--pip-idle': themeValue(hostStyles, '--dsw-alias-state-idle-primary', '#9aa2ae'),
        '--pip-stage': themeValue(hostStyles, '--dsw-alias-bg-layer-2', '#f2f3f5'),
      };
    }

    /**
     * Build the floating window's content.
     *
     * The OS draws its frame, so this document needs no dragging, resizing or
     * z-index of its own — only the picture, the page it belongs to, and the two
     * actions that end the floating state. Plain DOM instead of a React portal:
     * it is a different document with no shared tree, and the number of nodes is
     * small enough that describing them here is clearer than bridging roots.
     *
     * @param pipWindow - window returned by `requestWindow`.
     * @param copy - translate a dictionary key.
     * @param handlers - `onUnpin` and `onClose`.
     * @returns `{ update, destroy }`.
     */
    function mountNativePip(pipWindow, copy, handlers) {
      const doc = pipWindow.document;
      doc.title = copy('title');

      const style = doc.createElement('style');
      style.textContent = NATIVE_PIP_CSS;
      doc.head.appendChild(style);

      const root = doc.createElement('div');
      root.className = 'pipRoot';
      const applyTheme = () => {
        for (const [name, value] of Object.entries(collectThemeVariables())) root.style.setProperty(name, value);
      };
      applyTheme();
      root.innerHTML = [
        '<div class="pipHead">',
        '<span class="pipDot" data-state="idle"></span>',
        '<span class="pipName"></span>',
        '<span class="pipPage"></span>',
        '<span class="pipActions">',
        '<button type="button" class="pipBtn" data-act="unpin"></button>',
        '<button type="button" class="pipBtn" data-act="close"></button>',
        '</span>',
        '</div>',
        '<div class="pipStage">',
        '<img class="pipFrame" alt="" />',
        '<div class="pipEmpty"></div>',
        '</div>',
        '<div class="pipFoot"><span class="pipUrl"></span><span class="pipHint"></span></div>',
      ].join('');
      doc.body.appendChild(root);

      const els = {
        dot: root.querySelector('.pipDot'),
        name: root.querySelector('.pipName'),
        page: root.querySelector('.pipPage'),
        img: root.querySelector('.pipFrame'),
        empty: root.querySelector('.pipEmpty'),
        url: root.querySelector('.pipUrl'),
        hint: root.querySelector('.pipHint'),
        unpin: root.querySelector('[data-act="unpin"]'),
        close: root.querySelector('[data-act="close"]'),
      };
      els.name.textContent = copy('title');
      els.hint.textContent = copy('readonly');
      els.unpin.textContent = copy('action.unpin');
      els.unpin.title = copy('action.unpin');
      els.close.textContent = '×';
      els.close.title = copy('action.close');
      els.close.setAttribute('aria-label', copy('action.close'));
      els.unpin.addEventListener('click', () => {
        try {
          handlers.onUnpin();
        } catch (error) {
          reportOnce('native-pip-unpin', error);
        }
      });
      els.close.addEventListener('click', () => {
        try {
          handlers.onClose();
        } catch (error) {
          reportOnce('native-pip-close', error);
        }
      });

      let lastSrc = null;
      let disposed = false;
      return {
        /** Paint one view of the same state the in-page window renders. */
        update(view) {
          els.dot.dataset.state = view.dotState;
          els.page.textContent = view.pageTitle;
          els.page.title = view.pageTitle;
          els.url.textContent = view.url.length > 0 ? view.url : copy('url.empty');
          els.url.title = view.url;
          if (view.frameSrc !== lastSrc) {
            lastSrc = view.frameSrc;
            if (view.frameSrc === null) {
              els.img.removeAttribute('src');
            } else {
              els.img.src = view.frameSrc;
            }
          }
          els.empty.hidden = view.frameSrc !== null;
          els.empty.textContent = view.emptyText;
        },
        /** Re-read the host theme, so a light/dark switch reaches the OS window too. */
        refreshTheme() {
          if (disposed) return;
          applyTheme();
        },
        destroy() {
          disposed = true;
          try {
            root.remove();
            style.remove();
          } catch {
            /* the document may already be gone */
          }
        },
      };
    }

    /**
     * Root-to-seat channel.
     *
     * The window lives in a root-scoped slot while the summoning menu item lives
     * in a session-scoped one, so the two cannot share props. This is the one
     * hand-off they need: "the sidebar's browser tab was asked for its PiP".
     */
    const pipChannel = {
      /** Whether a picture exists right now; a menu item with nothing to show hides. */
      hasPicture: false,
      listeners: new Set(),
      show() {
        for (const listener of [...pipChannel.listeners]) {
          try {
            listener();
          } catch (error) {
            reportOnce('pip-channel-show', error);
          }
        }
      },
      subscribe(listener) {
        pipChannel.listeners.add(listener);
        return () => pipChannel.listeners.delete(listener);
      },
    };




    /**
     * The non-browser picture source.
     *
     * Computer use, a tool screenshot, an image read: the agent produces still
     * pictures of whatever it touched on the machine. They are not a stream, so
     * this channel only ever carries the newest one, plus where it came from.
     */
    /**
     * The live input actions of the session currently on screen.
     *
     * The floating window lives at the frame layer and has no session of its
     * own; the seat inside the composer attaches the real input actions here so
     * the window can put a sentence in the draft and ask the session to send it.
     */
    const interventionChannel = {
      actions: null,
      attach(next) {
        interventionChannel.actions = next;
      },
      detach() {
        interventionChannel.actions = null;
      },
    };

    const pcChannel = {
      snapshot: null,
      listeners: new Set(),
      publish(next) {
        pcChannel.snapshot = next;
        try {
          // Metadata only: enough for the smoke test to prove the seat published.
          window.__pipSnapshot =
            next === null ? null : { tool: next.tool, at: next.at, sessionId: next.sessionId, length: next.src.length };
        } catch {
          /* a blocked window must not break publishing */
        }
        for (const listener of [...pcChannel.listeners]) {
          try {
            listener(next);
          } catch (error) {
            reportOnce('pc-channel-publish', error);
          }
        }
      },
      subscribe(listener) {
        pcChannel.listeners.add(listener);
        return () => pcChannel.listeners.delete(listener);
      },
    };

    /**
     * The newest image-bearing tool call in a chat store, as a stable token.
     *
     * Returns a string so the selector hook sees an unchanged value between
     * renders; the token carries the node key and the content index.
     */
    function selectLatestToolImage(store) {
      try {
        const nodes = store && store.nodes;
        // The public snapshot contract is get/source/values; nodes.byKey does not
        // exist there, which is why this always returned null before.
        if (nodes === undefined || nodes === null || typeof nodes.values !== 'function') return null;
        let best = null;
        for (const entry of nodes.values()) {
          // values() may yield nodes or [key, node] pairs depending on the store.
          const node = Array.isArray(entry) ? entry[1] : entry;
          const root = node && node.data && node.data.root;
          const content = root && root.content;
          if (!Array.isArray(content)) continue;
          const toolName = typeof root.name === 'string' ? root.name : '';
          // The owned browser already streams live frames; its screenshots are not
          // a desktop snapshot and must not take over the stage.
          if (toolName.startsWith('browser_')) continue;
          for (const part of content) {
            if (part === null || part === undefined || part.type !== 'image') continue;
            const attachment = part.attachment === undefined ? part : part.attachment;
            const attachmentId = attachment && attachment.attachmentId;
            if (typeof attachmentId !== 'string' || attachmentId.length === 0) continue;
            const serialized = JSON.stringify(attachment);
            const seq = typeof root.seq === 'number' ? root.seq : 0;
            const rawArgs = root.arguments ?? root.args ?? root.input ?? null;
            if (best === null || seq > best.seq) {
              best = {
                seq,
                serialized,
                tool: toolName.length > 0 ? toolName : 'tool',
                step: describePcStep(toolName, rawArgs),
                at: typeof root.time === 'number' ? root.time : Date.now(),
              };
            }
          }
        }
        if (best === null) return null;
        return best.seq + '\u0001' + best.serialized + '\u0001' + best.tool + '\u0001' + best.at + '\u0001' + best.step;
      } catch {
        return null;
      }
    }

    /** Human wording for one computer-use call, so the window can say what just happened. */
    const PC_STEP_LABEL = {
      click: '点击',
      right_click: '右键',
      double_click: '双击',
      type_text: '输入',
      press_key: '按键',
      hotkey: '快捷键',
      get_window_state: '读取窗口',
      get_desktop_state: '截取桌面',
      launch_app: '启动应用',
      list_windows: '列出窗口',
      list_apps: '列出应用',
      bring_to_front: '激活窗口',
      set_value: '设置值',
    };

    function describePcStep(name, args) {
      const bare = String(name || '').replace(/^cua_driver_native__/, '');
      const label = PC_STEP_LABEL[bare] ?? bare;
      let detail = '';
      if (args !== null && typeof args === 'object') {
        if (typeof args.text === 'string' && args.text.trim().length > 0) detail = args.text.trim().slice(0, 16);
        else if (typeof args.key === 'string' && args.key.length > 0) detail = args.key;
        else if (typeof args.label === 'string' && args.label.length > 0) detail = args.label.slice(0, 16);
      }
      return detail.length > 0 ? label + ' ' + detail : label;
    }

    /** Headless seat that publishes the newest PC snapshot to the floating window. */
    function PcSourceSeat(props) {
      const store = props.useChat((value) => value);
      React.useEffect(() => {
        interventionChannel.attach({
          setDraft: (text) => props.inputActions.setDraft(text),
          submit: () => props.inputActions.submit(),
          // The owned browser has no per-tab session, so "stop" falls back to
          // the session this seat belongs to.
          sessionId: props.sessionId,
        });
        return () => interventionChannel.detach();
      }, [props.inputActions]);
      const token = props.useChat(selectLatestToolImage);
      React.useEffect(() => {
        if (token === null || token === undefined) return;
        try {
          const parts = String(token).split('\u0001');
          const attachment = JSON.parse(parts[1]);
          if (attachment === null || typeof attachment !== 'object') return;
          const tool = parts[2] !== undefined && parts[2].length > 0 ? parts[2] : 'tool';
          const at = Number(parts[3]);
          const step = parts[4] !== undefined && parts[4].length > 0 ? parts[4] : '';
          const publish = (url) => {
            if (typeof url !== 'string' || url.length === 0) return;
            pcChannel.publish({
              src: url,
              at: Number.isFinite(at) && at > 0 ? at : Date.now(),
              tool,
              step,
              sessionId: props.sessionId,
            });
          };
          const result = props.imageUrl(props.sessionId, attachment);
          if (typeof result === 'string') publish(result);
          else if (result !== null && result !== undefined && typeof result.then === 'function') {
            result.then(publish).catch(() => {});
          }
        } catch (error) {
          reportOnce('pc-image', error);
        }
      }, [token, store]);
      return null;
    }

    /**
     * Whether the classic video PiP is available.
     *
     * Electron has supported `<video>.requestPictureInPicture()` for years even
     * where the newer Document PiP is missing, and it gives the same thing the
     * user asked for: an OS-level window that stays above other applications.
     * It can only carry the picture, so the in-page window keeps the controls.
     */
    /**
     * Whether this page is the desktop shell rather than a browser tab.
     *
     * The shell's Document PiP window is not reliably kept above other
     * applications on Electron, while video PiP there is; the two channels are
     * therefore tried in the opposite order inside the shell.
     */
    function isDesktopShell() {
      try {
        const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent || '';
        if (/\bElectron\//.test(agent)) return true;
        const protocol = window.location.protocol;
        return protocol !== 'http:' && protocol !== 'https:';
      } catch {
        return false;
      }
    }

    function videoPipSupported() {
      return (
        typeof document !== 'undefined' &&
        document.pictureInPictureEnabled === true &&
        typeof HTMLVideoElement !== 'undefined' &&
        typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function' &&
        typeof HTMLCanvasElement !== 'undefined' &&
        typeof HTMLCanvasElement.prototype.captureStream === 'function'
      );
    }

    /**
     * Mount the canvas → MediaStream → `<video>` pipeline behind video PiP.
     *
     * Frames arrive as JPEG data URLs; painting them into a canvas stream lets
     * the browser hand that stream to its own floating window, which the OS keeps
     * on top. The source is parked off-screen: it must be in the document and
     * playing for the PiP request to succeed, but nobody should see it.
     *
     * @param onLeave - called when the OS window is closed by the user.
     * @returns `{ paint, start, stop }`.
     */
    function mountVideoPip(onLeave) {
      const host = document.createElement('div');
      host.setAttribute('data-dsh-ai-work-pip', 'video-source');
      host.style.cssText =
        'position:fixed;left:-10000px;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 800;
      const video = document.createElement('video');
      video.muted = true;
      video.setAttribute('muted', '');
      video.playsInline = true;
      host.appendChild(canvas);
      host.appendChild(video);
      document.body.appendChild(host);

      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(0);
      const track = stream.getVideoTracks()[0] === undefined ? null : stream.getVideoTracks()[0];
      const image = new Image();
      let lastSource = null;
      let disposed = false;
      let painted = false;
      /** Resolves once the canvas holds a real frame, so the OS window never opens black. */
      let markPainted;
      const firstPaint = new Promise((resolve) => {
        markPainted = resolve;
      });

      image.onload = () => {
        if (disposed) return;
        try {
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          if (track !== null) track.requestFrame();
          if (!painted) {
            painted = true;
            markPainted();
          }
        } catch (error) {
          reportOnce('video-pip-paint', error);
        }
      };
      video.addEventListener('leavepictureinpicture', () => {
        if (!disposed) onLeave();
      });

      return {
        paint(source) {
          if (disposed || source === null || source === lastSource) return;
          lastSource = source;
          image.src = source;
        },
        async start() {
          if (disposed) return false;
          video.srcObject = stream;
          await video.play();
          if (track !== null) track.requestFrame();
          // Give the first decoded frame a moment to land: a window that opens
          // black and fills in later reads as a broken preview.
          await Promise.race([firstPaint, new Promise((resolve) => setTimeout(resolve, 900))]);
          await video.requestPictureInPicture();
          return document.pictureInPictureElement === video;
        },
        async stop() {
          if (disposed) return;
          disposed = true;
          try {
            if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
          } catch {
            /* already gone */
          }
          try {
            video.pause();
            video.srcObject = null;
          } catch {
            /* the element may be detached */
          }
          try {
            if (track !== null) track.stop();
          } catch {
            /* already stopped */
          }
          try {
            host.remove();
          } catch {
            /* already detached */
          }
        },
      };
    }

    // ---------------------------------------------------------------------
    // Artwork
    // ---------------------------------------------------------------------

    /** Wrap path children in the plugin's small 16px glyph viewport. */
    function glyph(children) {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          'aria-hidden': 'true',
          focusable: 'false',
          className: 'dshPip-glyph',
        },
        children,
      );
    }

    /** Inline SVG control marks; no icon dependency, no font substitution. */
    const GLYPH = {
      collapse: () =>
        glyph([
          h('path', {
            key: 'chevron',
            d: 'M4.5 6.4 8 9.9l3.5-3.5',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.6,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ]),
      expand: () =>
        glyph([
          h('path', {
            key: 'chevron',
            d: 'M4.5 9.6 8 6.1l3.5 3.5',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.6,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ]),
      close: () =>
        glyph([
          h('path', { key: 'a', d: 'M5 5l6 6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
          h('path', { key: 'b', d: 'M11 5l-6 6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        ]),
      restart: () =>
        glyph([
          h('path', {
            key: 'arc',
            d: 'M12.4 8a4.4 4.4 0 1 1-1.3-3.1',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
          }),
          h('path', {
            key: 'head',
            d: 'M11.2 2.7 12 5.3 9.4 5.7',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ]),
      pick: () =>
        glyph([
          h('path', { key: 'cross', d: 'M8 1.8v3.4M8 10.8v3.4M1.8 8h3.4M10.8 8h3.4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
          h('circle', { key: 'dot', cx: 8, cy: 8, r: 1.7, fill: 'currentColor' }),
        ]),
      focus: () =>
        glyph([
          h('circle', { key: 'ring', cx: 8, cy: 8, r: 4.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }),
          h('circle', { key: 'dot', cx: 8, cy: 8, r: 1.6, fill: 'currentColor' }),
        ]),
      sidebar: () =>
        glyph([
          h('rect', {
            key: 'frame',
            x: 2.4,
            y: 3.4,
            width: 11.2,
            height: 9.2,
            rx: 1.7,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.4,
          }),
          h('path', { key: 'divider', d: 'M9.9 4v8', stroke: 'currentColor', strokeWidth: 1.4 }),
        ]),
      pin: () =>
        glyph([
          h('path', {
            key: 'bar',
            d: 'M3.4 3.3h9.2',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
          }),
          h('path', {
            key: 'stem',
            d: 'M8 13.1V6.7',
            stroke: 'currentColor',
            strokeWidth: 1.6,
            strokeLinecap: 'round',
          }),
          h('path', {
            key: 'head',
            d: 'M5.3 8.7 8 6l2.7 2.7',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.6,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ]),
    };

    // ---------------------------------------------------------------------
    // Styles
    // ---------------------------------------------------------------------

    /**
     * Component-local styles rendered as a React element, so unmounting the
     * window removes them. Colours come from the host theme tokens with
     * literal fallbacks, so light and dark both work without a theme hook.
     */
    const CSS_TEXT = [
      '.dshPip-root{position:fixed;display:flex;flex-direction:column;box-sizing:border-box;overflow:hidden;',
      'border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(15,17,22,.18));',
      'background:var(--dsw-alias-bg-overlay,#ffffff);color:var(--dsw-alias-label-primary,#16181d);',
      'font:var(--dsw-font-xxs-12,12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif);',
      'box-shadow:0 18px 44px rgba(9,12,20,.26),0 2px 6px rgba(9,12,20,.12);pointer-events:auto;',
      'user-select:none;-webkit-user-select:none}',
      '.dshPip-header{position:relative;display:flex;align-items:center;gap:7px;flex:0 0 auto;height:34px;padding:0 6px 0 10px;',
      'box-sizing:border-box;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(15,17,22,.08));',
      'background:var(--dsw-alias-bg-layer-1,#f6f7f9);cursor:grab;touch-action:none}',
      '.dshPip-root[data-pip-dragging="true"] .dshPip-header{cursor:grabbing}',
      '.dshPip-root[data-pip-dragging="true"] .dshPip-header *{cursor:grabbing}',
      '.dshPip-root[data-pip-resizing="true"],.dshPip-root[data-pip-resizing="true"] *',
      '{cursor:nwse-resize}',
      '.dshPip-root.dshPip-collapsed{flex-direction:row;align-items:center;gap:7px;padding:0 4px 0 10px;',
      'cursor:grab;touch-action:none}',
      '.dshPip-root.dshPip-collapsed .dshPip-name{flex:1 1 auto;min-width:0;overflow:hidden;',
      'text-overflow:ellipsis}',
      '.dshPip-root.dshPip-collapsed[data-pip-dragging="true"]{cursor:grabbing}',
      '.dshPip-dot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;',
      'background:var(--dsw-alias-state-idle-primary,#9aa2ae)}',
      '.dshPip-dot[data-state="ok"]{background:var(--dsw-alias-state-success-primary,#22a06b)}',
      '.dshPip-dot[data-state="warn"]{background:var(--dsw-alias-state-warn-primary,#d98324)}',
      '.dshPip-dot[data-state="error"]{background:var(--dsw-alias-state-error-primary,#d8453f)}',
      '.dshPip-name{flex:0 0 auto;font-weight:600;letter-spacing:.01em;white-space:nowrap}',
      '.dshPip-page{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'color:var(--dsw-alias-label-secondary,#5d6470)}',
      '.dshPip-tabs{flex:0 0 auto;padding:1px 5px;border:0;border-radius:999px;background:rgba(127,137,152,.18);',
      'color:var(--dsw-alias-label-secondary,#5d6470);font-size:11px;line-height:15px;cursor:pointer;font:inherit}',
      '.dshPip-tabs:hover{background:rgba(127,137,152,.3)}',
      '.dshPip-tabMenu{position:absolute;top:100%;right:6px;z-index:6;display:flex;flex-direction:column;gap:2px;',
      'min-width:200px;max-width:320px;max-height:180px;overflow-y:auto;padding:4px;border-radius:8px;',
      'background:var(--dsw-alias-bg-overlay,#ffffff);border:1px solid var(--dsw-alias-border-l2,rgba(15,17,22,.12));',
      'box-shadow:0 10px 26px rgba(9,12,20,.18)}',
      '.dshPip-tabItem{display:block;width:100%;text-align:left;padding:4px 8px;border:0;border-radius:5px;',
      'background:transparent;color:inherit;font:inherit;font-size:11px;cursor:pointer;white-space:nowrap;',
      'overflow:hidden;text-overflow:ellipsis}',
      '.dshPip-tabItem:hover{background:rgba(127,137,152,.16)}',
      '.dshPip-tabItem[data-active="true"]{background:rgba(47,111,208,.14);',
      'color:var(--dsw-alias-brand-primary,#2f6fd0)}',
      '.dshPip-tabRow{display:flex;align-items:center;gap:2px;border-radius:5px}',
      '.dshPip-tabRow:hover{background:rgba(127,137,152,.10)}',
      '.dshPip-tabRow .dshPip-tabItem{flex:1 1 auto;min-width:0}',
      '.dshPip-tabClose{flex:0 0 auto;width:18px;height:18px;padding:0;border:0;border-radius:4px;',
      'background:transparent;color:var(--dsw-alias-label-tertiary,#8b93a1);font:inherit;font-size:12px;',
      'line-height:18px;cursor:pointer;opacity:0}',
      '.dshPip-tabRow:hover .dshPip-tabClose,.dshPip-tabClose:focus-visible{opacity:1}',
      '.dshPip-tabClose:hover{background:rgba(228,80,80,.18);color:#e45050}',
      '.dshPip-tabHint{padding:4px 6px 2px;border-top:1px solid var(--dsw-alias-border-l2,rgba(15,17,22,.08));',
      'color:var(--dsw-alias-label-tertiary,#8b93a1);font-size:10px;line-height:1.4;white-space:normal}',
      '.dshPip-state{flex:0 0 auto;font-size:11px;white-space:nowrap;',
      'color:var(--dsw-alias-label-secondary,#5d6470)}',
      '.dshPip-health{flex:0 0 auto;color:#e5484d;font:600 11px/1 ui-monospace,monospace}',
      '.dshPip-controls{flex:0 0 auto;display:flex;align-items:center;gap:2px;margin-left:2px}',
      '.dshPip-button{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;',
      'padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5d6470);',
      'cursor:pointer}',
      '.dshPip-button:hover{background:rgba(127,137,152,.18);color:var(--dsw-alias-label-primary,#16181d)}',
      '.dshPip-button:active{background:rgba(127,137,152,.26)}',
      '.dshPip-button[data-active="true"]{background:rgba(47,111,208,.16);',
      'color:var(--dsw-alias-brand-primary,#2f6fd0)}',
      '.dshPip-button[data-active="true"]:hover{background:rgba(47,111,208,.24)}',
      '.dshPip-button[data-active="true"]:active{background:rgba(47,111,208,.32)}',
      '.dshPip-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6fd0);outline-offset:1px}',
      '.dshPip-glyph{display:block}',
      '.dshPip-stage{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;',
      'justify-content:center;overflow:hidden;background:var(--dsw-alias-bg-layer-2,#f2f3f5)}',
      '.dshPip-stage[data-pip-loading="true"] .dshPip-frame{opacity:.6}',
      '.dshPip-intervene{position:absolute;left:6px;right:6px;bottom:6px;display:flex;gap:4px;',
      'padding:4px;border-radius:8px;background:rgba(16,18,21,.82)}',
      '.dshPip-interveneInput{flex:1 1 auto;min-width:0;height:22px;padding:0 7px;border:0;border-radius:5px;',
      'background:rgba(255,255,255,.1);color:#eef0f5;font:inherit;font-size:11px;outline:none}',
      '.dshPip-interveneInput::placeholder{color:rgba(238,240,245,.45)}',
      '.dshPip-interveneButton{flex:0 0 auto;height:22px;padding:0 8px;border:0;border-radius:5px;',
      'background:rgba(255,255,255,.16);color:#eef0f5;font:inherit;font-size:11px;cursor:pointer}',
      '.dshPip-interveneButton:hover{background:rgba(255,255,255,.26)}',
      '.dshPip-interveneButton[data-armed="true"]{background:rgba(228,80,80,.85)}',
      '.dshPipPane{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:180px;overflow:hidden}',
      '.dshPipPane-img{display:block;width:100%;height:100%;object-fit:contain}',
      '.dshPipPane-note{padding:16px;color:var(--dsh-text-secondary,rgba(0,0,0,.55));font:13px/1.5 system-ui,sans-serif}',
      '.dshPip-frameStale{opacity:.55;filter:saturate(.6)}',
      '.dshPip-pcStale{position:absolute;top:6px;left:6px;z-index:3;display:flex;flex-direction:column;gap:2px;padding:3px 8px;border-radius:8px;background:rgba(20,22,26,.78);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none}',
      '.dshPip-pcStaleStep{opacity:.82}',
      '.dshPip-picker{position:absolute;inset:0;z-index:4;cursor:crosshair}',
      '.dshPip-pickBar{position:absolute;left:8px;right:8px;bottom:8px;z-index:5;display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;background:rgba(20,22,26,.86);color:#fff;font:12px/1.4 system-ui,sans-serif}',
      '.dshPip-pickText{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dshPip-pickSend{flex:0 0 auto;padding:4px 10px;border:0;border-radius:6px;background:#2f6fd0;color:#fff;font:inherit;cursor:pointer}',
      '.dshPip-pickClose{flex:0 0 auto;width:20px;height:20px;border:0;border-radius:4px;background:transparent;color:#fff;font:inherit;cursor:pointer}',
      '.dshPip-flash{position:absolute;left:50%;top:8px;transform:translateX(-50%);padding:2px 9px;',
      'border-radius:999px;background:rgba(16,18,21,.78);color:#eef0f5;font-size:11px;pointer-events:none}',
      '.dshPip-sourceBadge{position:absolute;bottom:6px;left:6px;padding:1px 7px;border-radius:999px;',
      'background:rgba(16,18,21,.62);color:#c9d1dd;font-size:11px;line-height:16px;pointer-events:none}',
      '.dshPip-staleBadge{position:absolute;top:6px;left:6px;padding:1px 7px;border-radius:999px;',
      'background:rgba(16,18,21,.62);color:#c9d1dd;font-size:11px;line-height:16px;pointer-events:none}',
      '.dshPip-errorBadge{position:absolute;top:6px;right:6px;padding:1px 7px;border-radius:999px;',
      'background:rgba(16,18,21,.74);color:#f0b4b0;font-size:11px;line-height:16px;pointer-events:none}',
      '.dshPip-frame{display:block;width:100%;height:100%;object-fit:contain;object-position:center top;',
      'pointer-events:none}',
      '.dshPip-placeholder{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;',
      'padding:14px;text-align:center;color:#a9b1bd;font-size:12px;line-height:18px}',
      '.dshPip-placeholderDetail{max-width:100%;color:var(--dsw-alias-state-error-primary,#d98a86);',
      'font-size:11px;word-break:break-word}',
      '.dshPip-trace{flex:0 0 auto;height:22px;padding:0 10px;display:flex;align-items:center;overflow:hidden;',
      'text-overflow:ellipsis;white-space:nowrap;font-size:11px;',
      'color:var(--dsw-alias-label-secondary,#5d6470);background:var(--dsw-alias-bg-layer-1,#f6f7f9);',
      'border-top:1px solid var(--dsw-alias-border-l1,rgba(15,17,22,.08))}',
      '.dshPip-trace[data-pip-empty="true"]{color:var(--dsw-alias-label-tertiary,#8b93a1)}',
      '.dshPip-trace{gap:8px}',
      '.dshPip-traceText{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dshPip-traceAction{flex:0 0 auto;height:18px;padding:0 6px;border:0;border-radius:4px;',
      'background:rgba(127,137,152,.18);color:inherit;font:inherit;font-size:10px;cursor:pointer}',
      '.dshPip-traceAction:hover{background:rgba(127,137,152,.3)}',
      '.dshPip-history{position:absolute;left:0;right:0;bottom:0;display:flex;gap:4px;padding:6px;',
      'background:rgba(16,18,21,.82);overflow-x:auto}',
      '.dshPip-thumb{flex:0 0 auto;width:76px;height:48px;padding:0;border:1px solid rgba(255,255,255,.2);',
      'border-radius:4px;background:#000;overflow:hidden;cursor:pointer;opacity:.8}',
      '.dshPip-thumb:hover{opacity:1;border-color:rgba(255,255,255,.55)}',
      '.dshPip-thumb img{display:block;width:100%;height:100%;object-fit:cover;object-position:center top;',
      'pointer-events:none}',
      '.dshPip-liveBack{position:absolute;top:6px;left:6px;height:22px;padding:0 8px;border:0;',
      'border-radius:999px;background:rgba(16,18,21,.8);color:#fff;font:inherit;font-size:11px;cursor:pointer}',
      '.dshPip-session{flex:0 1 auto;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'padding:1px 6px;border-radius:999px;background:rgba(127,137,152,.16);',
      'color:var(--dsw-alias-label-secondary,#5d6470);font-size:10px}',
      '.dshPip-footer{flex:0 0 auto;display:flex;align-items:center;gap:8px;height:24px;padding:0 22px 0 10px;',
      'box-sizing:border-box;background:var(--dsw-alias-bg-layer-1,#f6f7f9);',
      'border-top:1px solid var(--dsw-alias-border-l1,rgba(15,17,22,.08));font-size:11px}',
      '.dshPip-url{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'color:var(--dsw-alias-label-secondary,#5d6470);user-select:text;-webkit-user-select:text;cursor:text}',
      '.dshPip-hint{flex:0 0 auto;color:var(--dsw-alias-label-secondary,#8b93a1)}',
      '.dshPip-resizer{position:absolute;right:0;bottom:0;width:20px;height:20px;cursor:nwse-resize;',
      'touch-action:none;opacity:.65;background:linear-gradient(135deg,transparent 0 52%,',
      'var(--dsw-alias-border-l2,rgba(15,17,22,.3)) 52% 62%,transparent 62% 70%,',
      'var(--dsw-alias-border-l2,rgba(15,17,22,.3)) 70% 80%,transparent 80%)}',
      '.dshPip-resizer:hover{opacity:1}',
      '.dshPip-retry{margin-top:2px;height:24px;padding:0 10px;border:1px solid rgba(255,255,255,.28);',
      'border-radius:6px;background:rgba(255,255,255,.08);color:#e6eaf0;font-size:11px;line-height:22px;',
      'cursor:pointer}',
      '.dshPip-retry:hover{background:rgba(255,255,255,.16)}',
      '.dshPipMenuItem{display:flex;align-items:center;gap:8px;width:100%;height:28px;padding:0 8px;',
      'border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary,#16181d);',
      'font-size:12px;text-align:left;cursor:pointer;white-space:nowrap}',
      '.dshPipMenuItem:hover{background:rgba(127,137,152,.18)}',
    ].join('');

    // ---------------------------------------------------------------------
    // Component
    // ---------------------------------------------------------------------

    /**
     * The floating window.
     *
     * @param props - composed slot props: `t` from the locale seat and
     *   `openInSidebar` from this plugin's own injection.
     */
    function BrowserPip(props) {
      const seat = props === undefined || props === null ? {} : props;
      const copy = makeCopy(seat.t);

      const initial = React.useMemo(loadPrefs, []);
      const [geometry, setGeometry] = React.useState(initial.geometry);
      const geometryRef = React.useRef(initial.geometry);
      const [collapsed, setCollapsed] = React.useState(initial.collapsed);
      const collapsedRef = React.useRef(initial.collapsed);
      const [pinned, setPinned] = React.useState(false);
      const pinnedRef = React.useRef(false);
      const [closed, setClosed] = React.useState(false);
      const closedRef = React.useRef(false);
      const [host, setHost] = React.useState(null);
      const hostRef = React.useRef(null);
      const hostSigRef = React.useRef('');
      const [compat, setCompat] = React.useState('unknown');
      /** Which browser source is feeding the window: the shared plugin or our own. */
      const [source, setSource] = React.useState(null);
      const [frame, setFrame] = React.useState(null);
      /** The last few seen frames, newest first; memory only, cleared per tab. */
      const [history, setHistory] = React.useState([]);
      const [historyOpen, setHistoryOpen] = React.useState(false);
      /** Index into `history` when the user is looking at the past instead of live. */
      const [historyIndex, setHistoryIndex] = React.useState(null);
      /** When the newest frame arrived; null before the first one. */
      const [frameAt, setFrameAt] = React.useState(null);
      /** Frame timestamps live in a ref too: the watchdog runs on a timer, not a render. */
      const frameAtRef = React.useRef(null);
      const recoveredAtRef = React.useRef(0);
      const [streamNonce, setStreamNonce] = React.useState(0);
      const [, bumpFrameAge] = React.useState(0);
      const [trace, setTrace] = React.useState(null);
      /** The intervention bar, and the sentence being prepared for the agent. */
      const [interveneOpen, setInterveneOpen] = React.useState(false);
      /** The page picker under the tab badge. */
      const [tabsOpen, setTabsOpen] = React.useState(false);
      const [draftText, setDraftText] = React.useState('');
      const [stopArmed, setStopArmed] = React.useState(false);
      const [flash, setFlash] = React.useState(null);
      /** Pick mode: a click on the picture names an element for the agent. */
      const [pickMode, setPickMode] = React.useState(false);
      const [pickResult, setPickResult] = React.useState(null);
      const frameRef = React.useRef(null);
      /** Newest still picture from the rest of the machine, if any. */
      const [pcSnap, setPcSnap] = React.useState(pcChannel.snapshot);
      const [streamError, setStreamError] = React.useState(null);
      const [status, setStatus] = React.useState('closed');
      const [dragging, setDragging] = React.useState(false);
      const [resizing, setResizing] = React.useState(false);
      const [nativePipOpen, setNativePipOpen] = React.useState(false);
      /** Bumped by the host theme switching, so both documents repaint. */
      const [themeTick, setThemeTick] = React.useState(0);
      /** Which always-on-top channel is in force: 'page' | 'document' | 'video'. */
      const [pinMode, setPinMode] = React.useState('page');
      const [, bumpActivityTick] = React.useState(0);
      const dragRef = React.useRef(null);
      const dragMovedRef = React.useRef(false);
      const resizeRef = React.useRef(null);
      const streamRef = React.useRef(null);
      const activityRef = React.useRef(Date.now());
      const nativePipRef = React.useRef(null);
      const videoPipRef = React.useRef(null);

      /** Write the current window state; a blocked store must not break the window. */
      function persist() {
        try {
          window.localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              x: geometryRef.current.x,
              y: geometryRef.current.y,
              w: geometryRef.current.w,
              h: geometryRef.current.h,
              collapsed: collapsedRef.current,
            }),
          );
        } catch {
          /* ignore a full or blocked localStorage */
        }
      }

      function applyGeometry(next) {
        geometryRef.current = next;
        setGeometry(next);
      }

      function applyCollapsed(value) {
        collapsedRef.current = value;
        setCollapsed(value);
        persist();
      }

      /**
       * Remember that something worth watching just happened.
       *
       * The timestamp lives in a ref so frames do not queue renders, but coming
       * back from idle has to re-render the gate — otherwise a hidden window
       * would never be re-evaluated, no matter what the agent did next.
       */
      function markActivity() {
        const now = Date.now();
        const wasIdle = now - activityRef.current >= ACTIVITY_WINDOW_MS;
        activityRef.current = now;
        if (wasIdle) bumpActivityTick((n) => n + 1);
      }

      /**
       * Put the window on top for real, or for this page only.
       *
       * A small always-on-top window stays over other applications, and that is
       * a different capability from an in-page layer: only a top-level window can
       * outlive the harness being unfocused. When the engine offers Document
       * Picture-in-Picture the pin opens such a window; otherwise it falls back
       * to the in-page layer, and the tooltip says so instead of pretending.
       */
      async function applyPinned(value) {
        if (!value) {
          await closeFloatingWindows();
          pinnedRef.current = false;
          setPinned(false);
          setPinMode('page');
          return;
        }
        markActivity();
        const mode = await openFloatingWindow();
        // Either OS window can be dismissed while the request is in flight; the
        // handlers clear the pin in that case, and re-setting it here would leave
        // a pinned state with nothing floating.
        if (mode !== 'page' && nativePipRef.current === null && videoPipRef.current === null) return;
        pinnedRef.current = true;
        setPinned(true);
        setPinMode(mode);
        if (mode === 'page') {
          reportOnce('floating-unavailable', new Error('no always-on-top window API is available here'));
        } else if (mode === 'video') {
          // The OS window shows whatever the canvas last had; ask for a fresh one.
          const handle = streamRef.current;
          if (handle !== null) handle.send({ v: UPSTREAM.protocol, kind: 'request-frame' });
        }
      }

      /**
       * Put the picture above other applications, best channel first.
       *
       * Document PiP carries the whole window (controls included) but Electron
       * builds do not always expose it; video PiP is older and widely available
       * and carries just the picture. Falling back to the page layer is the last
       * resort and is reported honestly, never passed off as floating.
       */
      async function openFloatingWindow() {
        if (nativePipRef.current !== null) return 'document';
        if (videoPipRef.current !== null) return 'video';
        if (isDesktopShell()) {
          if (frame !== null && videoPipSupported() && (await enterVideoPip())) return 'video';
          if (nativePipSupported() && (await enterNativePip())) return 'document';
        } else {
          if (nativePipSupported() && (await enterNativePip())) return 'document';
          if (frame !== null && videoPipSupported() && (await enterVideoPip())) return 'video';
        }
        return 'page';
      }

      /** Open the video PiP window and keep the canvas fed with the latest frame. */
      async function enterVideoPip() {
        if (!videoPipSupported()) return false;
        const mount = mountVideoPip(() => {
          videoPipRef.current = null;
          pinnedRef.current = false;
          setPinned(false);
          setPinMode('page');
          // Closing the OS window is an exit, not a pause: tear the hidden
          // canvas/video pair down with it or every pin leaves a live element.
          void mount.stop();
        });
        videoPipRef.current = mount;
        if (frame !== null) mount.paint('data:image/jpeg;base64,' + frame.data);
        try {
          const opened = await mount.start();
          if (opened) return true;
        } catch (error) {
          reportOnce('video-pip-request', error);
        }
        videoPipRef.current = null;
        await mount.stop();
        return false;
      }

      /** Close whichever OS window is open. */
      async function closeFloatingWindows() {
        const video = videoPipRef.current;
        videoPipRef.current = null;
        if (video !== null) await video.stop();
        closeNativePip();
      }

      /** Open the OS-level window and start mirroring the picture into it. */
      async function enterNativePip() {
        if (!nativePipSupported()) return false;
        if (nativePipRef.current !== null) return true;
        let pipWindow;
        try {
          pipWindow = await window.documentPictureInPicture.requestWindow({
            width: Math.max(MIN_W, Math.round(geometryRef.current.w)),
            height: Math.max(MIN_H, Math.round(geometryRef.current.h)),
          });
        } catch (error) {
          reportOnce('native-pip-request', error);
          return false;
        }
        const controller = mountNativePip(pipWindow, copy, {
          onUnpin: () => {
            pinnedRef.current = false;
            setPinned(false);
            closeNativePip();
          },
          onClose: () => {
            pinnedRef.current = false;
            setPinned(false);
            closeNativePip();
            applyClosed(true);
          },
        });
        nativePipRef.current = { pipWindow, controller };
        // The OS window can be closed by its own frame or by the user; both mean
        // "stop floating" and the in-page window comes back.
        pipWindow.addEventListener('pagehide', () => {
          if (nativePipRef.current !== null && nativePipRef.current.pipWindow === pipWindow) {
            nativePipRef.current = null;
          }
          setNativePipOpen(false);
          pinnedRef.current = false;
          setPinned(false);
        });
        setNativePipOpen(true);
        return true;
      }

      /** Close the OS-level window, if any. */
      function closeNativePip() {
        const current = nativePipRef.current;
        nativePipRef.current = null;
        setNativePipOpen(false);
        if (current === null) return;
        try {
          current.controller.destroy();
          current.pipWindow.close();
        } catch {
          /* closing an already-closed window is not a failure */
        }
      }

      /** Alias kept for the unpin path, which only ever closes. */
      function leaveNativePip() {
        closeNativePip();
      }

      /** Ask the host for a fresh frame and drop a dead socket. */
      function retryStream() {
        markActivity();
        setStreamError(null);
        const handle = streamRef.current;
        if (handle === null) return;
        handle.restart();
        window.setTimeout(() => {
          const alive = streamRef.current;
          if (alive !== null) alive.send({ v: UPSTREAM.protocol, kind: 'request-frame' });
        }, SWITCH_FRAME_DELAY_MS);
      }

      /**
       * Hide the window, or bring it back.
       *
       * The dismissed flag is deliberately not persisted. The window is there
       * while the browser is being driven, and a click
       * takes it off the screen completely — no leftover pill, no second control
       * to dismiss. It returns by itself the next time the agent uses the browser
       * (a tool action or a new watched tab), because that is when it is needed
       * again; a reload is also a fresh look and starts undismissed.
       */
      function applyClosed(value) {
        closedRef.current = value;
        setClosed(value);
        if (value) {
          setFrame(null);
          setTrace(null);
        }
      }

      /**
       * Adopt a state document, whoever fetched it.
       *
       * A new watched tab while the window is dismissed means the agent opened
       * something, so the window earns its place back instead of leaving the user
       * with a closed panel and a browser running out of sight.
       */
      function applyHost(next) {
        const previous = hostRef.current;
        hostRef.current = next;
        hostSigRef.current = stateSig(next);
        setHost(next);
        // A change of watched tab is activity in its own right: the agent opened
        // or switched to something. Counting it here is what lets a tab change
        // reopen a dismissed window even when it arrives without a tool trace
        // (a page opening its own tab), and it keeps the idle deadline honest.
        const tabChanged =
          previous !== null && next !== null && previous.activeTabId !== next.activeTabId;
        if (tabChanged) markActivity();
        if (closedRef.current && next !== null && (previous === null || tabChanged)) {
          applyClosed(false);
        }
      }

      // Poll the read-only state document: it decides whether a browser exists at
      // all, so the socket is opened only after the agent actually started one.
      React.useEffect(() => {
        let disposed = false;
        let timer = null;
        const tick = async () => {
          timer = null;
          let next = null;
          let verdict = 'unavailable';
          try {
            // The shared plugin first. A disabled plugin answers 401 from the
            // gateway rather than 404, so any non-ok answer (or a thrown fetch)
            // means "try the browser this plugin hosts itself".
            let kind = 'upstream';
            let response = null;
            try {
              response = await fetch(UPSTREAM.statePath, {
                headers: { accept: 'application/json' },
                cache: 'no-store',
              });
            } catch {
              response = null;
            }
            if (response === null || !response.ok) {
              kind = 'self';
              try {
                response = await fetch(UPSTREAM.selfStatePath, {
                  headers: { accept: 'application/json' },
                  cache: 'no-store',
                });
              } catch {
                response = null;
              }
            }
            if (response === null) {
              verdict = 'unavailable';
              kind = null;
            } else if (!response.ok) {
              // Neither source exists: nothing to mirror.
              verdict = 'missing';
              kind = null;
            } else {
              const body = await response.json();
              next = normalizeState(body !== null && typeof body === 'object' ? body.state : null);
              verdict = next === null ? 'incompatible' : 'ready';
              if (next === null) kind = null;
            }
            setSource(kind);
          } catch {
            verdict = 'unavailable';
            next = null;
          }
          if (disposed) return;
          setCompat((previous) => (previous === verdict ? previous : verdict));
          if (verdict === 'missing') {
            noteOnce(
              'upstream-missing',
              'nothing to mirror: install ' +
                UPSTREAM.packageName +
                ' to give this window a browser to watch (see README: 前置依赖)',
            );
          }
          if (verdict === 'incompatible') {
            reportOnce(
              'upstream-contract',
              new Error(
                'GET ' +
                  UPSTREAM.statePath +
                  ' answered with a document this build does not understand; the contract was verified against ' +
                  UPSTREAM.packageName +
                  '@' +
                  UPSTREAM.testedVersion,
              ),
            );
          }
          const signature = stateSig(next);
          if (signature !== hostSigRef.current) applyHost(next);
          timer = window.setTimeout(tick, next !== null && next.running ? POLL_LIVE_MS : POLL_IDLE_MS);
        };
        tick();
        return () => {
          disposed = true;
          if (timer !== null) window.clearTimeout(timer);
        };
      }, []);

      // A still picture from computer use or any other tool is also something to
      // watch: it arms the same activity window the browser frames do.
      React.useEffect(
        () =>
          pcChannel.subscribe((next) => {
            setPcSnap(next);
            if (next !== null) markActivity();
          }),
        [],
      );

      const activeTabId = host === null ? null : host.activeTabId;
      const live = host !== null && host.running && host.tabs.length > 0;

      // One subscription per running browser. The socket stays attached while the
      // window is dismissed, because `action` messages are exactly what tells us
      // the agent is working again; a static page costs no frames at all.
      React.useEffect(() => {
        if (!live) {
          setStatus('closed');
          return undefined;
        }
        const handle = connectStream({
          onStatus: (next) => setStatus(next),
          onState: (next) => applyHost(next),
          onFrame: (next) => {
            if (closedRef.current) return;
            markActivity();
            setStreamError(null);
            setFrame(next);
            setFrameAt(Date.now());
            frameAtRef.current = Date.now();
            setHistory((previous) => {
              const entry = { src: 'data:image/jpeg;base64,' + next.data, at: Date.now() };
              return [entry, ...previous].slice(0, HISTORY_LIMIT);
            });
          },
          onAction: (next) => {
            markActivity();
            // The agent just touched the browser: needed again.
            if (closedRef.current) applyClosed(false);
            setTrace(next);
          },
          onPick: (next) => {
            markActivity();
            setPickMode(false);
            if (next.ok === true && next.ref !== null) {
              setPickResult(next);
            } else {
              setPickResult(null);
              flashFor(next.message.length > 0 ? next.message : copy('pick.failed'));
            }
          },
          onError: (next) =>
            setStreamError((previous) => ({
              code: next.code,
              message: next.message,
              at: Date.now(),
              // Same failure repeating: count it instead of pretending it is new.
              count: previous !== null && previous.code === next.code ? previous.count + 1 : 1,
            })),
          onIncompatible: (detail) => {
            setCompat('incompatible');
            reportOnce('upstream-protocol', new Error(detail));
          },
        }, source === 'self' ? UPSTREAM.selfSocketPath : UPSTREAM.socketPath);
        streamRef.current = handle;
        return () => {
          streamRef.current = null;
          handle.close();
        };
      }, [live, source, streamNonce]);

      // A frozen screencast looks exactly like a static page after a while. A
      // screencast that has been silent for 30s gets one explicit frame request;
      // if that changes nothing, the socket is rebuilt (cheap, and it also heals
      // a half-open connection the browser never closed).
      React.useEffect(() => {
        if (!live || closed) return undefined;
        const timer = window.setInterval(() => {
          const at = frameAtRef.current;
          if (at === null) return;
          if (Date.now() - at < 30000) return;
          if (Date.now() - recoveredAtRef.current < 20000) return;
          recoveredAtRef.current = Date.now();
          const handle = streamRef.current;
          if (handle !== null) {
            try {
              handle.send({ v: UPSTREAM.protocol, kind: 'request-frame' });
            } catch (error) {
              reportOnce('watchdog-frame', error);
            }
          }
          setStreamNonce((value) => value + 1);
        }, 5000);
        return () => window.clearInterval(timer);
      }, [live, closed]);

      // The picture on screen belongs to the watched tab, so a different tab
      // invalidates it: clear it here and request a fresh frame below.
      React.useEffect(() => {
        setFrame(null);
        setTrace(null);
        setStreamError(null);
        setHistory([]);
        setHistoryOpen(false);
        setHistoryIndex(null);
        setFrameAt(null);
      }, [activeTabId]);

      // A static page produces no frame on its own, so ask for one whenever the
      // window becomes visible on a tab it has not shown yet: first connect,
      // watched-tab change, or coming back from a dismissal.
      React.useEffect(() => {
        if (!live || closed) return undefined;
        const timer = window.setTimeout(() => {
          const handle = streamRef.current;
          if (handle !== null) handle.send({ v: UPSTREAM.protocol, kind: 'request-frame' });
        }, SWITCH_FRAME_DELAY_MS);
        return () => window.clearTimeout(timer);
      }, [live, closed, activeTabId]);

      // Keep the window inside a viewport that changed under it.
      React.useEffect(() => {
        const onResize = () => applyGeometry(clampGeometry(geometryRef.current));
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
      }, []);

      // Follow the theme. The shell records its choice on <html data-ds-theme-source>
      // and may track the system preference itself, so both signals are watched;
      // the in-page window follows the tokens by itself, the OS window is repainted
      // through refreshTheme below.
      React.useEffect(() => {
        const bump = () => setThemeTick((n) => n + 1);
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const observer = new MutationObserver(bump);
        try {
          observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-ds-theme-source', 'class', 'style', 'data-theme'],
          });
        } catch {
          /* an environment without MutationObserver still gets the media query */
        }
        media.addEventListener?.('change', bump);
        return () => {
          observer.disconnect();
          media.removeEventListener?.('change', bump);
        };
      }, []);

      // Push the repaint into the floating document after a theme change.
      React.useEffect(() => {
        const current = nativePipRef.current;
        if (current === null) return;
        current.controller.refreshTheme();
      }, [themeTick]);

      // Age the picture visibly. A screencast only pushes on change, so a frozen
      // frame and a healthy static page look identical; DevTools solves the same
      // problem with an explicit "tab is inactive" layer instead of leaving the
      // last frame to be trusted. Five seconds is fine-grained enough to notice.
      React.useEffect(() => {
        const timer = window.setInterval(() => bumpFrameAge((n) => n + 1), 5000);
        return () => window.clearInterval(timer);
      }, []);

      // The activity deadline has to be re-evaluated while nothing happens, or a
      // window left on screen after an abandoned task would never go away.
      React.useEffect(() => {
        const timer = window.setInterval(() => bumpActivityTick((n) => n + 1), ACTIVITY_TICK_MS);
        return () => window.clearInterval(timer);
      }, []);

      // A sidebar tab menu can summon the window; the two seats share no props,
      // so this channel is the whole hand-off.
      React.useEffect(
        () =>
          pipChannel.subscribe(() => {
            if (pinnedRef.current) applyPinned(false);
            markActivity();
            applyClosed(false);
            if (collapsedRef.current) applyCollapsed(false);
          }),
        [],
      );

      // The menu item only offers itself when there is a picture to bring back.
      React.useEffect(() => {
        pipChannel.hasPicture = host !== null && host.running && host.tabs.length > 0 && compat !== 'incompatible';
      }, [host, compat]);

      function onHeaderPointerDown(event) {
        if (event.button !== 0) return;
        markActivity();
        dragMovedRef.current = false;
        const target = event.target;
        if (target !== null && typeof target.closest === 'function' && target.closest('button, [data-pip-control]') !== null) {
          return;
        }
        const box = geometryRef.current;
        event.preventDefault();
        dragRef.current = {
          pointerId: event.pointerId,
          offsetX: event.clientX - box.x,
          offsetY: event.clientY - box.y,
        };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* capture is a nicety; the handlers still work without it */
        }
        setDragging(true);
      }

      function onHeaderPointerMove(event) {
        const drag = dragRef.current;
        if (drag === null || drag.pointerId !== event.pointerId) return;
        event.preventDefault();
        dragMovedRef.current = true;
        const box = geometryRef.current;
        const size = collapsedRef.current ? { w: CHIP_W, h: CHIP_H } : { w: box.w, h: box.h };
        applyGeometry(
          clampPositionIn(
            {
              ...box,
              x: event.clientX - drag.offsetX,
              y: event.clientY - drag.offsetY,
            },
            size,
          ),
        );
      }

      function onHeaderPointerEnd(event) {
        const drag = dragRef.current;
        if (drag === null) return;
        dragRef.current = null;
        setDragging(false);
        try {
          event.currentTarget.releasePointerCapture(drag.pointerId);
        } catch {
          /* nothing to release */
        }
        persist();
      }

      /**
       * Double-click on the title bar toggles the chip.
       *
       * A drag ends with a pointerup and can still be followed by a dblclick, so
       * the movement latch decides: only a press that never moved counts.
       */
      function onHeaderDoubleClick(event) {
        if (dragMovedRef.current) return;
        const target = event.target;
        if (target !== null && typeof target.closest === 'function' && target.closest('[data-pip-control]') !== null) {
          return;
        }
        markActivity();
        applyCollapsed(!collapsedRef.current);
      }

      function onResizePointerDown(event) {
        if (event.button !== 0) return;
        markActivity();
        const box = geometryRef.current;
        event.preventDefault();
        event.stopPropagation();
        resizeRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          w: box.w,
          h: box.h,
        };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* capture is a nicety */
        }
        setResizing(true);
      }

      function onResizePointerMove(event) {
        const resize = resizeRef.current;
        if (resize === null || resize.pointerId !== event.pointerId) return;
        event.preventDefault();
        applyGeometry(
          clampPosition(
            clampSize({
              ...geometryRef.current,
              w: resize.w + (event.clientX - resize.startX),
              h: resize.h + (event.clientY - resize.startY),
            }),
          ),
        );
      }

      function onResizePointerEnd(event) {
        const resize = resizeRef.current;
        if (resize === null) return;
        resizeRef.current = null;
        setResizing(false);
        try {
          event.currentTarget.releasePointerCapture(resize.pointerId);
        } catch {
          /* nothing to release */
        }
        persist();
      }

      function openInSidebar() {
        if (typeof seat.openInSidebar !== 'function') return;
        let opened = false;
        try {
          opened = seat.openInSidebar() !== false;
        } catch (error) {
          reportOnce('open-in-sidebar', error);
        }
        // The expanded column takes the frame's right edge, which is exactly
        // where this window sits; give it up to the chip so the panel it just
        // opened is not covered by the window that opened it.
        if (opened) applyCollapsed(true);
      }

      // Every branch ships the component-local stylesheet: the sheet is also what
      // styles the sidebar menu item, which renders even when no window does.
      const styles = h('style', { key: 'styles', 'data-dsh-plugin': PLUGIN_ID }, CSS_TEXT);
      const stylesOnly = h(React.Fragment, null, styles);

      // Everything both presentations paint is derived once here, before any
      // early return, so the floating window can be painted from the same values
      // the in-page window shows.
      const hasBrowser = host !== null && host.running && host.tabs.length > 0;
      /** A picture exists when the browser runs or a machine snapshot arrived. */
      const hasPicture = hasBrowser || pcSnap !== null;
      const activeTab =
        host === null
          ? null
          : host.tabs.find((tab) => tab.id === activeTabId) ?? host.tabs[host.tabs.length - 1] ?? null;
      const snapshotLabel =
        pcSnap === null ? null : copy('source.pc') + ' · ' + pcSnap.tool + ' · ' + formatClock(pcSnap.at);
      const pageTitle =
        activeTab !== null
          ? activeTab.title.length > 0
            ? activeTab.title
            : activeTab.url.length > 0
              ? activeTab.url
              : copy('untitled')
          : pcSnap !== null
            ? pcSnap.tool
            : copy('untitled');
      const pageUrl = activeTab === null ? '' : activeTab.url;
      const loading = status !== 'open' || (activeTab !== null && activeTab.loading);
      const dotState = status !== 'open' ? 'idle' : loading ? 'warn' : 'ok';
      const statusLabel = copy(
        status === 'open' ? (loading ? 'status.loading' : 'status.live') : 'status.' + status,
      );
      const nativePipView = {
        pageTitle,
        url: pageUrl,
        dotState,
        frameSrc:
          frame !== null
            ? 'data:image/jpeg;base64,' + frame.data
            : pcSnap === null
              ? null
              : pcSnap.src,
        emptyText: streamError !== null ? copy('error.title') : copy('waiting'),
      };
      // Whose page is this? The host owns one browser, so two projects can share
      // it and the only way to tell them apart is the tab's owning session.
      const watchedSessionId = activeTab !== null ? activeTab.sessionId : undefined;

      /** Short-lived status line for the intervention bar. */
      function flashFor(text) {
        setFlash(text);
        window.setTimeout(() => setFlash(null), 2200);
      }

      /**
       * Bring the borrowed browser window to the front.
       *
       * Only a headful owner has a window; the host answers `ok:false` when it
       * does not, and that is surfaced instead of pretending the click worked.
       */
      async function focusBrowserWindow() {
        markActivity();
        try {
          const response = await fetch('/api/ai-work-pip-browser/focus-window', { method: 'POST' });
          const body = await response.json().catch(() => null);
          if (!response.ok || body === null || body.ok !== true) flashFor(copy('window.unavailable'));
        } catch {
          flashFor(copy('window.unavailable'));
        }
      }

      /**
       * Ask the host to display another tab.
       *
       * Upstream treats a person's pick as a pin: the panels stop following the
       * agent until that tab closes, which is exactly what picking a page means.
       */
      function selectTab(tabId) {
        markActivity();
        setTabsOpen(false);
        const handle = streamRef.current;
        if (handle === null) {
          flashFor(copy('tabs.unavailable'));
          return;
        }
        try {
          handle.send({ v: UPSTREAM.protocol, kind: 'select-tab', tabId });
        } catch (error) {
          reportOnce('select-tab', error);
        }
      }

      /** Close one browser tab; the host re-broadcasts state afterwards. */
      function closeTab(tabId) {
        markActivity();
        const handle = streamRef.current;
        if (handle === null) return;
        try {
          handle.send({ v: UPSTREAM.protocol, kind: 'close-tab', tabId });
        } catch (error) {
          reportOnce('close-tab', error);
        }
      }

      // Open the menu with the current page focused, so arrows work immediately.
      React.useEffect(() => {
        if (!tabsOpen) return;
        const menu = document.querySelector('.dshPip-tabMenu');
        if (menu === null) return;
        const target = menu.querySelector('.dshPip-tabItem[data-active="true"]') ?? menu.querySelector('.dshPip-tabItem');
        if (target !== null) {
          try {
            target.focus();
          } catch {
            /* focus is a nicety */
          }
        }
      }, [tabsOpen]);

      // A menu that only closes on its own button feels broken; any click outside
      // (including a drag of the header) dismisses it.
      React.useEffect(() => {
        if (!tabsOpen) return undefined;
        const onOutside = (event) => {
          const target = event.target;
          if (target === null || typeof target.closest !== 'function') {
            setTabsOpen(false);
            return;
          }
          if (target.closest('.dshPip-tabMenu') !== null || target.closest('[data-pip-tabs]') !== null) return;
          setTabsOpen(false);
        };
        document.addEventListener('pointerdown', onOutside, true);
        return () => document.removeEventListener('pointerdown', onOutside, true);
      }, [tabsOpen]);

      /** Put the sentence in the agent's draft and ask the session to send it. */
      function sendDraft() {
        const text = draftText.trim();
        if (text.length === 0) return;
        const actions = interventionChannel.actions;
        if (actions === null) {
          flashFor(copy('intervene.unavailable'));
          return;
        }
        try {
          actions.setDraft(text);
          actions.submit();
          setDraftText('');
          setInterveneOpen(false);
          flashFor(copy('intervene.sent'));
        } catch (error) {
          reportOnce('intervene-send', error);
          flashFor(copy('intervene.unavailable'));
        }
      }

      /** Map a click on the picture to a 0..1 point of the drawn frame. */
      function pickPoint(event) {
        const image = frameRef.current;
        if (image === null) return null;
        const rect = image.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const width = frame !== null && frame.width > 0 ? frame.width : 1280;
        const height = frame !== null && frame.height > 0 ? frame.height : 800;
        const scale = Math.min(rect.width / width, rect.height / height);
        if (!Number.isFinite(scale) || scale <= 0) return null;
        const left = rect.left + (rect.width - width * scale) / 2;
        const top = rect.top;
        const fx = (event.clientX - left) / (width * scale);
        const fy = (event.clientY - top) / (height * scale);
        if (fx < 0 || fy < 0 || fx > 1 || fy > 1) return null;
        return { fx: Math.round(fx * 10000) / 10000, fy: Math.round(fy * 10000) / 10000 };
      }

      function onPickClick(event) {
        event.stopPropagation();
        const point = pickPoint(event);
        const handle = streamRef.current;
        if (point === null || handle === null) {
          setPickMode(false);
          if (point !== null) flashFor(copy('tabs.unavailable'));
          return;
        }
        try {
          handle.send({ v: UPSTREAM.protocol, kind: 'pick', ...point });
        } catch (error) {
          reportOnce('pick', error);
          setPickMode(false);
        }
      }

      /** Send the picked element to the agent as one sentence. */
      /** A page address short enough for one sentence (data: URLs are huge). */
      function shortUrl(url) {
        if (url.length === 0) return '-';
        if (url.startsWith('data:')) return 'data: 页面';
        if (url.startsWith('blob:')) return 'blob: 页面';
        return url.length > 120 ? url.slice(0, 120) + '…' : url;
      }

      function pickToAgent() {
        if (pickResult === null || pickResult.ref === null) return;
        const actions = interventionChannel.actions;
        if (actions === null) {
          flashFor(copy('intervene.unavailable'));
          return;
        }
        const line = copy('pick.template')
          .replace('{ref}', pickResult.ref)
          .replace('{tag}', pickResult.tag)
          .replace('{text}', pickResult.text.length > 0 ? pickResult.text : '-')
          .replace('{url}', shortUrl(pageUrl));
        try {
          actions.setDraft(line);
          actions.submit();
          setPickResult(null);
          flashFor(copy('intervene.sent'));
        } catch (error) {
          reportOnce('pick-send', error);
          flashFor(copy('intervene.unavailable'));
        }
      }

      /** Stop is a two-step action: the first click only arms it. */
      function stopRun() {
        if (!stopArmed) {
          setStopArmed(true);
          window.setTimeout(() => setStopArmed(false), 4000);
          return;
        }
        setStopArmed(false);
        const targetSessionId =
          watchedSessionId ?? (interventionChannel.actions === null ? undefined : interventionChannel.actions.sessionId);
        if (targetSessionId === undefined || typeof seat.cancelRun !== 'function') {
          flashFor(copy('intervene.unavailable'));
          return;
        }
        try {
          seat.cancelRun(targetSessionId);
          flashFor(copy('intervene.stopped'));
        } catch (error) {
          reportOnce('intervene-stop', error);
          flashFor(copy('intervene.unavailable'));
        }
      }
      const sessionInfo =
        watchedSessionId !== undefined && typeof seat.sessionInfo === 'function'
          ? seat.sessionInfo(watchedSessionId)
          : null;
      const tabSessions =
        host === null
          ? []
          : [
              ...new Set(
                host.tabs
                  .map((tab) => tab.sessionId)
                  .filter((id) => typeof id === 'string' && id.length > 0),
              ),
            ];
      const sessionLabel = (() => {
        if (watchedSessionId === undefined) return null;
        const title =
          sessionInfo !== null && typeof sessionInfo.title === 'string' && sessionInfo.title.length > 0
            ? sessionInfo.title
            : null;
        // A lone session with no title needs no badge; the interesting case is
        // either "there are several" or "we can name it".
        if (title === null && tabSessions.length < 2) return null;
        return title !== null ? title : watchedSessionId.slice(-6);
      })();
      const sessionHint =
        sessionInfo === null
          ? watchedSessionId
          : [sessionInfo.title, sessionInfo.cwd, watchedSessionId]
              .filter((value) => typeof value === 'string' && value.length > 0)
              .join(' · ');

      /** Seconds since the newest frame; a static page just keeps counting. */
      const frameAge = frameAt === null ? null : Math.max(0, Math.floor((Date.now() - frameAt) / 1000));
      const stale = frameAge !== null && frameAge >= 15 && status === 'open' && streamError === null;

      /** A frame the user opened from the history strip, if any. */
      const pastFrame =
        historyIndex !== null && history[historyIndex] !== undefined ? history[historyIndex] : null;
      /** What the stage paints: the chosen past frame, or the live one. */
      // Whichever happened last wins: an agent driving a desktop app produces a
      // fresh computer-use screenshot, and showing the browser meanwhile would
      // hide exactly what the person wants to watch.
      // The browser only counts as "live" when a frame arrived recently: a stale
      // attach frame must not keep hiding a desktop the agent is driving.
      const browserLive = frameAt !== null && Date.now() - frameAt < 5000;
      const pcFresh =
        pcSnap !== null && !browserLive && Date.now() - pcSnap.at < PC_SNAPSHOT_WINDOW_MS;
      // A desktop snapshot older than this is not live: say so instead of showing
      // a still frame as if the agent were still working in it.
      const pcStale = pcFresh && pcSnap !== null && Date.now() - pcSnap.at > PC_SNAPSHOT_STALE_MS;
      const shownSource =
        pastFrame !== null
          ? pastFrame.src
          : pcFresh
            ? pcSnap.src
            : frame !== null
              ? 'data:image/jpeg;base64,' + frame.data
              : pcSnap === null
                ? null
                : pcSnap.src;
      /** Past the activity window, an idle browser does not deserve screen space. */
      const recentlyActive = Date.now() - activityRef.current < ACTIVITY_WINDOW_MS;

      // Keep the OS-level window painting from the same state as the in-page one.
      // No dependency list: the controller diffs the frame source itself, and the
      // few text nodes are cheaper to rewrite than a stale dependency is to debug.
      React.useEffect(() => {
        const current = nativePipRef.current;
        if (current === null) return;
        current.controller.update(nativePipView);
      });

      // Same for the video PiP: it paints from the canvas stream, not from React.
      React.useEffect(() => {
        const current = videoPipRef.current;
        if (current === null) return;
        current.paint(nativePipView.frameSrc);
      });

      // Nothing to show: no browser, a broken contract, gone idle, dismissed, or
      // floating in its own window. The stylesheet stays so the menu item keeps
      // its look either way.
      // While the picture floats in an OS window, the in-page window collapses to
      // its chip instead of vanishing: that chip is the only in-app sign that a
      // window is floating somewhere else, and the way to bring it back. A
      // page-level pin has no OS window, so it keeps the ordinary window.
      // Pinning also outranks the idle deadline, since the OS window it stands
      // for is never auto-closed.
      const chipPinned = pinned && pinMode !== 'page';
      if (!hasPicture || compat === 'incompatible' || closed) return stylesOnly;
      if (!recentlyActive && !pinned) return stylesOnly;

      const chipMode = collapsed || chipPinned;
      const width = chipMode ? CHIP_W : geometry.w;
      const height = chipMode ? CHIP_H : geometry.h;
      const style = {
        left: geometry.x + 'px',
        top: geometry.y + 'px',
        width: width + 'px',
        height: height + 'px',
        zIndex: pinned ? Z_INDEX_PINNED : Z_INDEX,
      };

      const controls = (children) => h('div', { key: 'controls', className: 'dshPip-controls' }, children);

      const button = (key, label, glyphChild, onClick, pressed) =>
        h(
          'button',
          {
            key,
            type: 'button',
            className: 'dshPip-button',
            title: label,
            'aria-label': label,
            'data-pip-control': 'true',
            ...(pressed === undefined
              ? {}
              : { 'aria-pressed': pressed ? 'true' : 'false', 'data-active': pressed ? 'true' : 'false' }),
            onClick,
          },
          glyphChild,
        );

      if (chipMode) {
        return h(
          React.Fragment,
          null,
          styles,
          h(
            'div',
            {
              key: 'chip',
              className: 'dshPip-root dshPip-collapsed',
              'data-dsh-plugin': PLUGIN_ID,
              'data-dsh-part': 'pip-chip',
              'data-pip-collapsed': 'true',
              'data-pip-dragging': dragging ? 'true' : 'false',
              style,
              title:
                statusLabel +
                ' · ' +
                (host === null
                  ? copy('source.pc')
                  : host.mode === 'cdp'
                    ? copy('mode.real')
                    : copy('mode.isolated')),
              tabIndex: 0,
              role: 'button',
              'aria-label': copy('action.expand') + ' · ' + pageTitle,
              onKeyDown: (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  markActivity();
                  applyCollapsed(false);
                } else if (event.key === 'Escape') {
                  if (tabsOpen) {
                    event.stopPropagation();
                    setTabsOpen(false);
                    return;
                  }
                  applyClosed(true);
                }
              },
              onPointerDown: onHeaderPointerDown,
              onPointerMove: onHeaderPointerMove,
              onPointerUp: onHeaderPointerEnd,
              onPointerCancel: onHeaderPointerEnd,
              onDoubleClick: onHeaderDoubleClick,
            },
            h('span', { key: 'dot', className: 'dshPip-dot', 'data-state': dotState }),
            h('span', { key: 'name', className: 'dshPip-name' }, copy('title')),
            controls([
              button('expand', copy('action.expand'), GLYPH.expand(), () => {
                if (pinnedRef.current) applyPinned(false);
                applyCollapsed(false);
              }),
              button('close', copy('action.close'), GLYPH.close(), () => {
                if (pinnedRef.current) applyPinned(false);
                applyClosed(true);
              }),
            ]),
          ),
        );
      }

      return h(
        React.Fragment,
        null,
        styles,
        h(
          'div',
          {
            key: 'window',
            className: 'dshPip-root',
            'data-dsh-plugin': PLUGIN_ID,
            'data-dsh-part': 'pip-window',
            'data-pip-source': pcFresh ? 'snapshot' : frame !== null ? 'browser' : pcSnap !== null ? 'snapshot' : 'none',
            'data-pip-collapsed': 'false',
            'data-pip-dragging': dragging ? 'true' : 'false',
            'data-pip-resizing': resizing ? 'true' : 'false',
            style,
            role: 'region',
            'aria-label': copy('title'),
            onKeyDown: (event) => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              // An open menu is the innermost thing Escape should close.
              if (tabsOpen) {
                setTabsOpen(false);
                return;
              }
              markActivity();
              applyClosed(true);
            },
          },
          h(
            'div',
            {
              key: 'header',
              className: 'dshPip-header',
              'data-dsh-part': 'pip-header',
              onPointerDown: onHeaderPointerDown,
              onPointerMove: onHeaderPointerMove,
              onPointerUp: onHeaderPointerEnd,
              onPointerCancel: onHeaderPointerEnd,
              onDoubleClick: onHeaderDoubleClick,
            },
            h('span', { key: 'dot', className: 'dshPip-dot', 'data-state': dotState }),
            (pcFresh || !hasBrowser) && pcSnap !== null
              ? h(
                  'span',
                  { key: 'state', className: 'dshPip-state', role: 'status', 'aria-live': 'polite' },
                  copy('source.pc'),
                )
              : status !== 'open'
                ? h(
                    'span',
                    { key: 'state', className: 'dshPip-state', role: 'status', 'aria-live': 'polite' },
                    statusLabel,
                  )
                : null,
            h('span', { key: 'name', className: 'dshPip-name' }, copy('title')),
            h('span', { key: 'page', className: 'dshPip-page', title: pageTitle }, pageTitle),
            host !== null && host.tabs.length > 1
              ? h(
                  'button',
                  {
                    key: 'tabs',
                    type: 'button',
                    className: 'dshPip-tabs',
                    title: copy('action.switchTab'),
                    'aria-haspopup': 'listbox',
                    'aria-expanded': tabsOpen ? 'true' : 'false',
                    'data-pip-tabs': 'true',
                    onClick: () => {
                      markActivity();
                      setTabsOpen((open) => !open);
                    },
                  },
                  '×' + host.tabs.length,
                )
              : null,
            controls([
              source === 'self'
                ? button('restart', copy('action.restart'), GLYPH.restart(), () => {
                    markActivity();
                    void fetch('/api/ai-work-pip-browser/restart', { method: 'POST' }).catch(() => {});
                  })
                : null,
              source === 'self' && typeof seat.openPipPane === 'function'
                ? button('pane', copy('action.openPane'), GLYPH.sidebar(), () => {
                    markActivity();
                    if (!seat.openPipPane()) flashFor(copy('window.unavailable'));
                  })
                : null,
              source === 'self' && shownSource !== null
                ? button('pick', copy('action.pick'), GLYPH.pick(), () => {
                    markActivity();
                    setPickResult(null);
                    setPickMode((value) => !value);
                  }, pickMode)
                : null,
              source === 'self' && host !== null && host.canFocusWindow
                ? button('focus-window', copy('action.focusWindow'), GLYPH.focus(), () => {
                    void focusBrowserWindow();
                  })
                : null,
              button(
                'pin',
                pinned
                  ? copy('action.unpin')
                  : nativePipSupported() || videoPipSupported()
                    ? copy('action.pin')
                    : copy('action.pinPage'),
                GLYPH.pin(),
                () => applyPinned(!pinned),
                pinned,
              ),
              button('collapse', copy('action.collapse'), GLYPH.collapse(), () => applyCollapsed(true)),
              // The right sidebar has no plugin tab slot: only the browser-view
              // plugin owns a tab there. Without it the control would look enabled
              // and do nothing, so it is simply absent.
              source === 'self'
                ? null
                : button('sidebar', copy('action.openSidebar'), GLYPH.sidebar(), openInSidebar),
              button('close', copy('action.close'), GLYPH.close(), () => applyClosed(true)),
            ]),
            tabsOpen && host !== null
              ? h(
                  'div',
                  {
                    key: 'tab-menu',
                    className: 'dshPip-tabMenu',
                    role: 'listbox',
                    'aria-label': copy('tabs'),
                    onKeyDown: (event) => {
                      const items = [...event.currentTarget.querySelectorAll('.dshPip-tabItem')];
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        setTabsOpen(false);
                        return;
                      }
                      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                      event.preventDefault();
                      const index = items.indexOf(document.activeElement);
                      const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
                      const target = items[(next + items.length) % items.length];
                      if (target !== undefined) target.focus();
                    },
                  },
                  host.tabs.map((tab) =>
                    h(
                      'div',
                      {
                        key: tab.id,
                        className: 'dshPip-tabRow',
                        'data-active': tab.id === host.activeTabId ? 'true' : 'false',
                      },
                      h(
                        'button',
                        {
                          type: 'button',
                          role: 'option',
                          className: 'dshPip-tabItem',
                          'data-active': tab.id === host.activeTabId ? 'true' : 'false',
                          'aria-selected': tab.id === host.activeTabId ? 'true' : 'false',
                          title: tab.url,
                          onClick: () => selectTab(tab.id),
                        },
                        tab.title.length > 0 ? tab.title : tab.url.length > 0 ? tab.url : copy('untitled'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dshPip-tabClose',
                          title: copy('action.closeTab'),
                          'aria-label': copy('action.closeTab'),
                          'data-pip-tab-close': 'true',
                          onClick: (event) => {
                            event.stopPropagation();
                            closeTab(tab.id);
                          },
                        },
                        '×',
                      ),
                    ),
                  ),
                  h('div', { key: 'hint', className: 'dshPip-tabHint' }, copy('tabs.hint')),
                )
              : null,
          ),
          h(
            'div',
            {
              key: 'stage',
              className: 'dshPip-stage',
              'data-dsh-part': 'pip-stage',
              'data-pip-loading': status !== 'open' || loading ? 'true' : 'false',
              title: copy('readonly'),
            },
            shownSource !== null
              ? h('img', {
                  key: 'frame',
                  className: pcStale ? 'dshPip-frame dshPip-frameStale' : 'dshPip-frame',
                  ref: frameRef,
                  src: shownSource,
                  alt: pageTitle,
                  draggable: false,
                  width: pastFrame === null && frame !== null && frame.width > 0 ? frame.width : undefined,
                  height: pastFrame === null && frame !== null && frame.height > 0 ? frame.height : undefined,
                })
              : h(
                  'div',
                  { key: 'placeholder', className: 'dshPip-placeholder' },
                  h('span', { key: 'label' }, streamError !== null ? copy('error.title') : copy('waiting')),
                  streamError !== null && streamError.message.length > 0
                    ? h(
                        'span',
                        { key: 'detail', className: 'dshPip-placeholderDetail' },
                        formatErrorTitle(streamError, copy),
                      )
                    : null,
                  h(
                    'button',
                    { key: 'retry', type: 'button', className: 'dshPip-retry', onClick: retryStream },
                    copy('action.retry'),
                  ),
                ),
            pickMode && shownSource !== null
              ? h('div', {
                  key: 'picker',
                  className: 'dshPip-picker',
                  title: copy('pick.hint'),
                  onClick: onPickClick,
                })
              : null,
            pickResult !== null
              ? h(
                  'div',
                  { key: 'pickbar', className: 'dshPip-pickBar' },
                  h(
                    'span',
                    { key: 'label', className: 'dshPip-pickText' },
                    (pickResult.adjusted === true ? '↳ ' : '') + '[' + pickResult.ref + '] ' + pickResult.tag + ' “' + pickResult.text + '”',
                  ),
                  h(
                    'button',
                    { key: 'send', type: 'button', className: 'dshPip-pickSend', onClick: pickToAgent },
                    copy('pick.send'),
                  ),
                  h(
                    'button',
                    { key: 'dismiss', type: 'button', className: 'dshPip-pickClose', onClick: () => setPickResult(null) },
                    '×',
                  ),
                )
              : null,
            frame === null && pcSnap !== null
              ? h('div', { key: 'source', className: 'dshPip-sourceBadge' }, snapshotLabel)
              : null,
            pastFrame !== null
              ? h(
                  'button',
                  {
                    key: 'live',
                    type: 'button',
                    className: 'dshPip-liveBack',
                    onClick: () => setHistoryIndex(null),
                  },
                  copy('action.live'),
                )
              : null,
            historyOpen && history.length > 0
              ? h(
                  'div',
                  { key: 'strip', className: 'dshPip-history' },
                  history.map((entry, index) =>
                    h(
                      'button',
                      {
                        key: index,
                        type: 'button',
                        className: 'dshPip-thumb',
                        title: formatClock(entry.at),
                        onClick: () => {
                          setHistoryIndex(index);
                          setHistoryOpen(false);
                        },
                      },
                      h('img', { src: entry.src, alt: '', draggable: false }),
                    ),
                  ),
                )
              : null,
            pcStale
              ? h(
                  'div',
                  { key: 'pcstale', className: 'dshPip-pcStale' },
                  h('span', { key: 'when' }, copy('pc.stale').replace('{t}', formatClock(pcSnap.at))),
                  pcSnap.step !== undefined && pcSnap.step.length > 0
                    ? h('span', { key: 'step', className: 'dshPip-pcStaleStep' }, copy('pc.lastStep').replace('{step}', pcSnap.step))
                    : null,
                )
              : null,
            stale
              ? h(
                  'div',
                  { key: 'stale', className: 'dshPip-staleBadge' },
                  copy('stale').replace('{n}', String(frameAge)),
                )
              : null,
            interveneOpen
              ? h(
                  'div',
                  { key: 'intervene-bar', className: 'dshPip-intervene' },
                  h('input', {
                    key: 'input',
                    className: 'dshPip-interveneInput',
                    value: draftText,
                    placeholder: copy('intervene.placeholder'),
                    onChange: (event) => setDraftText(event.target.value),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        sendDraft();
                      }
                    },
                  }),
                  h(
                    'button',
                    { key: 'send', type: 'button', className: 'dshPip-interveneButton', onClick: sendDraft },
                    copy('action.send'),
                  ),
                  h(
                    'button',
                    {
                      key: 'stop',
                      type: 'button',
                      className: 'dshPip-interveneButton',
                      'data-armed': stopArmed ? 'true' : 'false',
                      onClick: stopRun,
                    },
                    stopArmed ? copy('action.stopConfirm') : copy('action.stop'),
                  ),
                )
              : null,
            flash !== null ? h('div', { key: 'flash', className: 'dshPip-flash' }, flash) : null,
            // A failed command keeps the last frame on screen; say so rather
            // than let a stale picture read as live.
            streamError !== null && frame !== null && pastFrame === null
              ? h(
                  'div',
                  {
                    key: 'error',
                    className: 'dshPip-errorBadge',
                    title: formatErrorTitle(streamError, copy),
                  },
                  copy('error.title'),
                )
              : null,
          ),
          h(
            'div',
            {
              key: 'trace',
              className: 'dshPip-trace',
              'data-pip-empty': trace === null ? 'true' : 'false',
            },
            h(
              'span',
              {
                key: 'text',
                className: 'dshPip-traceText',
                title: trace !== null ? trace.summary : undefined,
              },
              trace !== null && trace.summary.length > 0
                ? trace.summary
                : !hasBrowser
                  ? copy('source.pc')
                  : source === 'self'
                    ? copy('mode.self')
                    : host.mode === 'cdp'
                    ? copy('mode.real')
                    : copy('mode.isolated'),
            ),
            h(
              'button',
              {
                key: 'intervene',
                type: 'button',
                className: 'dshPip-traceAction',
                title: copy('action.intervene'),
                'data-pip-intervene': 'true',
                onClick: () => {
                  markActivity();
                  setStopArmed(false);
                  setInterveneOpen((open) => !open);
                },
              },
              copy('action.intervene'),
            ),
            history.length > 0
              ? h(
                  'button',
                  {
                    key: 'history',
                    type: 'button',
                    className: 'dshPip-traceAction',
                    title: copy('action.history'),
                    onClick: () => {
                      markActivity();
                      setHistoryIndex(null);
                      setHistoryOpen((open) => !open);
                    },
                  },
                  copy('action.history') + ' ' + history.length,
                )
              : null,
          ),
          h(
            'div',
            { key: 'footer', className: 'dshPip-footer', 'data-dsh-part': 'pip-footer' },
            h(
              'span',
              { key: 'url', className: 'dshPip-url', title: pageUrl.length > 0 ? pageUrl : undefined },
              pageUrl.length > 0 ? pageUrl : copy('url.empty'),
            ),
            sessionLabel !== null
              ? h(
                  'span',
                  { key: 'session', className: 'dshPip-session', title: sessionHint },
                  sessionLabel,
                )
              : null,
            activeTab !== null && (activeTab.errors ?? 0) > 0
              ? h(
                  'span',
                  {
                    key: 'health',
                    className: 'dshPip-health',
                    title: (activeTab.errors ?? 0) + ' ' + copy('error.count'),
                  },
                  '⚠ ' + (activeTab.errors ?? 0),
                )
              : null,
            h(
              'span',
              {
                key: 'hint',
                className: 'dshPip-hint',
                title: compat === 'missing' ? copy('source.pcOnly') : undefined,
              },
              compat === 'missing' && pcSnap !== null ? copy('source.pcOnly') : copy('readonly'),
            ),
          ),
          h('div', {
            key: 'resizer',
            className: 'dshPip-resizer',
            'data-dsh-part': 'pip-resizer',
            onPointerDown: onResizePointerDown,
            onPointerMove: onResizePointerMove,
            onPointerUp: onResizePointerEnd,
            onPointerCancel: onResizePointerEnd,
          }),
        ),
      );
    }

    // ---------------------------------------------------------------------
    // Sidebar seat: "show it in the picture-in-picture window"
    // ---------------------------------------------------------------------

    /**
     * One row in a right-sidebar tab's actions menu.
     *
     * The host hands this seat `{ tab, dismiss }` and lets the entry decide its
     * own visibility. Only the browser view's tab opens this window, so only that
     * tab's menu offers the entry — and only while there is a picture it can
     * bring back.
     *
     * @param props - slot props: the tab record whose menu is open, a dismiss
     *   callback the entry must call, and `t` from the locale seat.
     */
    /**
     * The native right-column panel: the same picture as the floating window.
     *
     * It subscribes to the stream itself instead of sharing the floating window's
     * handle: the two can be open independently, and a second viewer costs one
     * more screencast subscriber on the host, not a second browser.
     */
    function PipPane() {
      const [src, setSrc] = React.useState(null);
      const [note, setNote] = React.useState(null);
      React.useEffect(() => {
        const handle = connectStream(
          {
            onStatus: (status) => {
              if (status === 'closed') setNote('已断开');
            },
            onState: () => {},
            onFrame: (frame) => {
              setSrc('data:image/jpeg;base64,' + frame.data);
              setNote(null);
            },
            onAction: () => {},
            onError: (error) => setNote(error.message.length > 0 ? error.message : '画面不可用'),
          },
          UPSTREAM.selfSocketPath,
        );
        // Screencast frames are only pushed when the page changes, and a second
        // subscriber does not always keep receiving them; asking for a frame keeps
        // the panel live even when the broadcast goes quiet.
        const tick = window.setInterval(() => {
          try {
            handle.send({ v: UPSTREAM.protocol, kind: 'request-frame' });
          } catch (error) {
            reportOnce('pane-frame-request', error);
          }
        }, 2000);
        return () => {
          window.clearInterval(tick);
          handle.close();
        };
      }, []);
      return h(
        'div',
        { className: 'dshPipPane' },
        src === null
          ? h('div', { className: 'dshPipPane-note' }, note ?? '等待 Agent 产生画面…')
          : h('img', { className: 'dshPipPane-img', src, alt: '' }),
      );
    }

    function TabMenuItem(props) {
      const seat = props === undefined || props === null ? {} : props;
      const tab = seat.tab;
      if (tab === undefined || tab === null || typeof tab !== 'object') return null;
      if (tab.kind !== UPSTREAM.tabKind) return null;
      if (!pipChannel.hasPicture) return null;
      const copy = makeCopy(seat.t);
      return h(
        'button',
        {
          type: 'button',
          className: 'dshPipMenuItem',
          'data-dsh-plugin': PLUGIN_ID,
          'data-dsh-part': 'pip-menu-item',
          onClick: () => {
            pipChannel.show();
            // The menu belongs to the kit: an entry that acts has to close it.
            try {
              if (typeof seat.dismiss === 'function') seat.dismiss();
            } catch (error) {
              reportOnce('tab-menu-dismiss', error);
            }
          },
        },
        copy('menu.show'),
      );
    }

    // ---------------------------------------------------------------------
    // Plugin
    // ---------------------------------------------------------------------

    /** Services this client half needs before it can register anything. */
    const inject = ['slots', 'locale'];

    /**
     * Open the native browser view tab, falling back to the column itself.
     *
     * `ctx.sidebarRight.openTab` is the public navigation controller of the
     * right sidebar; the layout service is the weaker fallback for a build
     * where the sidebar controller is not mounted.
     *
     * A failure is reported as a failure. Revealing the column is not a
     * substitute for opening the tab: with no session on screen the column
     * cannot exist either, and collapsing this window on top of that would look
     * like success. The caller keeps the window where it is instead.
     *
     * @returns whether the browser view tab is now on screen.
     */
    /** Open our own tab in the native right column (the pane slot renders it). */
    function makeOpenPipPane(ctx) {
      return () => {
        let controller = null;
        try {
          controller = ctx.get('sidebarRight');
        } catch (error) {
          reportOnce('sidebarRight', error);
        }
        if (controller !== undefined && controller !== null && typeof controller.openTab === 'function') {
          try {
            controller.openTab(PLUGIN_ID);
            return true;
          } catch (error) {
            reportOnce('sidebarRight.openTab.pane', error);
            return false;
          }
        }
        return false;
      };
    }

    function makeOpenInSidebar(ctx) {
      return () => {
        let controller = null;
        try {
          controller = ctx.get('sidebarRight');
        } catch (error) {
          reportOnce('sidebarRight', error);
        }
        if (controller !== undefined && controller !== null && typeof controller.openTab === 'function') {
          try {
            controller.openTab(UPSTREAM.tabKind);
            return true;
          } catch (error) {
            reportOnce('sidebarRight.openTab', error);
            return false;
          }
        }
        try {
          const layout = ctx.get('layout');
          if (layout !== undefined && layout !== null && typeof layout.openRightbar === 'function') {
            layout.openRightbar(true, false);
            return true;
          }
        } catch (error) {
          reportOnce('layout.openRightbar', error);
        }
        return false;
      };
    }

    /**
     * Register the dictionaries and the frame-wide overlay.
     *
     * @param ctx - client root context.
     */
    function apply(ctx) {
      ctx.effect(() => {
        try {
          return ctx.locale.register(NS, { zh, en });
        } catch (error) {
          reportOnce('locale.register', error);
          return () => {};
        }
      }, 'ai-work-pip: dictionaries');

      const openInSidebar = makeOpenInSidebar(ctx);
      const openPipPane = makeOpenPipPane(ctx);

      /**
       * Name and working directory of one DSH session, when the store has them.
       *
       * Read on demand rather than subscribed: the footer repaints on every host
       * state push anyway, and a rename showing up one push later is fine.
       */
      const sessionInfo = (id) => {
        try {
          const sessions = ctx.get('sessions');
          const byId = sessions === undefined || sessions === null ? undefined : sessions.list?.getSnapshot?.().byId;
          const summary = byId === undefined ? undefined : byId[id];
          if (summary === undefined || summary === null) return null;
          return {
            title: typeof summary.title === 'string' ? summary.title : undefined,
            cwd: typeof summary.cwd === 'string' ? summary.cwd : undefined,
          };
        } catch (error) {
          reportOnce('session-info', error);
          return null;
        }
      };

      // `shell.overlay` is the frame-wide floating layer: it sits above every
      // column and outside their scroll containers, which is exactly where a
      // picture-in-picture window belongs.
      // The non-browser picture source lives in the composer tool row: that slot
      // is session-scoped and mounted whenever a conversation is open, so the
      // seat sees the chat store without drawing anything.
      /** Ask the session to stop its current run; false when it cannot be reached. */
      const cancelRun = (sessionId) => {
        try {
          const sessions = ctx.get('sessions');
          const binding = sessions === undefined || sessions === null ? undefined : sessions.binding(sessionId);
          const session = binding === undefined || binding === null ? undefined : binding.session;
          if (session === undefined || session === null || typeof session.cancel !== 'function') return false;
          session.cancel();
          return true;
        } catch (error) {
          reportOnce('cancel-run', error);
          return false;
        }
      };

      const imageUrl = (sessionId, attachment) => {
        const service = ctx.get('uiConversation');
        if (service === undefined || service === null || typeof service.imageUrl !== 'function') {
          throw new Error('uiConversation.imageUrl is unavailable');
        }
        return service.imageUrl(sessionId, attachment);
      };
      ctx.slots.inject('conversation.input.left', () =>
        ctx.slots.register(
          {
            name: 'conversation.input.left',
            id: PLUGIN_ID + '.pc',
            order: 80,
            locale: NS,
            inject: () => ({
              imageUrl,
              cancelRun,
            }),
          },
          PcSourceSeat,
        ),
      );

      // Reverse entry: from the browser view's own tab menu, summon the window.
      ctx.slots.inject('sidebar.right.tab.menu.item', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.tab.menu.item',
            id: PLUGIN_ID + '.show',
            order: 40,
            locale: NS,
          },
          TabMenuItem,
        ),
      );

      // Native right-column panel. `sidebarRightTabs` is provided by the
      // sidebar-right package, which may register after this plugin loads, so
      // the tab registration waits for it instead of reading it once.
      ctx.inject(['sidebarRightTabs'], (injected) => {
        const tabs = injected.get('sidebarRightTabs');
        if (tabs === undefined || typeof tabs.register !== 'function') return undefined;
        const disposeTab = tabs.register({
          id: PLUGIN_ID,
          kind: PLUGIN_ID,
          keepMounted: true,
          priority: 'extension',
          title: () => 'AI 工作画中画',
          guide: [{ id: PLUGIN_ID, order: 120, title: () => 'AI 工作画中画' }],
        });
        console.info('[ai-work-pip] sidebar tab registered');
        return () => {
          try {
            disposeTab?.();
          } catch (error) {
            reportOnce('sidebar-tab-dispose', error);
          }
        };
      });
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: PLUGIN_ID,
          },
          PipPane,
        ),
      );
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            name: 'shell.overlay',
            id: PLUGIN_ID,
            order: 60,
            locale: NS,
            inject: () => ({ openInSidebar, openPipPane, sessionInfo }),
          },
          BrowserPip,
        ),
      );
    }

    return { inject, apply };
  },
});
