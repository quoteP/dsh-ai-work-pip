# 全屏接管 · 复审与路线（codex）

> 复审对象：仓库 `855a75f`（发布态 npm `0.1.0`，代码已远超发布版）。
> 复审日期：2026-12-09。**本文只写文档，未改任何代码。**
> 立场：不是"帮你把想做的事论证成对的"，是把代价和替代方案摆到桌上再排期。

## 0. 六问六答（结论先给）

| # | 问题 | 判断 |
| --- | --- | --- |
| 1 | 菜单栏藏不住，全屏接管还值得做？ | **"全屏"这个前提基本不成立**（客户端 `requestFullscreen()` 就能让 Electron 窗口全屏、原生菜单随之隐藏；即使菜单栏是自绘 HTML，接管层也能盖住它）。所以全屏不构成阻断。但**"接管"整体不该排在前三**：先做「借出真实窗口」，它用 0 坐标风险覆盖同一类需求。 |
| 2 | 与 computer-use / browser-view 比，独特价值？ | 与 browser-view **不重复**（上游只有只读流，没有输入通道）；与 computer-use 只在 **headless 常驻** 时互补（那个页面没有窗口，系统级键鼠点不到）。但**"自由输入"与项目自己写死的"只读"定位冲突**，README 已对 0.1.0 用户承诺"不转发鼠标键盘"。 |
| 3 | 坐标继续"比例 + layout metrics"？ | 方向对，但不完整。要补三件：**帧=视口的断言**、**消掉 letterbox**（不要 `object-fit:contain`，用 `aspect-ratio`）、**pick 通道优先于 pointer 通道**（元素派发零像素风险）。宿主侧另加 `Emulation.setFocusEmulationEnabled`，否则 headless 页面收不到键事件。 |
| 4 | 与 browser-view 并存 + 两源统一？ | 并存保留（已验证），但把 `source === 'self' ? … : …` 收敛成**一张能力表**：形状统一、**能力不统一**（ref / 截图 / 输入只有自带源有）。不要给上游加输入，那是越界。 |
| 5 | 开关默认关是否够？ | **不够。**要三层关闭 + 一条 fail-closed：宿主配置关 → 收到输入**丢弃并回执**（绝不静默转发）；客户端每次显式手势 + 90 秒空闲自动退出；代码级一段一文件可删。**还要给输入通道加本机鉴权**（现在 socket 是 anonymous loopback，本机任意进程都能连）。 |
| 6 | 发布优先级？ | **先发**：0.1.1 + 市场 → 文档一致性 → **借出窗口** → 探针闭环（9/9）→ 元素回传 → 接管。P0–P3 合计约 6.5 人日，失败都可见；接管的失败是**静默的**（人以为点到了），所以排最后。 |

---

## 一、现状与约束

### 1.1 代码事实（已逐行核对）

| 事实 | 位置 | 影响 |
| --- | --- | --- |
| 上行消息只处理 4 种：`attach` / `request-frame` / `select-tab` / `close-tab` | `lib/index.js:545-585` | **没有任何输入转发**；`lib/browser.js` 里没有一处 `Input.dispatchMouseEvent` |
| `window-probe` 探针路由仍在 | `lib/index.js:486-513` | 复验用；P0 清理或保留 |
| 宿主拿不到 Electron 窗口 | 见 1.2 实测 | 无 `setFullScreen` / 无 frameless 独立窗 |
| 视口已钉死 `Emulation.setDeviceMetricsOverride(1280×800, dsf=1)` | `lib/browser.js:470-479` | 帧=视口有了基础，但**没有断言** |
| 帧消息只带 `width/height`（取自 screencast metadata） | `lib/browser.js:495-507`、`lib/index.js:558-575` | 客户端无法自检"这张图到底是什么尺寸" |
| 帧渲染 `object-fit:contain; object-position:center top` | `lib/client.js:1380` | 画面里有按帧宽高比产生的 **letterbox**；比例换算必须减去它（上一轮误差来源之一） |
| 关闭浏览器会删 profile 目录 | `lib/browser.js:779-789` | **重启即丢 cookie**；「借出窗口」必须先解决这一条 |
| 配置只在 `apply()` 时读一次 | `lib/index.js:425`、`lib/config.js:18` | 改 `headless` 需重启 DSH，不能运行时切 |
| 客户端是单文件一个 factory（3069 行） | `lib/client.js:38-40` | 客户端**不要拆文件**（要动 loader）；宿主可以拆 |

### 1.2 平台事实（本机实测，2026-12-09）

1. **宿主不是 Electron 主进程**：`GET http://127.0.0.1:8198/api/ai-work-pip-browser/window-probe` →
   `{"electron":false,"error":"Error: Cannot find module 'electron'\nRequire stack:\n- E:\\my_try\\browser pipwindow\\lib\\index.js"}`
   → 宿主是独立 Node 进程 / Electron 子进程，**BrowserWindow 这条路在平台层封死**（不是"再试试"的问题）。
