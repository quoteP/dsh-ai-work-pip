# 变更记录

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；版本遵循 [SemVer](https://semver.org/lang/zh-CN/)。

**规则**：开发期的改动一律写进 `[Unreleased]`，**不为单次改动开版本号**；只有真正要发布时才把 `[Unreleased]` 切成一个版本。下文「开发期日志」是首次发布前的历史，从未对外发布，仅作追溯。

---

## [Unreleased]

- 改进（诚实性）：桌面快照超过 30 秒没更新时，画面变暗并在左上角标「画面停在 HH:MM:SS · 最后一步：<动作>」，不再把旧帧当直播。动作取自 computer-use 调用记录（如「截取桌面」「点击」「输入」），不依赖截屏。依据：Cua 的 `capture.rs:527-548` 在遮挡时主动拒绝出图，而我们的驱动会回退 BitBlt 交出旧缓冲——能力补不齐，至少不做假。
- 修复（严重）：「整机快照」通道**从未工作过**——它依赖 `ChatSnapshot.nodes.byKey`，而公开契约只有 `get/source/values`，选择器第一行就返回 null。改用 `values()` 枚举，并把完整 attachment（不再只是 `attachmentId`）交给 `imageUrl`，桌面截图这才真正能渲染。
- 改进（桌面操作）：画面按「谁更新显示谁」切换——浏览器 5 秒内没有新帧、且 computer-use 截图在 5 分钟内时，显示桌面截图并标出「整机快照 · 工具 · 时间」；`browser_*` 工具自己的截图被排除，避免静态图盖掉实时帧。
- 修复（元素拾取）：点在标题、表格、卡片留白这类「能看见但不能点」的位置时，不再把死元素交给 Agent——先向上找可交互祖先，再找最近容器里**唯一**的控件，都没有就明确回「这里没有可操作的元素」；调整过的结果以「↳」标出。新增 `scripts/test-pick-interactive.mjs`（8/8）。
- 修复：跨页面 ref 撞车——两个结构相同的页面会得到相同 ref，旧 ref 点到新页面会静默命中别的元素。现在把 `performance.timeOrigin` 作为页面盐混入 hash，导航后 ref 全部变化（`scripts/test-ref-pages.mjs` 3/3）。
- 修复（严重）：帧序号混用导致画面永久冻住——`request-frame` 的回复用 `Date.now()` 当 seq，而 screencast 帧用递增小整数，客户端按 `seq <= previous` 去重，于是发过一次 `request-frame` 之后所有真实帧都被丢弃。两条路径现在共用 `Browser.nextFrameSeq()`。
- 修复：screencast 在导航后或长时间静默后可能停止推帧，现在 `navigate` 后重启，并有宿主看门狗（有订阅且 15 秒无帧 → 重启）。
- 新增（右栏面板）：浮窗标题栏「在右栏打开」把同一份画面放进 DSH 原生右栏；面板自己订阅帧流并每 2 秒主动补帧，与浮窗互不影响。
- 新增：`GET /api/ai-work-pip-browser/health` 诊断端点（Chrome 版本、profile、运行时长、标签数）。
- 修复：`browser_screenshot` 在宿主没有附件服务时不再整条工具失败，改为返回 `saved:false` 与原因。
- 改进（元素拾取）：人点在标题、表格、卡片留白这类「能看见但不能点」的地方时，不再把死元素交给 Agent——先在命中点向上找可交互祖先，再找最近容器里的控件，都没有就明确回「这里没有可操作的元素」。调整过的结果在浮窗里以「↳」标出。新增 `scripts/test-pick-interactive.mjs`（7/7）。
- （开发中）

## [0.2.0] — 2026-12-11

- 修复（严重）：帧序号混用导致画面永久冻住。`request-frame` 的回复用 `Date.now()`（1.7e12）当 seq，而 screencast 帧用递增小整数；客户端按 `seq <= previous` 去重，于是发过一次 `request-frame` 之后，所有真实帧都被当成过期丢弃。现在两条路径共用 `Browser.nextFrameSeq()` 的单调序列。
- 修复：跨页面 ref 撞车。两个结构相同的页面（都有 `h1` + `button#a`）会得到完全相同的 ref，旧 ref 被点到新页面会静默命中别的元素。现在把 `performance.timeOrigin` 作为页面盐混入 hash，导航后 ref 全部变化（新增 `scripts/test-ref-pages.mjs`）。
- 修复：screencast 在导航后或长时间静默后可能停止推帧，现在 `navigate` 后重启、并有宿主看门狗（有订阅且 15 秒无帧 → 重启）。
- 新增（右栏面板）：浮窗标题栏「在右栏打开」把同一份画面放进 DSH 原生右栏；面板自己订阅帧流并每 2 秒主动补帧，与浮窗互不影响。
- 新增：`GET /api/ai-work-pip-browser/health` 诊断端点（Chrome 版本、profile 路径、运行时长、标签数、headless/keepProfile）。
- 修复：`browser_screenshot` 在宿主没有附件服务时不再整条工具失败，改为返回 `saved:false` 与原因；截图尺寸以附件返回的 width/height 为准。
- 修复：manifest 补顶层 `engines.dsh`（`dsh.engines.dsh` 保留），兼容只认顶层的 loader。
- 修复：帧流看门狗——30 秒没有新帧时先补一次 `request-frame`，仍无帧则重建 socket，避免"画面停在 N 秒前"永久卡住。
- 回归：`scripts/test-screenshot-degraded.mjs`（无附件服务时的降级）。
- （开发中）

## [0.1.3] — 2026-12-11

- 修复：npm 发布脚本在 Windows 上通过 npm.cmd 调用会被路径空格截断，改用 npm-cli.js；失败时也会删除临时 token 文件。功能与 0.1.2 相同。

## [0.1.2] — 2026-12-10

- 新增（B 阶段 · 借出真实窗口）：`Browser.windowBounds({x,y,width,height})` 用 `Browser.getWindowForTarget` + `Browser.setWindowBounds` 摆放可见 Chromium 窗口，`Browser.focusWindow()` 用 `Page.bringToFront` 抢焦点；配套 loopback 路由 `POST /api/ai-work-pip-browser/window-bounds` 与 `POST /api/ai-work-pip-browser/focus-window`（仅 127.0.0.1/::1、仅 POST）。headless 下两者都返回 `{ok:false, reason:'headless'}`，不抛错；`state()` 增加 `canFocusWindow`，浮窗只在有真实窗口时显示「聚焦浏览器窗口」按钮。
- 新增：headful 下视口随窗口变化，`screenshot` / 帧消息上报真实视口尺寸（headless 仍固定 `width` × `height`）。
- 新增：配置项 `keepProfile`（默认 `false`）。为 `true` 时复用固定 profile 目录 `%DSH_HOME%\ai-work-pip\profile`（`DSH_HOME` 缺省 `%USERPROFILE%\.dsh`），关闭浏览器不删目录、下次启动的孤儿清理也不删它（只清理孤儿进程），登录态可跨重启保留；被其它在跑宿主占用时回退到 `<profile>.host-<pid>`；为 `false` 时保持原行为（`%TEMP%` 随机目录、关闭后删除）。
- 修复（C 步 · 稳定 ref）：`browser_snapshot` 过去每次调用都从 `e1` 重新编号，人挑中的 `e3` 会被下一次快照悄悄绑到别的元素上。现在 ref 由元素的 `id` / `name` / 结构路径经 FNV-1a 推导（形如 `e7076ae8b`），同一元素跨多次 snapshot 保持不变；只有页面跳转或 DOM 大改才会失效。工具描述同步更新。
- 新增（C 步 · 元素回传）：浮窗新增「选择元素」按钮。开启后点击画面任意位置，宿主用 `document.elementFromPoint` 命中元素并返回 `ref`（未快照时自动补一次 snapshot），浮窗显示 `[ref] 标签 “文字”`，点「交给 Agent」把「请操作这个页面元素：…」直接发进当前会话。WS 新增上行 `pick` / 下行 `pick`。发给 Agent 的句子对 `data:`/`blob:` 页面与超长 URL 做了截断，避免把整段 HTML 塞进消息。

## [0.1.1] — 2026-12-09

仅通过 GitHub 与 DSH 插件市场分发，npm 发布暂停（0.1.0 保留，不再更新）。

- 修复：页面视口固定为 1280×800（此前实际 1262×704，坐标纵向偏差 13.6%）
- 修复：自带浏览器在浏览器视图缺失时的帧流与切页（socket 路径）
- 新增：headless 私有浏览器、多标签、ref 快照、截图、console/network、配置项、孤儿清理
- 移除：全屏接管（回滚，见 docs/CODEX-REVIEW.md）

## [0.1.0] — 2026-12-08

首个对外版本：已发布到 npm（`dsh-ai-work-pip@0.1.0`）。


首个对外版本正在整理中。当前功能面：

### Added

- 设置：`~/.dsh/ai-work-pip.config.json`（headless / 宽高 / 画质）+ 同名环境变量覆盖。
- `browser_press` 支持 Delete/Insert/Home/End/PageUp/PageDown/F1–F12 与 ctrl/shift/alt/meta 修饰键。
- 浮窗新增「重启自带浏览器」按钮（仅自带浏览器模式）与页面错误角标（⚠ n）。
- 宿主崩溃后残留的 Chrome 会被 `dsh.pid` 记录并在下次启动时清理（先校验命令行再 kill）。

- 自带浏览器改为 **headless**（`--headless=new`）：屏幕不会弹出 Chrome 窗口，画面只在浮窗里；`browser_console` 工具读取 console 输出、页面异常与 4xx/5xx/加载失败。

- 自带浏览器补齐三项关键能力：**多标签**（`browser_tabs` 列出/切换/关闭，`browser_navigate` 支持 `new_tab`）、**ref 定位**（`browser_snapshot` 给每个可操作元素打 `[e3]` 标记，`browser_click`/`browser_type` 直接吃 ref）、**截图工具**（`browser_screenshot` 经宿主附件服务返回真实图片块）。`browser_type` 改用原生 setter + input/change 事件，兼容 React 受控输入。

- **自带浏览器**：宿主半区新增 `lib/browser.js`（私有 Chromium，临时 profile + OS 分配端口 + CDP screencast）与 `lib/index.js`（loopback 状态路由、WS 帧流、6 个浏览器工具）。浏览器视图插件缺失时，客户端自动回退到这一路，实时画面与浏览器操作不再依赖它。

- **独立模式**：浏览器视图插件从"前置依赖"降级为"可选增强"。没装它时浮窗仍可用——只靠会话里的工具截图（整机快照），页脚标注「仅快照模式」；新增 `scripts/check-offline.mjs` 用于在真实页面里模拟上游缺失并断言降级行为。

- 标题栏「×N」从静态角标改成**页面选择器**：点开可滚动列表，直接切换浮窗要看的标签页（走上游 `select-tab`，与右侧面板同一语义：人选即锁定，直到该页关闭或浏览器重启）。

- **整机快照源**：识别会话里最近一条带图片的工具调用（computer use / 截图 / 读图），经 `ctx.uiConversation.imageUrl` 转成可渲染地址，在浮窗里以「整机快照 · <工具> · 时间」呈现；有实时浏览器帧时实时优先。
- **介入入口**：摘要行「介入」→ 输入框 + 发送 + 停止。发送走 `inputActions.setDraft + submit`，停止走 `sessions.binding(id).session.cancel()` 且二次确认。

- 浮动窗：拖拽、缩放（视口 clamp、80% 上限）、折叠成 chip、关闭即消失、位置/尺寸/折叠状态持久化。
- 三种置顶通道：视频 PiP（Electron 优先）、文档 PiP（浏览器优先）、页内层级兜底；置顶时页内保留 chip 作为出口。
- 会话归属：底栏显示被观看标签页所属会话的标题/短 id，悬停给出「标题 · 项目目录 · sessionId」。
- 最近 5 帧历史与缩略条，可回看并「返回实时」。
- 画面过期角标：15 秒无新帧时提示「画面停在 N 秒前」。
- 右栏「浏览器视图」标签页右键菜单「在画中画中查看（只读）」。
- 断流空状态「重试」；失败信息带 `code`、发生时刻与重复次数。
- 键盘：`Esc` 关闭、chip 可聚焦并 `Enter`/`Space` 展开、双击标题栏折叠/展开。
- 主题跟随：页内走 token，系统浮动窗按 `refreshTheme()` 重新取色；衬底也随主题。

### Changed

- 更名为 **AI 工作画中画**（包名 `dsh-ai-work-pip`），并迁移旧的 `dsh-browser-pip:*` 窗口状态。

- 触发条件从「浏览器在跑」改为「最近 10 分钟有动作」，闲置自动让位；标签页变化也算活动。
- 上游依赖收敛成 `UPSTREAM` 常量 + 5 个函数，契约变化时隐藏并给一条诊断，而不是半失效。

### Fixed

- **自带浏览器模式没有实时画面**：`connectStream` 虽然接收了 socket 路径参数，`socketUrl()` 却始终拼 browser-view 的路径，导致帧流永远连不上、`×N` 的切页/关页也发不出去。现在传入的路径真正生效（这是切页点击无效的根因）。
- 孤儿清理会**误杀仍在运行的宿主浏览器**：`dsh.pid` 现在记录 `{host, chrome}`，只有宿主进程已死才清理；有活动宿主时直接跳过。
- Chrome 探测扩展：`ProgramFiles`/`ProgramFiles(x86)`/`LOCALAPPDATA` 下的 Chrome 与 Edge、macOS/Linux 常见路径、`where chrome` 兜底；支持 `chromePath` 配置与 `AI_WORK_PIP_CHROME_PATH` 环境变量。

- 启动就多出一个 `about:blank` 标签：启动参数里带了 `about:blank`，`Target.createTarget` 又建了一个；改为**接管 Chrome 已有的页面**，只在空 profile 时才新建。
- 轮询状态就弹 Chrome 窗口：状态接口不再触发启动，改为**首次工具调用**才启动（按需）。

- 自带浏览器模式下「介入 → 停止」失效：自有浏览器的标签页没有所属 session，`watchedSessionId` 为空；改为回退到席位自己的 sessionId。

- 自带浏览器回退不触发：上游被禁用时网关返回 **401**（不是 404），旧逻辑只在 404 时回退；改为任何非 2xx / 抛错都尝试自带源。

- 标题栏「×N」真实鼠标点不开：拖拽处理器只放行 `[data-pip-control]`，按下被 `preventDefault` + 指针捕获吃掉；改为放行整个 `button`。

- 活动标签页没有标题时（例如 `about:blank`），标题位错误地显示成「整机快照 · 工具名」；改为回退到 URL。

- 置顶时  引用了未声明的 ，在文档 PiP 打开瞬间抛错并打崩整个浮层（表现为置顶后页内窗口和 chip 一起消失、取消置顶也回不来）。

- 快照模式下标题栏仍写「已断开」、摘要行仍写「隔离浏览器」：改为显示「整机快照」。
- 无实时帧时不再尝试视频置顶（视频 PiP 只承载帧流，快照走文档 PiP/页内）。
- `ctx.uiConversation` 直接取属性会抛 "cannot get property ... without inject"，改走 `ctx.get('uiConversation')`。

- 主题 token 从 `<html>` 读取（实际声明在 `<body>`）导致浮窗恒为浅色。
- 闲置隐藏后任何动作都唤不回来（`markActivity` 只改 ref 不触发渲染）。
- 无选中会话时打开右栏会「假成功」并把浮窗误折叠。
- 视频 PiP 关闭后隐藏的 canvas/video 残留。
- 底部 URL 因根节点 `user-select:none` 无法选中复制。

---

## 开发期日志（未发布，仅追溯）

| 日期 | 内部版本 | 内容 |
| --- | --- | --- |
| 2026-11-21 | 0.1.0 | 复用浏览器视图的状态路由与帧流；浮窗 UI 与持久化；「展开到侧栏」；从不发送 `select-tab` |
| 2026-11-21 | 0.2.0 | 双通道置顶；活动窗口触发；P1（侧栏菜单项、重试、Esc、chip 焦点、双击标题栏）；契约隔离（`UPSTREAM` + `compat` + 契约文档）；`scripts/verify.mjs`；`docs/MAINTENANCE.md` |
| 2026-11-21 | 0.2.1 | 两条置顶通道都保留 chip；trace 行常驻；视频 PiP 等首帧；错误码上屏 |
| 2026-11-23 | 0.3.0 | 按 `docs/USER-NEEDS.md`：异常元数据、最近 5 帧、会话归属、主题跟随、画面过期角标；`docs/RESEARCH.md` |

> 这几次迭代都没有对外发布，所以不构成版本历史；首个对外版本从 `0.1.0` 开始。
