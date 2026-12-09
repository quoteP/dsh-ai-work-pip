# 维护与路线图

> 这份文档回答三个问题：**改完怎么确认没坏**、**上游变了怎么办**、**接下来做什么**。
> 面向的是三个月后回来的自己，不是新用户——新用户看 [README](../README.md)。

- 当前版本：`0.2.0`（版本变更见 [CHANGELOG](./CHANGELOG.md)）
- 验证基线：`@linxin666/dsh-client-ui-browser-view@0.4.20` · DSH NEXT 2.0.24-next（dsh 0.2.2-rc.5）· Electron 44.7.0
- 运行环境：Windows 桌面端（`dsh-app:` 外壳）与普通浏览器（http）两种

---

## 1. 文档地图

| 文件 | 什么时候读 |
| --- | --- |
| [README](../README.md) | 用这个插件：它能做什么、怎么开关、置顶走哪条通道 |
| [UPSTREAM-CONTRACT](./UPSTREAM-CONTRACT.md) | 上游升级、契约报错、想换浏览器来源 |
| [USER-NEEDS](./USER-NEEDS.md) | 需求从哪来：人在项目级自动化开发里的真实场景、缺口与排序 |
| [RESEARCH](./RESEARCH.md) | 别人怎么做的：Skyvern / Cline / DevTools / Electron 置顶的外部证据 |
| [HOW_TO_TEST](../HOW_TO_TEST.md) | 手动验收：15 个场景 + 真实页面验证记录 |
| `scripts/verify.mjs` | 每次改完必跑（自动 8 项） |
| 本文 | 排期、版本、风险、路线图 |

## 1.5 Token 开销

长会话的每次请求都会重发整段上下文。2026-12-09 实测：`session-9fdd` 单次请求 `cacheReadTokens 688,640`（约 689K tokens 的 prompt），而本插件的 6 个工具定义加一次 snapshot 输出只有约 2K tokens（0.3%）。

**根因**：profile 里 `dsh-compaction-basic` 与 `dsh-command-compact` 原本是关闭的，长会话从不压缩，历史无限增长。已启用两者；长任务建议开新会话。

## 2. 版本与发布

**不要为每次改动开版本。** 平时所有改动写进 `[Unreleased]`；只有准备对外发布时才切版本号——版本号是给使用者的承诺，不是提交计数器。

**语义**（`0.x` 阶段，未承诺 API 稳定）：

| 情况 | 版本位 | 例子 |
| --- | --- | --- |
| 修 bug、改文案、调样式 | patch | `0.1.0 → 0.1.1` |
| 新增能力、改默认行为 | minor | `0.1.1 → 0.2.0` |
| 改了上游契约适配、破坏性变化 | minor，必要时预发布 | `0.2.0-rc.1` |

**一次发布要动四处**（缺一就会对不上账）：

1. `package.json` 的 `version`；
2. [CHANGELOG](./CHANGELOG.md)：`[Unreleased]` 切成 `[x.y.z] — 日期`，新的 `[Unreleased]` 留空；
3. 若上游同时升级：`lib/client.js` 的 `UPSTREAM.testedVersion` 与 [UPSTREAM-CONTRACT](./UPSTREAM-CONTRACT.md) 的「验证版本」；
4. 打完 tag 后 `git tag vx.y.z`（发布源头唯一，避免本地与仓库不一致）。

**发布前检查**（顺序固定）：

```text
1. node --check lib/client.js && node --check scripts/verify.mjs
2. node scripts/verify.mjs                      # 8 项自动冒烟
3. 人工过 HOW_TO_TEST 里受影响的小节
4. npm pack --dry-run                            # 看包内容（files/exports 是否齐）
5. 托盘右键 →「重新加载界面」后自测一遍
6. 切版本 + 记 CHANGELOG + 打 tag
```

> 发布渠道与真实场景差距见 [RELEASE-PLAN](./RELEASE-PLAN.md)。

回滚：`plugin_manager remove_bundle target=dsh-ai-work-pip`（重启生效），或用
`_work/plugin-backup-<时间戳>/` 里的 `package.json` / `pnpm-lock.yaml` 覆盖 profile。

## 3. 上游变更监测（最重要的一条）

插件寄生在浏览器视图的**内部**接口上，所以“上游升级”是唯一会让我们整体失效的事件。每次升级后按顺序核对：