2. **菜单是窗口 chrome，不是页面内容**：DSH NEXT 窗口（pid 10204）顶部有「☰ 应用 编辑」+ 右侧 最小化/恢复/关闭；UIA 只暴露了三个窗口按钮，页面内容没有被暴露 → 菜单属于窗口层（Electron `Menu`）。
   `app.asar` 里 `setFullScreenable` / `enter-html-full-screen` / `hideMenuBar` / `setMenuBarVisibility` 出现 **0 次**，`autoHideMenuBar` 3 次 → 应用**没有**拦截 renderer 的全屏请求。
   **推论**：从渲染进程 `document.documentElement.requestFullscreen()` 会让 BrowserWindow 进入全屏、原生菜单随之隐藏 —— 与 `docs/FULLSCREEN-PLAN.md:14` 上一轮的观察一致，与 `:91`"菜单栏只能用户手动全屏隐藏"的结论**冲突**。后者只证明了"宿主调不到 setFullScreen"，不能推出"客户端全屏不了"。
   ⚠️ 这一条**必须在 S0 花 30 分钟复验**（一次点击 + 两张截图），它是"要不要做全屏"的唯一开关。
3. **本机上游 browser-view 是关闭的**：`~/.dsh/profiles/desktop/cordis.patch.yml` 里 `web-ui-browser-view: disabled: true`；`/api/dsh-browser-view/state` 对匿名请求回 **401**。
   → 本机上 Agent 用的浏览器**就是** 自带 headless Chromium，右栏那个"控制器"不在。这既说明"接管"在本机确有真实场景，也说明**"借出窗口"能立刻解决同一件事**。
4. 自带浏览器工具可用（本会话 `browser_*` 工具即本插件注册的 9 个）。

### 1.3 文档与代码已经漂移（发布前必须修）

| 文档 | 写了什么 | 实际 |
| --- | --- | --- |
| `AGENTS.md:37` | 上行含 `pointer` / `scroll` / `key` / `text` | 代码里不存在（回滚残留） |
| `lib/client.js:25-27` | "从不发送 `select-tab`" | `lib/client.js:2191` 就在发 |
| `README.md:157` | "本插件从不发送 `select-tab`" | 同上（面向用户的错误承诺） |
| `README.md:58` | "只读预览：画面上的点击不会传给网页" | 一旦做接管就**作废** |
| `README.md:32` | "只读；…不转发鼠标键盘" | 同上；这是对已发布版本用户的承诺 |
| `scripts/ui-smoke.mjs:26` | 默认 GUI `http://127.0.0.1:4413` | 现网是 `8198`，不设 `DSH_WEB_URL` 就跑不起来 |
| `docs/USER-NEEDS.md:40/:75` | 接管 = 一键到右栏原生面板；"只读是产品定位，不是缺陷" | 与 `AGENTS.md` 开头"核心价值…能接管"互相矛盾 |

**这条比任何技术方案都先要裁决**：`USER-NEEDS` 把"接管"定义为"指路"，`AGENTS.md` 定义为"动手"。两个定义对应两条完全不同的路线。

### 1.4 硬约束（继承 + 新增）

1. 只改本仓库；loopback-only；文件 CRLF；宿主改动需重启 DSH。
2. 客户端单 factory，不拆文件；宿主可拆 `lib/*.js`。
3. **新增（安全）**：WS 是 `auth:'anonymous'` + loopback 校验。**一旦转发输入，本机任意进程就能代替人操作用户已登录的页面**。这不是"以后再说"的细节，是接管的准入门槛。
4. **新增（承诺）**：README 已对 0.1.0 用户承诺"只读、不转发鼠标键盘"。改行为必须走版本 + 文案，不能偷偷开。

---

## 二、逐条回答

### 2.1 问 1：既然菜单栏藏不住，"全屏接管"还值得做吗？

**判断：值得做的不是"全屏"，是"人能对那个页面动手"；全屏只是它的一个可选外壳，而且前提基本不成立。**

三条理由：

1. **前提基本不成立**（1.2-2）。客户端 `requestFullscreen()` 就能让窗口全屏；`app.asar` 里没有任何 `setFullScreenable(false)` 或 `enter-html-full-screen` 拦截。即使退一步：如果菜单栏其实是页面自绘的，接管层（`position:fixed` 覆盖层）本来就会盖住它 —— **两条路都不会被菜单栏卡死**。上一轮的"长期平台边界"结论，是把"宿主拿不到 Electron API"错误地推成了"菜单栏无法隐藏"。
2. **全屏与坐标正确性已经解耦**。`0b2cb78` 之后，输入映射的正确性只依赖"帧图元素矩形 → 0..1 比例 → 宿主按 1280×800 换算"，**与窗口是否全屏、多大、DPI 多少都无关**。上一轮"全屏 → 视口变化 → 偏移"的因果链已经断了。所以全屏不再是接管的必要条件，只是"看着大一点"。
3. **同一需求有更便宜的形态**：

