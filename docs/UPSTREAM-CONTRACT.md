# 上游契约 · `@linxin666/dsh-client-ui-browser-view`

> 这个插件不拥有浏览器，也不拥有画面。它订阅的是浏览器视图插件已经公开在 loopback 上的一条状态路由和一条 WebSocket。这个文件把「我们到底依赖了上游什么」写清楚，好处有三个：
>
> 1. 上游升级时，只需要核对这一页 + `lib/client.js` 里的 `UPSTREAM` 常量；
> 2. 上游换实现（或被替换成别的浏览器源）时，改动范围就是 `UPSTREAM` 那一段；
> 3. 契约对不上时行为是**明确降级**（隐藏 + 一条诊断），而不是半死不活。

- 验证版本：`@linxin666/dsh-client-ui-browser-view@0.4.20`
- 协议版本：`v1`
- 验证环境：DSH NEXT 2.0.24-next / dsh 0.2.2-rc.5 / Electron 44.7.0 / Chromium（Web GUI）

---

## 1. 用了什么

| 能力 | 位置 | 说明 |
| --- | --- | --- |
| 只读状态文档 | `GET /api/dsh-browser-view/state` | 匿名 + 仅 loopback。用来判断「浏览器是否在跑、有哪些标签页」 |
| 画面流 | `WS /api/dsh-browser-view/socket` | 匿名 + 仅 loopback。协议 `v1`，上行命令两条，下行四种事件 |
| 打开原生标签页 | 客户端服务 `ctx.sidebarRight.openTab('browser-view')` | 不是 HTTP，是右侧栏的公开导航控制器 |
| 标签页类型判别 | `tab.kind === 'browser-view'` | 侧栏标签页菜单项用它决定自己出不出来 |

**没有用**：任何内部模块导入、任何 `select-tab`、任何写操作。宿主半区、CDP 会话、Chromium 进程都不归我们管。

---

## 2. 状态文档的形状

```jsonc
{
  "state": {
    "tabs": [
      {
        "id": "A1900AF2…",            // CDP target id
        "url": "https://example.com/",
        "title": "Example Domain",
        "loading": false,
        "origin": "created",          // "created" | "adopted"
        "sessionId": "session-…"      // 可选：哪个 DSH 会话开/用的
      }
    ],
    "activeTabId": "A1900AF2…",       // 面板正在看的那一个，可能为 null
    "running": true,                   // 浏览器进程活着
    "mode": "isolated",                // "isolated" | "cdp"
    "cdpEndpoint": "http://127.0.0.1:9222",  // 仅 mode=cdp
    "message": "…"                     // 可选：上一次失败的说明
  }
}
```

我们只读 `tabs` / `activeTabId` / `running` / `mode` / `message`，其余字段忽略。`tabs` 里缺 `url`/`title`/`loading` 的行会被丢弃（`normalizeTab`），整份文档缺 `tabs` 数组则判为 `incompatible`。

## 3. 画面流协议（v1）

**连接**：`ws://<同一个 host>/api/dsh-browser-view/socket`（https 页面用 `wss:`）。

**上行（客户端 → 宿主），只有两条**：

```jsonc
{ "v": 1, "kind": "attach",         "sessionId": "…" }  // 可选，用来让面板跟随该会话的标签页
{ "v": 1, "kind": "request-frame" }                    // 静态页面要主动要一帧
```

> 宿主还接受 `select-tab` / `close-tab` / `refresh` 等命令，**本插件一律不发**：`select-tab` 会把宿主「正在观看的标签页」钉住（`selectionPinned = true`），从此右栏原生面板不再跟随 Agent。浮窗是只读监视器，不该有这个副作用。

**下行（宿主 → 客户端）**：

```jsonc
{ "v": 1, "kind": "hello",  "state": { … } }
{ "v": 1, "kind": "state",  "state": { … } }
{ "v": 1, "kind": "frame",  "tabId": "…", "seq": 12, "width": 1280, "height": 800,
                            "data": "<base64 JPEG>" }
{ "v": 1, "kind": "action", "trace": { "tool": "click", "summary": "Clicked …", "at": 1699999999 } }
{ "v": 1, "kind": "error",  "code": "command-failed", "message": "…" }
```

- `frame.data` 是 **JPEG**，拼成 `data:image/jpeg;base64,` 直接喂 `<img>`。
- `seq` 按 tab 递增，**重连后从 0 重来**，所以每个连接要清空去重表。
- `action` 只由 `navigate / click / type / press / scroll` 五个工具触发；`snapshot / screenshot / tabs / console / network / close` **不发**。这正是本插件把「Agent 又在用浏览器了」当成活动信号的依据。
- 关闭码 `1002` = 协议版本不匹配；看到它必须停止重连，否则会无限重试。

---

## 4. 失败模式与降级

