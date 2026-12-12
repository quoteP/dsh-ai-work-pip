# dsh-ai-work-pip · AI 工作画中画

[![npm version](https://img.shields.io/npm/v/dsh-ai-work-pip.svg)](https://www.npmjs.com/package/dsh-ai-work-pip)
[![license](https://img.shields.io/npm/l/dsh-ai-work-pip.svg)](LICENSE)
[![source](https://img.shields.io/badge/source-GitHub-181717?logo=github)](https://github.com/quoteP/dsh-ai-work-pip)

> **你是否也经历过这些？**
>
> - Agent 在浏览器里连开七八个页面，你只能不停打开侧栏追着看它在干嘛；
> - 它做完一步就切走，等你回神，刚才那一屏已经没了；
> - 它开始跑偏，你想叫停，得先找到输入框、翻回会话、再点停止。

**AI 工作画中画**把这些收进一个 460×346 的小窗：Agent 在哪个页面、做了什么、上一屏什么样，一眼看到；想插话、想叫停，不用离开这个窗。

> **把 AI 工作过程放进画中画小窗，随时盯着任务进度，不耽误手头其他事。**

```bash
git clone https://github.com/quoteP/dsh-ai-work-pip.git
dsh plugin add "<刚克隆的目录>"      # 装完重载界面即可看到浮窗；宿主能力需重启 DSH
```

![浮窗跟随演示会话打开的网页小游戏：蛇在动、计分板在走](docs/media/demo-live.gif)

## 为什么是它

| 你的痛点 | 它怎么解决 |
| --- | --- |
| 反复切屏追 Agent | 浮窗常驻，跟随它正在操作的那个页面（实时画面，不是截图轮播） |
| 想回看上一屏 | 摘要行「最近 N」保留最近五帧，点开是缩略条，可「返回实时」 |
| 多开的页面找不到 | 标题栏「×N」点开滚动列表直接切页；行尾 × 可关掉该页 |
| Agent 不走浏览器时 | 显示它最近一次的工具截图（整机快照），标出工具名与时间 |
| 不想装浏览器视图 | 只装本插件也能跑：**自带浏览器**（插件自己起一个私有 Chromium，实时画面 + 浏览器工具） |
| 完全没有浏览器时 | 退到整机快照模式，页脚标注「仅快照模式」 |
| 想叫停，或补一句 | 「介入」发一句话（填进草稿并发送），或二次确认后停止运行 |
| 切到别的应用 | 置顶（视频 PiP / 文档 PiP），小窗真的浮在上面 |
| 明暗主题切换 | 颜色跟随 DSH 主题，系统浮动窗会重新取色 |

> **可选增强**（上游被禁用时网关会回 401，客户端对任何非 2xx 都回退到自带浏览器）：装了 `@linxin666/dsh-client-ui-browser-view` 就直接用它的浏览器；**没装也没关系**——本插件自带一个私有 Chromium（`lib/browser.js`，临时 profile、OS 分配端口、CDP 截流），并提供 9 个工具：`browser_navigate` / `browser_snapshot`（稳定 ref）/ `browser_click` / `browser_type` / `browser_press` / `browser_scroll` / `browser_tabs` / `browser_console`（console / 异常 / 失败请求）/ `browser_screenshot`。**headless**（不弹窗，画面只在浮窗）、多标签、ref 定位、真实图片截图都有，画面照样实时。连截图都没有时，才退到「仅快照模式」。
> **权限与数据**：只读；只走 loopback；不上传任何页面数据；不转发鼠标键盘。「选择元素」只取元素 ref 交给 Agent，点击本身不会传给网页。

> English: **AI work picture-in-picture** — a floating window that mirrors what the agent is doing in the DSH Web GUI: the live browser, the newest machine screenshot, tab switching and human intervention, without opening the sidebar. Read-only, loopback-only, no page data leaves the machine.

## 更多截图

![真实项目：贪吃蛇单文件网页游戏会话，浮窗同时显示 Agent 正在跑的游戏](docs/media/pip-snake.png)

*真实项目里的样子：会话在跑「贪吃蛇单文件网页游戏」，浮窗右下角同步显示 Agent 打开的页面，不用切侧栏。*

![开发进行中：Agent 在改游戏，浮窗同时跟着它打开的页面](docs/media/demo-session-working.png)

![标题栏 ×N 点开的页面选择器：三页滚动列表、当前页高亮、行尾可关页](docs/media/pip-tabs.png)

![展开态：状态点、插件名、页面标题、标签数、置顶/折叠/展开到侧栏/关闭；中间实时画面；底部摘要行；页脚 URL、会话 chip、只读提示](docs/pip-window.png)

*展开态。截图里画面套画面，是因为这次验证把 Agent 浏览器指向了 DSH GUI 自己——自指测试，正常使用时看到的是被测网页。*

![点「在右栏打开浏览器视图」后：右栏出现原生浏览器视图标签页，浮窗自动收成 chip](docs/pip-with-sidebar.jpg)

*「▯ 在右栏打开浏览器视图」之后：右栏聚焦原生「浏览器视图」，浮窗收成 chip 让位。*

---

## 它是什么，不是什么

| 是 | 不是 |
| --- | --- |
| `shell.overlay` 里的一个浮动窗口 | 新的浏览器或新的 CDP 连接 |
| 只读预览：画面上的点击不会传给网页 | 可以在浮窗里直接操作网页的浏览器 |
| 位置 / 尺寸 / 折叠状态存在 localStorage（关闭状态不存） | 跨设备同步 |

## 出现与消失

- **需要时在**：浏览器在跑、有标签页、**而且最近 10 分钟内有动作**。判定来自浏览器视图的只读状态路由 `GET /api/dsh-browser-view/state`（`running && tabs.length > 0`）加上本插件自己的活动计时。
- **不需要就直接收掉**：点 `×` 整个浮窗立刻从画面上消失——**不留小窗、不留 pill**，没有第二次要关的东西。
- **下次再需要时自己回来**：Agent 一旦又操作浏览器（`navigate` / `click` / `type` / `press` / `scroll` 这些真正驱动页面的动作，或换了一个被观看的标签页），浮窗自动出现。复用的是浏览器视图自己的动作 trace，不额外监听会话事件。
- **放着不管会自己让位**：连续 10 分钟没有动作（没有工具调用、没有新帧、你也没碰它）就收起来，不让一个被遗忘的标签页永远占着屏幕。窗口每 30 秒复核一次这条截止时间。
- 没有浏览器时**完全隐藏**，不占屏幕。
- 关闭状态**不写入 localStorage**：刷新页面等于"重新看一眼正在跑的那个浏览器"，会照常出现；位置、尺寸、折叠状态照旧恢复。

> 与早期交接文档 §5 的差异：原稿写的是「关闭后本会话不再自动弹出」。现在改成"关掉就是立刻关掉，需要时（Agent 再动浏览器）自动回来"的节奏，所以不保留常驻入口。

## 两个入口，各管一件事

右栏原生「浏览器视图」= **控制器**（有地址栏、能接管、可切标签页）；这个浮窗 = **监视器**（只读、盖在最上层、不打断你手上的事）。两边各有一次直达对方的按钮，关系是明示的：

- 浮窗 → 右栏：标题栏「▯」，打开并聚焦原生标签页，浮窗自己收成 chip；
- 右栏 → 浮窗：在**浏览器视图标签页上右键 →「在画中画中查看（只读）」**，浮窗立刻回到原来的位置。

菜单项只在「浏览器视图」这个标签页的菜单里出现，也只在真有画面可看时出现（没有浏览器时它不会骗你点）。

## 操作

| 位置 | 动作 |
| --- | --- |
| 标题栏拖动 | 移动（clamp 在视口内，留 16px 边距；折叠后按 chip 自己的尺寸 clamp） |
| 右下角斜纹手柄 | 缩放（最小 300×200，最大不超过视口 80%） |
| 标题栏 `⌄` / 双击标题栏 | 折叠成 220×38 的 chip（只留状态点 + 名称 + 展开/关闭）；chip 上双击恢复 |
| 标题栏「▯」 | 展开到侧栏：打开并聚焦右栏原生「浏览器视图」标签页，然后**自己折叠成 chip**，免得盖住刚打开的面板 |
| 标题栏「⊤」 | 置顶：把画面放进**系统级浮动窗口**，切到别的应用、甚至最小化 DSH 它也不被盖住。页内会留下一个 chip 作为出口（点「展开」= 取消置顶并恢复窗口）。按环境自动选通道，见下 |
| 标题栏「⊤」（无通道时） | 退化为**页内置顶**：z-index 1000 → 2000，盖住菜单/tooltip/审批层；按钮提示会写「仅页内」，不假装成功 |
| 标题栏 `×` | 关闭：整个浮窗立刻消失，页面上不留任何东西；下次 Agent 操作浏览器会自动回来 |
| 底部 | 当前 URL；右侧固定写「只读预览 · 由 Agent 操作」 |
| trace 行 | 常驻一行：有动作时显示摘要（如 `Navigated to …`），没有动作时显示当前模式（隔离浏览器 / 接管浏览器） |
| 标题栏「×N」 | 点开**可滚动的页面列表**切换浮窗要看哪个标签页；行尾 × 可关闭该页；支持 ↑↓ 选择、Enter 确认、Esc 收起（选过之后不再自动跟随 Agent，关掉该页或重启浏览器恢复） |
| trace 行右侧「介入」 | 给 Agent 一句话（填进草稿并发送）、停止当前运行（二次确认） |
| 画面左下角「整机快照 · 工具 · 时间」 | 浏览器没有实时画面时，显示 Agent 最近一次产生的截图（computer use / 截图 / 读图） |
| trace 行右侧「最近 N」 | 打开**最近 5 帧**的缩略条；点一帧可回看，画面上出现「返回实时」 |
| 画面左上角「画面停在 N 秒前」 | 15 秒没有新帧时出现。screencast 只在页面变化时推帧，没有这条角标的话"卡住"和"静态页"看起来一模一样 |
| 底栏会话 chip | 这是哪个会话/项目的页面（能取到标题就显示标题，取不到显示 sessionId 后 6 位；悬停看 `标题 · 项目目录 · sessionId`） |
| 标题右侧 `×2` | 浏览器当前标签页数量（可悬停看完整说明） |
| 断流时 | 画面变暗 60%，右上角出现「画面不可用」小徽标，鼠标悬停看宿主报的原文；空状态给「重试」按钮（重连 + 主动要一帧） |
| 键盘 | `Esc` 关闭浮窗；折叠后的 chip 可 Tab 聚焦，`Enter`/`Space` 展开 |
| 标题栏「◎」（自带浏览器） | **选择元素**：点一下后画面变成拾取模式，点任意元素，底部出现 `[ref] 标签 “文字”`，再点「交给 Agent」直接把「请操作这个页面元素：…」发进当前会话 |
| 标题栏「◎」（有真实窗口时） | **聚焦浏览器窗口**：把借出的 Chrome 窗口带到前台（只有 `headless: false` 时才出现） |
| 标题栏「↻」 | 重启自带浏览器（关掉当前实例并重新启动） |
| 标题栏「在右栏打开」 | 把同一份画面放进 DSH 原生右栏（不需要 `browser-view` 插件）；面板自己订阅帧流，和浮窗可以同时开着 |
| 画面左下角「⚠ N」 | 页面错误角标：最近一次页面异常的数量，配合 `browser_console` 工具定位 |

折叠后 chip 仍然可以拖动；折叠、位置、尺寸写在 `localStorage` 的 `dsh-ai-work-pip:window-v1` 里，刷新后恢复（关闭状态不写，见上一节）。

### 置顶用的是哪条通道

| 优先级 | 通道 | 谁有 | 形态 |
| --- | --- | --- | --- |
| 桌面端优先 | **视频 PiP**：canvas → MediaStream → `<video>.requestPictureInPicture()` | Chrome 与 Electron 都支持多年 | 纯画面浮动窗，`取消`/关闭由系统 PiP 自带控件完成 |
| 浏览器优先 | **文档 PiP**：`documentPictureInPicture.requestWindow()` | Chromium 116+（Electron 上是否把窗口保持在最上层不稳定） | 富窗：状态点、页面标题、「取消置顶」、`×` |
| 兜底 | 页内层级 | 任何环境 | 只在 DSH 窗口内生效 |

判定“是不是桌面外壳”看两点：UA 里有 `Electron/`，或页面协议不是 http/https（桌面端是 `dsh-app:`）。桌面端先把视频 PiP 排在前面，是因为实测 Electron 里文档 PiP 的窗口不保证压在其他应用之上。

两条通道都是**系统级**：最小化 DSH、切到别的应用都没关系。退出方式有三条，任选：系统 PiP 窗口自带的关闭（会触发 `leavepictureinpicture`）、文档 PiP 里的「取消置顶」、或页内 chip 的「展开」/「×」。

> 实测补充：系统浮动窗的尺寸**不受 `requestWindow` 参数控制**（请求 460×346 与 329×247 得到的都是 644×448），大小与位置交给操作系统，插件只给一个建议值。

## 打开与关闭速查

**出现**（前提：浏览器在跑、有标签页、契约正常）

| 方式 | 触发 | 说明 |
| --- | --- | --- |
| 自动 | Agent 执行 `navigate` / `click` / `type` / `press` / `scroll` | 宿主会为这五个工具广播一则 `action`，这是「Agent 又在用浏览器了」的主信号 |
| 自动 | 帧到达 | 页面画面发生变化；动画/视频页面因此不会进入闲置 |
| 自动 | 关掉之后的下一次上述动作 | 关闭只是当前这一次收起，不是永久静音 |
| 手动 | 右栏「浏览器视图」标签页右键 →「在画中画中查看（只读）」 | 只在 `tab.kind === 'browser-view'` 且真有画面时出现；顺带取消置顶 |
| 手动 | 重新加载界面 | 关闭状态不持久化，重载即视为重新看一眼 |

**不出现**：`snapshot` / `screenshot` / `tabs` / `console` / `network` / `close` 这些只读工具**不广播** `action`，不会唤醒它；没有浏览器、没有标签页、契约不兼容时也不出现。

**消失**

| 方式 | 触发 | 之后 |
| --- | --- | --- |
| 手动 | 标题栏 `×` | 页面上不留任何东西；下一次 Agent 操作浏览器时自动回来 |
| 手动 | `Esc`（焦点在浮窗内） | 同上 |
| 自动 | 连续 10 分钟无活动 | 收起（最多晚 30 秒复核）；下次动作或手动入口再回来 |
| 自动 | 浏览器没了 / 没有标签页 / 契约不兼容 | 隐藏 |
| 系统 PiP 关闭 | 视频 PiP 的关闭、文档 PiP 的 `×` /「取消置顶」 | 视频：回到页内浮窗；文档的 `×` 等同于标题栏 `×`（真关闭） |

置顶打开的浮动窗**不会被闲置逻辑自动关掉**，它只听你自己的关闭动作。

## 状态点

| 颜色 | 含义 |
| --- | --- |
| 灰 | 连接中 / 重连中 |
| 橙 | 停留在 `open` 但页面仍在加载 |
| 绿 | 实时 |
| 红 | 宿主上报错误（例如接管模式下端点无应答） |

## 标签页切换

自带浏览器支持多标签：标题右侧的 `×N` 点开是可滚动的页面列表，支持 ↑↓ 选择、Enter 确认、Esc 收起；行尾 `×` 关闭该页。选中某一页后浮窗**暂停自动跟随**，关掉该页或重启浏览器恢复跟随。

（早期版本为了不改动浏览器视图插件的 `selectionPinned` 行为而从不切页；自带浏览器的 `select-tab` 是我们自己的协议，没有这个副作用。）

## 实现要点

```text
GET /api/dsh-browser-view/state  (2s 有浏览器 / 4s 空闲轮询，只读)
        │  running && tabs.length > 0 且最近 10 分钟有动作 ?
        ▼
WS  /api/dsh-browser-view/socket   protocol v1
        attach → hello/state + frame(base64 JPEG) + action + error
        │
        ▼
React 浮窗（shell.overlay，z-index 1000）
```

- **socket 只在确有必要时连接**：宿主半区的 `attach` 会调用 `startStreaming`；隔离模式下它不会拉起 Chrome（只有工具调用才懒启动），但为了让浮窗「有画面才出现」，本插件仍然先轮询状态再连 socket，并且在关闭 / 没有标签页时断开（不给宿主留一个空订阅者）。
- **静态页面也有一帧**：连上后若 700ms 内没有帧，发一次 `request-frame`；切换被观看的标签页后再补一次。
- **协议版本**：收到 `v !== 1` 的载荷直接忽略，不半应用。断线按 500ms 起指数退避重连，上限 15s。
- **层级**：平时 `z-index: 1000`，与图片灯箱/拖放层同级，低于菜单 / tooltip / 审批层（1100）；置顶时改用系统级浮动窗口，由操作系统保证它在其它应用之上（两条通道见上一节），都没有时退回页内 2000。
- **契约隔离**：上游的一切（路由、socket、协议版本、标签类型）只出现在 `UPSTREAM` 常量与 5 个函数里，失败时显式降级并打一条诊断。细节见 [`docs/UPSTREAM-CONTRACT.md`](docs/UPSTREAM-CONTRACT.md)。
- **主题**：颜色全部走 `--dsw-alias-*` 主题变量。注意这些 token 在 DSH 里声明在 **`<body>`** 上（不是 `<html>`），浮窗要跨文档复制调色板时必须从 body 读，否则只会读到空值、静默回退成浅色。系统浮动窗在主题切换时由 `refreshTheme()` 重新取色；页内衬底用 `--dsw-alias-bg-layer-2`，浅色主题下不会出现突兀的深色块。

## 兼容性

- 适配 `@linxin666/dsh-client-ui-browser-view@0.4.20`、screencast 协议 `v1`、DSH `>=0.2.2-rc.3`。
- 状态路由与 socket 都是宿主声明的 **anonymous + loopback-only** 路由，页面同源即可访问。
- 浏览器视图升级若改了协议版本或路由，浮窗会**隐藏**并在控制台留一条点名契约的诊断，而不是半死不活；修法是照 [`docs/UPSTREAM-CONTRACT.md`](docs/UPSTREAM-CONTRACT.md) 第 6 节核对、改 `UPSTREAM` 那一段。

## 本地 UI 冒烟

`node scripts/ui-smoke.mjs` 会用本机凭据造一个只读会话 cookie，在无头 Chrome 里真正打开 GUI，验证浮窗渲染、`×N`、切页、关页、重启按钮，并保存截图到 `docs/media/ui-smoke.png`。仅在开发机运行（读取本机 `~/.dsh/.credentials.yaml`，不打印任何密钥）。

## 配置

不需要改代码，写一个文件即可（重启插件后生效）：

`%USERPROFILE%\.dsh\ai-work-pip.config.json`

```json
{ "headless": true, "width": 1280, "height": 800, "quality": 72, "keepProfile": false }
```

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `headless` | `true` | 无头运行，屏幕里不出现 Chrome 窗口；设为 `false` 时窗口可见、可直接操作（「借出真实窗口」） |
| `width` / `height` | `1280` / `800` | 无头模式下的视口与帧流尺寸（有头模式随窗口自动变化） |
| `quality` | `72` | 帧流 JPEG 质量（1–90） |
| `chromePath` | 空（自动探测） | 指定 Chrome/Edge 可执行文件；找不到浏览器时用它 |
| `keepProfile` | `false` | 为 `true` 时复用固定 profile（`~/.dsh/ai-work-pip/profile`），登录态跨重启保留 |

也支持环境变量 `AI_WORK_PIP_HEADLESS` / `AI_WORK_PIP_WIDTH` / `AI_WORK_PIP_HEIGHT` / `AI_WORK_PIP_QUALITY` / `AI_WORK_PIP_KEEP_PROFILE` 覆盖文件。

> 有头模式下浮窗标题栏会多出一个「聚焦浏览器窗口」按钮，用来把借出的窗口带到前台。

## 安装

```bash
git clone https://github.com/quoteP/dsh-ai-work-pip.git
dsh plugin add "<本仓库路径>"
```

npm 发布已暂停（0.1.0 保留），后续只通过 GitHub 与 DSH 插件市场分发。发布记录与账号侧说明见 [PUBLISH](./docs/PUBLISH.md)。

## 安装 / 卸载

已在当前 profile 安装（`link:E:/my_try/browser pipwindow`）：

```jsonc
// C:\Users\admin\.dsh\profiles\desktop\package.json
"dependencies": { "dsh-ai-work-pip": "link:E:/my_try/browser pipwindow" }
```

- 重新安装：`plugin_manager` → `install_bundle`，target 传 `E:\my_try\browser pipwindow`；或在「插件 → 添加插件」选这个目录。
- 卸载：`plugin_manager` → `remove_bundle`，target 传 `dsh-ai-work-pip`；重启 DSH 后浮窗消失，浏览器视图不受影响。
- 备份：安装前 profile 的 `package.json` / `pnpm-lock.yaml` 备份在
  `C:\Users\admin\Documents\deepseek-harness\default-workspace\_work\plugin-backup-20261121-095600\`。
- 改了 `lib/client.js` 后**不需要重装**（profile 里是 link），重新加载界面即可加载新代码。
- **Windows 桌面端 Ctrl+R 无效**：这个发行版在 Windows 上执行 `Menu.setApplicationMenu(null)`，没有菜单就没有 `reload` 的快捷键。正确入口是**右键任务栏通知区的 DSH NEXT 托盘图标 →「重新加载界面」**（托盘菜单里还有「退出并重启」，会弹确认）。托盘图标被折叠时先点任务栏的 `^` 展开。
- 在普通浏览器里打开 Web GUI（`http://127.0.0.1:<port>/`）时，F5 / Ctrl+R 正常工作。
- 改完代码的最小验证：`node --check lib/client.js && node scripts/verify.mjs`（需要浏览器视图里有页面先）。维护流程见 [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md)。

## 文件

| 文件 | 作用 |
| --- | --- |
| `package.json` | bundle manifest：`dsh.bundle.patch` + `dsh.client`（`platform: web`、`immediately`、`inject`） |
| `cordis.patch.yml` | 插入 `ai-work-pip` 这一行 |
| `lib/index.js` | 宿主半区：状态/帧流/输入/控制路由、9 个浏览器工具 |
| `lib/browser.js` | 私有 Chromium 控制器：启动、多标签、CDP、screencast、快照 ref、元素拾取、窗口摆放、孤儿清理 |
| `lib/config.js` | 读取 `~/.dsh/ai-work-pip.config.json` 与环境变量 |
| `lib/client.js` | 全部界面与订阅逻辑 |
| `locale/zh.json`、`locale/en.json` | 插件页标题与描述（`meta.title` / `meta.description`） |
| `icon.svg` | 插件图标（36×36 视口，屏幕 + 内嵌小窗） |
| `docs/UPSTREAM-CONTRACT.md` | 上游契约：用了什么、失败怎么降级、升级怎么核对 |
| `docs/USER-NEEDS.md` | 需求分析：面向人的使用场景（项目级自动化开发），路线图的输入 |
| `docs/RESEARCH.md` | 同类项目调研（GitHub）：Skyvern / Cline / DevTools / Electron 置顶，及我们因此做的决定 |
| `docs/RELEASE-PLAN.md` | 发布计划：离上架还差什么、P0/P1/P2 任务与验收 |
| `LICENSE` | MIT |
| `docs/MAINTENANCE.md` | 维护手册：版本与发布、上游监测、验证体系、路线图、风险登记 |
| `docs/CHANGELOG.md` | 变更记录 |
| `scripts/verify.mjs` | 自动冒烟：`node scripts/verify.mjs`（自动发现调试端口，8 项） |
| `scripts/test-refs.mjs` | 稳定 ref 回归（纯单测，自动起 headless Chrome） |
| `scripts/test-pick.mjs` | 元素拾取回归（纯单测） |
| `HOW_TO_TEST.md` | 验收清单 |

## 已知限制

- 浮窗只是**视图**，不转发鼠标键盘；「选择元素」只读取元素 ref 交给 Agent，点击本身不会传给网页。它和右栏原生面板可以同时看同一个浏览器。
- 一个宿主只有一个浏览器：浮窗跟随「当前被观看的标签页」，不是每个会话一个画面。
- 画面按 `object-fit: contain` 放进窗口，比例不匹配时留黑边（无头模式固定 1280×800；有头模式随窗口变化）；默认 460×346 就是按 16:10 选的，加了 trace 行后会有细窄黑边。
- 与右栏原生面板同时打开时会互相遮挡（浮窗是 frame 级浮层），把浮窗拖开即可。
- 置顶打开的浮动窗口**不受本插件控制大小和位置**（由操作系统拖动/缩放），也**不会跨刷新保持**：Document PiP 必须由一次点击触发，页面重新加载后需要再点一次「⊤」。
- 页内退化模式（没有 Document PiP 的环境）里，置顶到 2000 会盖住审批弹窗；浮窗面积有限又只占一角，但仍建议先取消置顶再处理审批。系统级浮动窗口同理，它盖在应用之上，必要时把它挪开。
- 页内置顶，不是 OS 级置顶窗口：「置顶」只在页面图层里永远最高（2000，盖住菜单与工具提示），不会盖住其它应用。
- 暗色主题走主题变量，但本机未切换主题做逐项比对。