| 形态 | 成本 | 能覆盖 | 代价 |
| --- | --- | --- | --- |
| **A 借出真实窗口**：`headless:false`（已支持）+ 宿主 `Browser.getWindowForTarget` / `Browser.setWindowBounds` / `Page.bringToFront` | 1–1.5 人日 | 原生键鼠、原生 IME、文件选择框、新 window、alert —— **全都能用** | 屏幕上真的出现一个 Chrome 窗口；需保留 profile 才有 cookie |
| B 现状：窗口最大化 + 只读浮窗 | 0 | 只能看 | 人点不进去；"看着能点"容易误解 |
| C 页内接管层（比例 → CDP 像素派发） | 3.5–4 人日（click） + 2.5（键） | 人可点可输 | screencast 看不见原生 UI；IME 要自建；每类页面都要重验；失败是**静默**的 |
| D 独立 BrowserWindow / 浏览器内嵌 | 不可行 | — | 宿主非主进程；Electron 帧/窗口控制不可达（`docs/FULLSCREEN-PLAN.md` §六） |

> **更正（2026-12-10，见 `docs/RESEARCH-0.2.md`）**：本节曾写"平台没有插件右栏槽位"，此结论**错误**。右栏 tab 有入口：`ctx.reflect.provide('sidebarRightTabs')` + slot `sidebar.right.pane.tab`，`dsh-better-sidebar` 已在用该注册方式。右栏面板是可行的 P1 项。

**建议**：A 做成主路径（P1），C 降级为"门后可选"（P4/P5），B 保留默认。若 A 验收通过、且没有"页面必须留在 headless 里"的真实理由，C 可以不做。

### 2.2 问 2：与 computer-use / browser-view 比，独特价值在哪？是否重复建设？

**判断：与 browser-view 不重复（它没有输入通道）；与 computer-use 只在 headless 常驻时互补；但"自由输入"与项目自己写死的只读定位冲突。**

- **browser-view**：同一份 CDP 流的另一个订阅者，右栏面板，`docs/UPSTREAM-CONTRACT.md` 明确是只读状态 + 只读流。**它没有输入通道**，所以"接管"不是重复建设；重复的只是"显示帧"，这一点已经用"装了用上游、没装用自带"消化掉了。
- **computer-use**：系统级键鼠，只能作用于**屏幕上可见**的窗口。默认 headless 下那个页面**没有窗口**，系统级坐标无从下手 —— 这是唯一无法互相替代的点，也是插件"接管"唯一站得住的理由。但一旦走形态 A（可见窗口），computer-use 立刻能接管同一件事 → **"接管"的独特性只在"页面常驻 headless"时成立**。
- **产品定位冲突（最要紧）**：`docs/USER-NEEDS.md:75` 写的是"只读是产品定位，不是缺陷"，`:40` 把接管定义为"一键到右栏原生面板（已通）"；而 `AGENTS.md` 开头和 `README` 的宣传语把"能接管（全屏后点击/输入）"写成核心价值。**先把这条裁决掉，再谈实现**。我的建议：对外继续用 USER-NEEDS 的定义（指路 + 借出窗口），"动手"作为实验特性，不进宣传语。

**建议的对外叙事顺序**（价值/成本比从高到低）：
1. **看见**（浮在所有窗口最上层，不切屏）—— 已发
2. **借出**（headless 页面借到真实窗口，原生操作）—— 1.5 人日
3. **指路**（人点画面上的元素 → 把元素身份交给 Agent）—— 2.5 人日
4. **动手**（页内自由输入）—— 4~6 人日，且要改对外承诺

### 2.3 问 3：坐标方案，继续"客户端发比例 + 宿主按 metrics 换算"？有更稳的吗？

**判断：方向对（客户端只发 0~1 比例、不做 DPR 运算），但必须补四件，且"元素派发"优先于"像素派发"。**