| # | 核对点 | 在哪看 | 变了会怎样 |
| --- | --- | --- | --- |
| 1 | `GET /api/dsh-browser-view/state` 路径与形状（`tabs/activeTabId/running`） | 上游 `lib/index.js` 的 `BROWSER_VIEW_STATE_PATH` | `compat = incompatible`，浮窗隐藏 + 一条诊断 |
| 2 | `WS /api/dsh-browser-view/socket` 路径 | 同上 `BROWSER_VIEW_SOCKET_PATH` | 连不上，重连退避后静默 |
| 3 | 协议版本 `v`、`attach` / `request-frame` 命令、`frame` 字段 | 同上 `isBrowserViewCommand` / 帧构造 | 1002 关闭 → 停止重连 + 诊断 |
| 4 | `trace()` 是否仍在 `navigate/click/type/press/scroll` 上调用 | 上游工具实现 | 活动信号消失：浮窗只在打开页面时出现，之后不会因操作回来 |
| 5 | tab 类型 `kind === 'browser-view'` | 上游 `tab-type.ts` | 侧栏菜单项不再出现 |

**发现方式**（任一条命中就说明要跟进）：

- 页面控制台出现一条 `[dsh-ai-work-pip] upstream-contract …`（只打一次）；
- `node scripts/verify.mjs` 第一项「上游契约可读」失败；
- 浮窗完全不出现，但 `curl http://127.0.0.1:<port>/api/dsh-browser-view/state` 有返回。

**处置**：照 [UPSTREAM-CONTRACT §6](./UPSTREAM-CONTRACT.md) 改 `UPSTREAM` 常量与那 5 个函数 → 跑 verify → 记 CHANGELOG。改动范围应始终只在这 5 个函数内；若被迫改其它地方，说明契约没抽干净，顺手补回去。

**日常**：`dsh plugin update` 会在升级插件时打印「Restart DSH Desktop after plugin changes」；升级后第一件事是跑 verify。

## 4. 验证体系

三层，从快到慢：

| 层 | 命令/文件 | 覆盖 | 耗时 |
| --- | --- | --- | --- |
| 语法 | `node --check lib/client.js` | 真·最低门槛 | < 1s |
| 自动冒烟 | `node scripts/verify.mjs` | 契约可读、渲染、几何、存储形状、置顶往返、关闭清空、重载回归、Esc | ~25s |
| 手动验收 | [HOW_TO_TEST](../HOW_TO_TEST.md) | 15 个场景（含拖拽/缩放/clamp/右栏菜单/闲置让位） | 5–10 分钟 |

**verify.mjs 的前置条件**（否则会误报）：

1. Web GUI 已在浏览器视图所用的那个 Chromium 里打开；
2. 浏览器视图里至少有一个页面（先 `browser_navigate` 过一次）；
3. 端口默认自动发现（扫 `chrome.exe` 命令行里带 `dsh-browser-view` 的那个），失败时用 `--port` 手动指定：

```powershell
(Get-CimInstance Win32_Process -Filter "name='chrome.exe'" |
  Where-Object { $_.CommandLine -like '*dsh-browser-view*' } |
  Select-Object -First 1 -ExpandProperty CommandLine) -match 'remote-debugging-port=(\d+)' | Out-Null; $Matches[1]
```

**它测不到什么**（这些只能人工）：拖拽/缩放的手感与 clamp 边界、闲置 10 分钟的真实等待、断流重试、暗色主题、英文文案、Electron 里的系统级置顶。

## 5. 刷新界面的正确姿势（Windows）

Ctrl+R / F5 **无效**：发行版在 Windows 上执行 `Menu.setApplicationMenu(null)`，没有菜单就没有 `reload` 快捷键。

- 托盘图标右键 →**「重新加载界面」**（`reloadMain()`）；
- 托盘 →「退出并重启」（带确认）——宿主的插件行只在启动时加载，宿主侧改动必须走这条；
- 托盘图标被折叠时先点任务栏的 `^`。

## 6. 路线图

### v0.3 · 打磨（进行中）

> 优先级以 [USER-NEEDS §7](./USER-NEEDS.md) 为准：先把"能看"变成"能判断"（异常信号、证据留存、归属提示），再做表面打磨。

已完成（0.3.0，按 USER-NEEDS §7 排序）：

- [x] **异常可判断**：错误带 code / 时间 / 重复次数。
- [x] **证据可回看**：最近 5 帧环形历史 + 缩略条 + 返回实时。
- [x] **归属可辨**：底栏会话 chip（标题 / sessionId / 项目目录）。
- [x] **主题跟随**：token 在 body 上、跨文档取色 + `refreshTheme()`；衬底也 themed。
- [x] **画面过期角标**：15 秒无新帧显示「画面停在 N 秒前」（DevTools 同款思路）。