| 情况 | 表现 | 本插件行为 |
| --- | --- | --- |
| 上游没装 / 已卸载 | 状态路由 404 | `compat = missing`，浮窗完全不出现，不报错刷屏 |
| 路由在但形状变了 | 200 但没有 `tabs` 数组 | `compat = incompatible`，浮窗不出现，控制台**一条**诊断点名契约与验证版本 |
| socket 握手被拒 | close code `1002` | 停止重连，`compat = incompatible`，同一条诊断 |
| 上游暂时不可用（5xx/网络） | `compat = unavailable` | 保持隐藏，按 `POLL_IDLE_MS` 继续探 |
| 帧一直不来 | 静态页面 | 连上 700ms 后发一次 `request-frame`；切标签页后再补一次；空状态给「重试」按钮 |

诊断只打一次（`reportOnce`），不会在每个轮询里重复。

---

## 5. 唯一接缝在哪

`lib/client.js` 顶部：

```js
const UPSTREAM = Object.freeze({
  packageName: '@linxin666/dsh-client-ui-browser-view',
  testedVersion: '0.4.20',
  tabKind: 'browser-view',
  protocol: 1,
  statePath: '/api/dsh-browser-view/state',
  socketPath: '/api/dsh-browser-view/socket',
});
```

依赖这个契约的函数只有这几个，其余代码只跟内部形状（`host` / `frame` / `trace`）打交道：

| 函数 | 作用 |
| --- | --- |
| `normalizeTab` / `normalizeState` | 把上游文档收成内部形状；收不动就返回 `null`（= incompatible） |
| `stateSig` | 给状态快照做签名，避免无变化重渲染 |
| `socketUrl` | 由页面 origin 推导 socket 地址 |
| `connectStream` | v1 协议、重连退避、`restart`、1002 处理 |
| `makeOpenInSidebar` | `ctx.sidebarRight.openTab(tabKind)` |

## 6. 上游升级检查清单

1. 打开新版本包，确认 `lib/index.js` 里 `BROWSER_VIEW_STATE_PATH` / `BROWSER_VIEW_SOCKET_PATH` 没变（当前分别是 `/api/dsh-browser-view/state`、`/api/dsh-browser-view/socket`）。
2. 确认 `readPanelState` 仍接受 `tabs/activeTabId/running`，`frame` 字段仍是 `{tabId,seq,width,height,data}`。
3. 确认 `isBrowserViewCommand` 仍接受 `attach` 与 `request-frame`。
4. 确认 `trace()` 仍在 `navigate/click/type/press/scroll` 上调用（活动信号依赖它）。
5. 确认 tab 类型的 `kind` 仍是 `browser-view`（菜单项可见性依赖它）。
6. 改 `UPSTREAM.testedVersion` 与本文档的「验证版本」。

任何一条对不上：插件仍可用（隐藏），只是需要按新的形状改第 5 节那五个函数。

## 7. 为什么不做「完全独立」

真正独立意味着自己拉 Chromium、自己开 CDP、自己做 screencast。不做，原因不是偷懒：

- **会和浏览器视图抢同一个浏览器**。同一台机器上两套 CDP 会话驱动同一批标签页，时序、`attach`、`Page.startScreencast` 都会互相踩；已安装插件不能改，冲突只能由用户承担。
- **重复实现 11 个工具**（navigate/click/type/snapshot/screenshot/…）。这些能力上游已经有了，且截图还接进了会话附件。
- **用户视角没有收益**：两个浏览器 = 两份登录态、两份内存、两个「哪个才是我在看的」问题。

所以这里的「独立」是：**契约隔离 + 能力探测 + 显式降级 + 可替换文档**。上游可以换实现（比如官方把浏览器视图内置化），本项目只需要改第 5 节那一段。

## 8. 可选扩展：事件通道（提议，尚未实现）

现状：宿主只在"命令失败 / 启动失败"时发 `kind:'error'`；**页面级失败（非 2xx 导航、JS 异常、target 崩溃）不会到达客户端**。画面又拍不到原生弹窗（文件选择框、权限框、跨 target 新窗口），所以这一类失败对浮窗是隐形的。

提议：在同一条 socket 上增加第五种下行事件，只在有订阅者时推：

```jsonc
{ "v": 1, "kind": "health", "tabId": "…", "at": 1699999999,
  "http":   [{ "url": "/api/login", "status": 401, "method": "POST" }],
  "errors": [{ "message": "Uncaught TypeError: …", "at": 1699999998 }],
  "crashed": false }
```

宿主侧对应点（都在它已经持有的 CDP 会话里）：

| CDP 事件 | 映射 |
| --- | --- |
| `Network.responseReceived`（`status >= 400`） | `http[]` |
| `Runtime.exceptionThrown` | `errors[]` |
| `Inspector.targetCrashed` | `crashed: true` |
| `Page.frameNavigated` | 清空上一个文档的 `http` / `errors` |

客户端如何用（现在就留好了位置）：顶部异常条 + 「看着出错的那一屏」；没有这条事件时退化为**画面过期角标**（15 秒无新帧即提示），已在 0.3.0 实现。

为什么值得做：这一步同时消掉两个缺口（异常不可见、不知道画面是不是旧的），且不需要历史帧存储。代价在上游很小——它已经有按 tab 的 console/network 环形记录。

## 9. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-11-21 | 首版：收敛 `UPSTREAM` 常量为唯一接缝；加 `compat` 探测（missing / incompatible / unavailable）与 1002 停止重连；活动信号改为依赖 `trace` 五个工具 |