1. **把不变式写进协议并断言**：`帧 = 页面视口`。帧消息补 `viewport {w,h,dsf}` 与 `pinned:true`；宿主每 tab attach 后用 `Runtime.evaluate` 取 `innerWidth/innerHeight` 比对一次，不等则降级为"按 deviceWidth 等比缩放"并打诊断。**没有这条断言，所有坐标调试都是在猜**（上一轮 13.6% 偏移正是这么来的）。
2. **消掉 letterbox，而不是算它**：接管层里不要用 `object-fit:contain`。外层盒子用 `aspect-ratio: W/H`，图 `width/height:100%` → **图元素矩形 == 画面内容矩形**，客户端只剩一次 `getBoundingClientRect` + 减法。现在的 460×346 默认窗口相对 16:10 帧就带着约 1.5% 的 letterbox，越大越准只是个巧合。
3. **两条通道，优先级不同**：
   - **pick 通道（先做）**：比例 → 宿主 `document.elementFromPoint(x,y)` → 元素身份（pickId / selector / 文本）→ 复用已有 `browser_click` 路径。**零像素风险**，偏 20px 仍命中同一元素，且产出可交付给 Agent 的东西。
   - **pointer 通道（接管）**：比例 → `Input.dispatchMouseEvent`。像素派发不可避免（canvas / hover / drag / 地图），但**每次派发前后各取一次 `elementFromPoint`**，把"预期元素 / 命中元素 / 客户端点"一起写日志 —— 校准从**试错**变成**断言**。
4. **headless 的焦点陷阱**：`Emulation.setFocusEmulationEnabled({enabled:true})`。headless 页面默认可能"没有焦点"，`Input.dispatchKeyEvent` 会静默丢失 —— 上一轮"CDP 单测能过、端到端掉键"很可能就是这一类。

关于 DPI 与滚动条，逐项判断：

| 疑点 | 判断 |
| --- | --- |
| 真机 DPI（125%/150%） | **与本案无关**：`getBoundingClientRect` 与 CDP 输入坐标都是 CSS px，且 `dsf=1` 已钉死；OS 缩放只影响像素怎么上屏 |
| 滚动条 | `--hide-scrollbars` 已在 `lib/browser.js:91`，保留；且 screencast 拍的就是视口，页面滚动不改变"帧=视口" |
| 时序错位（帧旧、点了新位置） | 真实存在：客户端记录"发送输入时的帧 seq"，宿主回执里带处理时的 `innerWidth/Height` 与 `scrollX/Y`，不一致就拒绝该次输入并提示"画面已过期" |

### 2.4 问 4：与 browser-view 并存是否合理？两源行为要不要统一？

**判断：并存保留（已是事实、已验证）；统一"接口形状与能力声明"，不统一"能力本身"。**

- 现状问题不是"并存错"，而是**两条源的知识散落在 UI 里**：`lib/client.js:1884` 的 `source === 'self' ? selfSocketPath : socketPath`，加上头部注释与实际行为矛盾（`:25` vs `:2191`）。这是回滚/加功能最容易出错的地方。
- 建议收敛成一张能力表：

```
SourceAdapter = {
  id: 'self' | 'upstream',
  state(), subscribe(handlers), selectTab(id), closeTab(id), restart(),
  caps: { input:boolean, tabs:boolean, refs:boolean, screenshot:boolean, sessionId:boolean, mode:string }
}
```

- **接管只在 `caps.input === true`（= 自带源）时出现**，UI 用一句"上游只读，接管仅对自带浏览器可用"代替沉默；这比"按钮灰着但不解释"友好。
- 差异处置：
  - 标签：`normalizeTab`（`lib/client.js:378-391`）已统一，保持；`sessionId` 上游有、自带没有 → 用 `null` 而非缺字段。
  - ref：只在自带源存在（`REF_ATTR` 打在页面里）。**不要**给上游伪造 ref；文档写清"ref 仅自带浏览器"。
  - 截图：自带源有 `browser_screenshot`（真实图片块），上游没有 → 用能力位区分，不追求一致。
- **不要**为了"统一"给上游加输入通道：越界（改别人契约）、会钉住 `selectionPinned` 语义、且违反"只改本仓库"的硬约束。

### 2.5 问 5：开关默认关闭是否足够？回退路径怎么设计？

**判断：不够。需要"三层关闭 + 一条默认失败 + 一条本机鉴权"。**

三层关闭（越靠内越严格）：

| 层 | 载体 | 行为 | 生效方式 |
| --- | --- | --- | --- |
| 1 宿主配置 | `config.takeover.enabled`（默认 `false`） | 关闭时**收到任何输入消息一律丢弃并回 `{kind:'action', action:'input-refused', reason}`**，绝不静默转发 | 改配置 + 重启 DSH |
| 2 会话（客户端） | 每次进入需**显式手势**（双击/按钮），不能由配置自动进；90 秒无输入自动回只读并提示 | 人随时能松手 | 刷新页面即可回退 |
| 3 代码 | 宿主 `lib/takeover.js`（新文件）+ 客户端 client.js 内**带起止标记的一段 + 单一调用点** | 整体 revert 一个提交即可 | `git revert` |