已完成（0.2.1）：

- [x] **置顶态的可见性**：两条置顶通道都保留 chip 作为页内出口。
- [x] **断流可观测性**：`streamError.code` 上屏（徽标 tooltip + 占位详情）。
- [x] **画面稳定**：trace 行常驻、视频 PiP 等首帧再开窗。

待办：

- [ ] **i18n 校对**：英文文案目前只做了字面翻译，未在英文界面下逐条核对。
- [ ] **暗色主题**：颜色全走 token，但从未切换主题实测；至少补一次对比度检查。
- [ ] **多显示器**：~~按 DPR 校正窗口尺寸~~ **作废**——实测 `requestWindow({width,height})` 不被采纳（460×346 与 329×247 都得到 644×448），尺寸只能交给用户。真正可做的是：记住用户拖动后的系统窗尺寸（需 `window.resize` 事件 + 自绘吸附，成本高于收益，暂缓）。
- [ ] **chip 的状态文字**：chip 目前只有名字，非 live 状态下没有文字提示（靠 title）。
- [ ] **按会话记住窗口身份**：`bounds/collapsed` 以 sessionId 为 key 存 map，多项目切换回来位置不变（[RESEARCH §6-2](./RESEARCH.md) 建议）。
- [ ] **上游事件通道**：请 browser-view 在 `Network.responseReceived(≥400)` / `Runtime.exceptionThrown` / `Page.frameNavigated` / `Inspector.targetCrashed` 时推一条事件，浮窗据此在顶部显示异常条（[RESEARCH §6-1](./RESEARCH.md)）。

### v0.4 · 能力（预估 2–4 周，多数需要宿主配合）

- [ ] **元素选择回传**（差异化能力）：点浮窗里的元素 → 把 ref 回传给 Agent。**需要** browser-view 暴露选区/ref API 或宿主提供桥；纯客户端做不到。
- [ ] **Computer Use 的“最近一帧”**：CUA 没有连续流（已核实），退而求其次——把 `computer_*` 工具结果里的截图接到浮层，做成“静态监视”。可行性未验证。
- [ ] **多会话区分**：宿主只有一台浏览器，若将来支持多会话多画面，浮窗要加会话切换。

### v1.0 · 收敛（季度级）

- [ ] 推动上游把 PiP 做成 browser-view 的**一种呈现模式**（同一实例换壳），从根上消掉“第二个订阅者”的维护成本；
- [ ] 若上游接纳，本插件退化为薄壳或直接归档；否则继续以独立 bundle 形式跟随。

### 明确不做

自己起 Chromium / 自己开第二套 CDP（会和 browser-view 抢标签页）；录制回放；远程共享（隐私面太大）；OS 级窗口自建主进程（越权且升级即碎）。

## 7. 技术债与风险登记

| # | 事项 | 影响 | 触发条件 | 计划 |
| --- | --- | --- | --- | --- |
| 1 | 依赖上游内部协议 | 上游升级即失效 | 上游 minor 及以上 | 契约文档 + 5 函数隔离 + verify 首项，见 §3 |
| 2 | 无遥测 | 做了好不好没人知道，迭代靠手感 | — | 可选：本地计数（localStorage），不上报 |
| 3 | 页内兜底会盖审批层 | 极端情况下挡住“批准/拒绝” | 两条 PiP 都不可用且窗口压在对话框上 | 记在 README 已知限制；考虑检测到审批层时临时降级 |
| 4 | 置顶不跨刷新 | 每次重载要重新点一次 | Document/video PiP 都需要用户手势 | 无法规避，已文档化 |
| 5 | 帧即活动 | 动画页面永不进入闲置 | 页面有 GIF/视频 | 可接受；如要改，用“动作时间窗”替代帧 |
| 6 | 死代码风险 | `nativePip` 在 Electron 里可能永远走不到 | Electron 的 Document PiP 可用性未知 | 保留双通道正是为了这个；verify 会打印实际通道 |
| 7 | 单浏览器单画面 | 多会话共用一台浏览器 | 宿主架构限制 | 上游若变，另起需求 |

## 8. 提交前 checklist

- [ ] `node --check lib/client.js`
- [ ] `node scripts/verify.mjs` 全绿
- [ ] `HOW_TO_TEST.md` 里受影响的小节人工过一遍，并把结果写进“已验证”表
- [ ] `UPSTREAM` 常量与契约文档是否需要同步
- [ ] CHANGELOG 加一节；版本号要不要动
- [ ] 文档里的数字（尺寸、超时、优先级）是否还和代码一致