- **本机鉴权（准入门槛）**：进入接管时宿主生成 6 位一次性 code，经 `/state` 下发并显示在浮窗；客户端 `attach` 时带上，不匹配则**拒绝输入消息**（帧流仍可用）。理由见 1.4-3：socket 是 anonymous loopback，本机任意进程都能连，不加这一条等于把"代替人操作已登录页面"的能力开放给本机一切程序。
- **fail-closed 的一条具体含义**：任何异常路径（code 不匹配 / tab 已切 / seq 过期 / 宿主正忙）都必须**不派发**并回执，而不是"尽力发一次"。
- **回退路径（出问题时的处置顺序）**：
  1. 松手 90 秒 → 自动回只读，帧流不断；
  2. 浮窗「暂停接管」→ 客户端不再发输入；
  3. 改配置 + 重启 DSH → 宿主侧彻底关；
  4. `git revert` 对应阶段提交。
- **产品级回退**：接管失败/退出后，`×N`、重启按钮、介入栏必须**仍然可用** —— 不要把旧功能挂在接管层里。

### 2.6 问 6：发布优先级（npm 0.1.1、市场、元素回传、全屏接管）

**判断：先发"已经能用且已验证"的东西，再修"文档一致性"，然后才碰输入。**

| 顺序 | 事项 | 人日 | 为什么在这个位置 |
| --- | --- | --- | --- |
| 1 | **npm 0.1.1**（9 工具 / headless / 多标签 / ref / 截图 / console / 视口修复 / 401 回退） | 0.5 | 0.1.0 与仓库差了一个功能代际；"装了没效果"是最大支持成本。且**只有发出去了，才谈得上改"只读"承诺** |
| 2 | **市场提交**（`2BingLing/dsh-market` `plugins.json`，按 GitHub 仓库收录，材料见 `docs/MARKET-SUBMIT.md`） | 0.5（等 review） | 与 1 同批；市场看 README 第一眼，所以 3 要先于它发布 |
| 3 | **文档一致性修正**（AGENTS.md 协议表、client.js 头注释、README:157、smoke 默认端口、CHANGELOG `[Unreleased]`、FULLSCREEN-PLAN 结论段） | 0.5 | 外部读者按文档用会失败；也让"接管"的定位有据可依 |
| 4 | **借出真实窗口**（P1） | 1.5 | 成本最低、覆盖"登录/验证码/纠正填错"这类最痛的动手需求，**零坐标风险** |
| 5 | **探针闭环 9/9**（P2） | 1 | 把"坐标对不对"从试错变成断言；是元素回传的地基 |
| 6 | **元素选择回传**（P3） | 2.5 | 收益/风险比最高的新能力；复用 P2 的管线 |
| 7 | **click-only 接管**（P4，门后） | 3.5 | 失败静默，必须排在所有"失败可见"的事之后 |
| 8 | **键盘/文本**（P5，门后） | 2.5 | IME 风险最高、收益最低（登录框 90% 是英文/数字，可用形态 A 覆盖） |

> 一句话：**"点名"先于"下手"。** 表里前 6 行（= P0–P3）失败都会被人立刻发现；第 7 步以后失败是"人以为点到了"。

### 2.7 三个顺手发现（会改变排期，不属于你的六问）

1. **ref 会漂移**：`snapshot()` 每次重新编号（`lib/browser.js:670-671` 打 `data-pip-ref` 属性，`:689-690` 重建 map 并 `page.refs.clear()`）。如果"人选的元素"直接给 Agent 一个 `e7`，Agent 中间只要调一次 `browser_snapshot`，`e7` 就指向**另一个元素**，然后 `browser_click(ref=e7)` 会**静默点错**。
   → 元素回传必须发**稳定锚点**（一次性 `pick-xxxx` 属性 / `pickId` + `selector`），并让 `snapshot` 不覆盖它。
2. **profile 被删**：`lib/browser.js:779-789` 关闭即删 profile → 「借出窗口」必须先加 `keepProfile`，否则借出去登录完一收回，cookie 全没。
3. **配置只读一次**：`lib/index.js:425` 启动时读一次 → "运行时切 headless"需要让 `/restart` 接受一次性覆盖参数（`{headless:false, keepProfile:true}`），不要指望改文件。

---

## 三、推荐路线（分阶段）

总览：**先发、再借、再量、再指、最后才动手**。每阶段一个提交、单一可回滚点。

| 阶段 | 目标 | 人日 | 失败是否可见 | 门 |
| --- | --- | --- | --- | --- |
| P0 | 发布 0.1.1 + 市场 + 文档一致性 | 1.5 | 可见 | — |
| P1 | 借出真实窗口 | 1.5 | 可见 | — |
| P2 | 探针闭环（9/9 断言 + 自动化） | 1 | 可见 | P1 可并行 |
| P3 | 元素选择回传（pick → Agent） | 2.5 | 可见 | P2 绿 |
| P4 | click-only 接管（门后） | 3.5 | **静默** | S0 复验 + P2/P3 绿 + 真实场景清单 |
| P5 | 键盘/文本（门后） | 2.5 | **静默** | P4 稳定一周 |

**建议的停止点：P3 之后。** 合计约 6.5 人日，覆盖"看 → 借 → 指"三段；P4/P5 只在"必须有页面沉在 headless 里、且用户不接受弹窗"时启动。

### S0（0.5 人日）全屏事实复验 —— **只在决定做 P4 时做**

- **改动范围**：无功能代码。临时在 DevTools Console 执行 `document.documentElement.requestFullscreen()`；可选扩展现有 `/window-probe` 返回 `innerWidth/innerHeight/devicePixelRatio`（不新增路由）。
- **验证**：computer-use 对 DSH 窗口拍"前/后"两张截图 → 菜单栏是否消失；Console 里 `document.fullscreenElement !== null`；`innerWidth` 变化。
- **验收**：一句结论（全屏能否隐藏菜单）+ 两张截图入库 `docs/media/`。
- **回退**：`Esc` 退出全屏；不改代码。

### P0（1.5 人日）发布与一致性

- **改动范围**：
  - `package.json`：`version` → `0.1.1`（不新增依赖）。
  - `docs/CHANGELOG.md`：把 `[Unreleased]` 切成 `0.1.1`，写清 headless/9 工具/多标签/ref/截图/视口修复/401 回退。
  - `README.md`：删掉 `:157` 与 `:58` 里"从不发 select-tab / 点击不会传给网页"中**已不成立**的表述（`select-tab` 现在会发，用来切页）；保留"只读"承诺（本轮不改输入行为）。
  - `AGENTS.md`：协议表去掉 `pointer/scroll/key/text`（或标"未实现，见 CODEX-REVIEW.md"）；`scripts/ui-smoke.mjs:26` 默认端口改 `8198` 或强制读 `DSH_WEB_URL`。
  - `lib/client.js:25-27`：改注释（说明"切页会发 select-tab，接管不会"）。
  - `docs/FULLSCREEN-PLAN.md`：把 `:91` 的结论改成"宿主不可达 Electron；客户端全屏待复验"。
  - 新增 `scripts/check-contract.mjs`：断言"文档里列的上行消息 ⊆ 代码里处理的 kind"，防再次漂移（进 CI）。
- **验证**：`node --check lib/*.js`；`DSH_WEB_URL=http://127.0.0.1:8198 node scripts/ui-smoke.mjs` 全绿；`npm pack --dry-run` 包内无开发截图；`node scripts/check-contract.mjs` 退出码 0。
- **验收**：`npm view dsh-ai-work-pip versions` 出现 0.1.1；市场 issue/PR 已提交；上述脚本全绿。
- **回退**：npm `deprecate`（不建议 `unpublish`）；文档一致性修正可单独 revert。

### P1（1.5 人日）借出真实窗口

- **改动范围**：
  - `lib/browser.js`：新增 `showWindow()` / `hideWindow()`（`Browser.getWindowForTarget` → `Browser.setWindowBounds({windowState:'normal', 1280×800})` → `Page.bringToFront`，headless 时返回结构化 `{ok:false, reason:'headless'}`）；`keepProfile` 生效（不删 profile，`sweepOrphans` 兼容）。
  - `lib/config.js`：新增 `keepProfile`（默认 `true`）、`profileDir`（默认 `%TEMP%\ai-work-pip-profile`）。
  - `lib/index.js`：`/restart` 接受 `{headless, keepProfile}` 一次性覆盖；新增 `/api/ai-work-pip-browser/show`（loopback，POST）。
  - `lib/client.js`：浮窗头部一个「借出窗口」按钮（仅自带源 + `running` 时出现）；headless 时先弹确认"将以可见模式重启（当前标签页会重置，cookie 保留）"。
- **验证**：真机 → 点按钮 → 屏幕出现 1280×800 Chrome → 在上面登录一个测试站 → 点「收回」→ Chrome 消失 → 再 `browser_navigate` 同一站，`browser_snapshot` 里仍是登录态（截图入 `docs/media/`）。
- **验收**：`/show` 返回 `{ok:true, bounds:{left,top,width,height}}` 与 `Browser.getWindowForTarget` 一致；cookie 跨重启保留；隐藏后屏幕无残留窗口。
- **回退**：删路由 + 隐藏按钮；`keepProfile:false` 回到旧行为（删目录）。

### P2（1 人日）探针闭环 —— 把"坐标对不对"变成断言

- **改动范围**：
  - 宿主 `lib/index.js`：WS 增 `pointer-probe {u,v,seq}` → 返回 `{kind:'probe-result', point:[x,y], element:{tag,text,rect}, viewport:[w,h], scroll:[x,y], seq}`；每次追加一行到 `%TEMP%\ai-work-pip-input.log`（重建上一轮的验证手段，只读）。
  - `lib/browser.js`：帧消息补 `viewport:{w,h,dsf}`；attach 后断言 `innerWidth/Height === 1280/800`，不等则打诊断。
  - 客户端：仅当 `location.search` 含 `pipProbe=1` 时渲染一个调试条（点画面 → 发 probe → 角标显示回执）。**不进正常 UI**。
  - 新增 `tests/fixture/coords.html`：3×3 网格（10/50/90%），每格显示自己的名字与点击坐标回显。
  - 扩展 `scripts/ui-smoke.mjs`：打开 GUI + `pipProbe=1`，用真实鼠标事件点 9 个格子，读角标断言元素名。
- **验证**：9/9 命中；`ui-smoke` 里自动跑（无需人眼）；日志里每行都有 `u,v / x,y / viewport / element`。
- **验收**：**9/9 且可重复**（连跑 3 次不漂移）；`ui-smoke` 退出码 0；`pipProbe` 关闭时 DOM 与现在一致（截图对比）。
- **回退**：`pipProbe` 不开即零影响；删调试条 = 回到今天。

### P3（2.5 人日）元素选择回传（pick → Agent）

- **改动范围**：
  - 宿主新增 `lib/takeover.js`（先只放 pick）：`pickAt(u,v)` → `elementFromPoint` → 命中已打标记的元素则复用；否则打**稳定锚点** `data-pip-pick="pick-<8hex>"`（**不要**用 snapshot 的 `e<N>`，见 2.7-1）→ 返回 `{pickId, tag, text, box, selector?}`；**不派发任何输入**。`lib/browser.js` 的 `snapshot()` 不得清除该属性。
  - `lib/index.js`：WS 增 `pick {u,v}` → `{kind:'pick-result', ...}`。
  - `lib/client.js`：浮窗"指向模式"（按住 Alt 或点放大镜）→ 单击画面 → 角标"已选中：<text>" → 「交给 Agent」把 `请处理 [pick:…] <text>` 塞进**已有介栏的草稿**（`inputActions.setDraft`），由人决定发送。
- **验证**：真机 + `coords.html`：指一个按钮 → 角标 pickId 与随后 `browser_snapshot` 中同一元素的标记一致；`browser_click({selector})` 命中同一元素；**再 snapshot 一次，old pickId 仍指向原元素**（防漂移回归用例）。
- **验收**：3 个不同类型元素（按钮 / 链接 / 输入框）各指一次，点对；漂移回归用例通过；`README` 增一节"指向模式"。
- **回退**：指向模式默认关；删 `lib/takeover.js` 与按钮。

### P4（3.5 人日，门后）click-only 接管

- **启动门槛（三条全满足才开工）**：① S0 结论明确（全屏可用或接管层可盖住菜单）；② P2 9/9 + P3 已上线一周无坐标类 issue；③ 有 ≥2 个**具体**场景是"借出窗口解决不了"的（写进本文附录）。
- **改动范围**：
  - 宿主 `lib/takeover.js`：`pointer(u,v,type)`；前置 `Emulation.setFocusEmulationEnabled`；派发前后 `elementFromPoint` 记录；`config.takeover.enabled` 门；`input-refused` 回执；6 位 code 鉴权。
  - `lib/index.js`：`/state` 下发 `takeover:{available, code?}`；WS 增 `pointer` / `takeover-claim`。
  - `lib/client.js`：接管层（`aspect-ratio` 盒 + `pointerdown/up` + `setPointerCapture` + Esc 退出 + 90s 空闲退出 + 顶栏提示"接管中 · 你在直接操作页面"）；可选 `requestFullscreen()`（失败静默降级为窗口放大）。
  - `lib/config.js`：`takeover.enabled=false`、`takeover.idleMs=90000`。
- **验证**：`coords.html` 页面自报 `click` 的 `clientX/Y`（`document.addEventListener('click', …)`）与宿主计算值一致；点 radio / checkbox / 链接跳转各一次；关闭接管后点击**不产生任何变化**；`takeover.enabled=false` 时手发 `pointer` 得到 `input-refused` 且页面无变化。
- **验收**：上述 5 条全绿 + 一次 30 分钟真人使用无"点偏"投诉；`ui-smoke` 增接管开/关两条断言。
- **回退**：配置关 + 客户端隐藏按钮；单提交 revert。

### P5（2.5 人日，门后）键盘与文本

- **改动范围**：`Input.insertText` + Backspace/Enter/Tab/方向键；中文走 `insertText`（**不做 composition/拼音联想**）；`text` 消息按批发送（防按键风暴）。
- **验证**：真机填一个中英混合表单并提交成功；`Tab` 焦点移动正确；拼音输入法下不产生脏字符；输入法弹窗在页面上不出现也不报错。
- **验收**：表单值逐字符正确（截图 + `browser_snapshot` 读 `value`）。
- **回退**：同 P4。

---

## 四、风险表

| # | 风险 | 触发条件 | 影响 | 缓解 | 残余 |
| --- | --- | --- | --- | --- | --- |
| R1 | 坐标静默错位（人以为点 A，其实点 B） | letterbox / 视口未对齐 / 帧过期 | **高**：人做了错操作，Agent 与人对页面的认知分叉 | 帧=视口断言；`aspect-ratio` 消 letterbox；pick 优先于 pointer；派发前后 `elementFromPoint`；seq 过期即拒绝 | 中 |
| R2 | 全屏后视口变化再次引入偏移 | 走 S0 并启用全屏 | 中 | 输入只依赖图元素矩形，与窗口尺寸无关；`dsf=1` 已钉死 | 低 |
| R3 | 本机任意进程经 WS 注入输入 | 接管开启 | **高**：已登录会话被代替操作 | `enabled` 默认关 + fail-closed + 6 位 code + 90s 空闲退出 | 中 |
| R4 | headless 收不到键事件 | 未开 focus emulation | 中：掉键/掉焦点 | `Emulation.setFocusEmulationEnabled`；P5 前置必验 | 低 |
| R5 | IME / 中文 | 拼音联想、候选框 | 中 | 只做 `insertText`；文档写明"不支持拼音联想"；引导用形态 A | 中 |
| R6 | screencast 看不到原生 UI（文件框 / 新 window / alert） | 任何页面 | 中：接管"缺一块" | 对外写明"接管 ≠ 完整浏览器"；这类场景引导"借出窗口" | 确定 |
| R7 | 借出窗口打扰用户（与"不抢焦点"定位冲突） | 用户点按钮 | 中 | 只由人手触发，绝不自动弹；收回后隐藏；默认仍是 headless | 低 |
| R8 | ref 漂移导致 Agent 点错元素 | 人给 `e<N>`，中间又 snapshot | **高** | 用稳定 `pickId`；`snapshot` 不清除 pick 属性；加回归用例 | 低 |
| R9 | 文档/代码持续漂移 | 每次加功能 | 中：外部用户按文档用会失败 | `scripts/check-contract.mjs` 进 CI；每阶段更新 CHANGELOG | 低 |
| R10 | 回滚不彻底（上一轮残留先例） | 一次提交里混多件事 | 中 | 每阶段一个提交；宿主放新文件；客户端一段、一个调用点、带标记 | 低 |

---

## 五、明确"不做什么"

1. **不做 Electron 独立 BrowserWindow / always-on-top 原生窗**：宿主不是主进程（§1.2-1 实测），平台封死。
2. ~~不做浏览器内嵌 / 右栏插件 tab~~ **已更正**：右栏 tab 有注册入口（`sidebarRightTabs` + `sidebar.right.pane.tab`），列入 0.2 的 P1-1。
3. **不给上游 browser-view 加输入通道**：越界改他人契约，且会钉住 `selectionPinned` 语义。
4. **不做 WebRTC/VNC 式远控**：与"只读小窗"定位不符，代码量与风险最差。
5. **不承诺"接管一切页面"**：canvas / 地图 / 视频 / 原生 UI 一律不承诺，写进 README。
6. **不做拖拽 / 框选 / 右键菜单 / 手势**：P3 之后有人真的提需求再说。
7. **不在本轮改 `scripts/verify.mjs` 既有断言**（只新增用例），不动 DSH 本体与 `@linxin666/*`。
8. **不在 P0 里夹带输入相关改动**：0.1.1 只发"已经在跑、已经验证"的东西。

---

## 附 A：本轮用到的核对命令（可复现）

```bash
# 1) 宿主可达性与浏览器状态
curl -s http://127.0.0.1:8198/api/ai-work-pip-browser/window-probe
curl -s http://127.0.0.1:8198/api/ai-work-pip-browser/state
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8198/api/dsh-browser-view/state   # 401 = 上游禁用/受限

# 2) 上游是否启用（本机为 disabled:true）
grep -n -A1 'id: web-ui-browser-view' ~/.dsh/profiles/desktop/cordis.patch.yml

# 3) DSH 是否拦截全屏 / 隐藏菜单栏（均为 0 = 未拦截）
for p in enter-html-full-screen setFullScreenable hideMenuBar setMenuBarVisibility setFullScreen; do
  printf '%-24s %s\n' "$p" "$(grep -ao -- "$p" "D:/Program Files/DSH NEXT/resources/app.asar" | wc -l)"
done

# 4) 语法与冒烟
node --check lib/index.js lib/client.js lib/browser.js lib/config.js
DSH_WEB_URL=http://127.0.0.1:8198 node scripts/ui-smoke.mjs
```

## 附 B：P4 启动门槛要填的清单（空着就别开工）

| # | 场景（具体到页面与动作） | 为什么"借出窗口"解决不了 |
| --- | --- | --- |
| 1 |  |  |
| 2 |  |  |

> 规则：填不满两行，说明需求可以用 P1 覆盖 —— 那就别做 P4。
