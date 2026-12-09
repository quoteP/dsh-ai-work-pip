# 扩展计划：从「浏览器画中画」到「AI 工作画中画」

> 目标：同一个浮窗，从"只看 Agent 的浏览器"扩展到"看 Agent 在这台 PC 上做的任何事"，并从"只读监视器"变成"可介入的操作台"。
> 状态：计划 + 调研（本文件）→ 分阶段开发。**未开始改代码前请先读第 4 节的已知/未知。**

---

## 1. 能力矩阵

| 能力 | 现状（browser-pip） | 目标（ai-work-pip） | 依赖 |
| --- | --- | --- | --- |
| 画面源 | 浏览器 screencast（实时帧） | 多源：浏览器帧 / **工具结果截图**（CUA、截图、图片读取）/ 将来宿主流 | 源适配层 |
| 覆盖范围 | 一个浏览器 page | 整机操作的**可见快照**（桌面、应用、终端、文件…只要 Agent 产出图像） | 同上 |
| 介入 | 打开右栏原生面板 | + **插入指令**、**打断当前运行**、打开对应原生表面 | 会话作用域桥 |
| 只读语义 | 强制只读 | 画面仍只读；介入是"发话/叫停/跳转"，**不抢鼠标键盘** | — |
| 命名 | `dsh-browser-pip` | `dsh-ai-work-pip`，显示名「AI 工作画中画」 | 重命名 + 重装 |

## 2. 架构：源适配器 + 介入总线

```
                 ┌──────────────── 浮窗（root overlay）────────────────┐
  SourceAdapter  │  画面区      来源徽标/时间戳      介入区（新增）     │
  ─────────────► │   │                                  │               │
  browser-frame  │   └─ img / video PiP                 ├─ 插入指令      │
  tool-image     │                                      ├─ 打断运行      │
  (future) host  │                                      └─ 打开原生面板  │
                 └───────────────▲──────────────────────▲───────────────┘
                                 │ 帧/状态              │ 动作
                    ┌────────────┴───────────┐  ┌───────┴──────────────┐
                    │ 上游 socket（浏览器帧）  │  │ 会话作用域桥（隐藏席位）│
                    │ 会话投影（工具结果图像） │  │ useChat / inputActions│
                    └────────────────────────┘  └──────────────────────┘
```

**两条数据通道**
1. **浏览器帧**（已有）：`GET /api/dsh-browser-view/state` + `WS /api/dsh-browser-view/socket`。
2. **工具结果图像**（新）：会话里每次工具调用产出的图片附件（CUA 截图、`browser_screenshot`、`read_image`…）。客户端以 `attachmentId` 引用，不是普通 URL，需要加载器。

**介入总线**（新）：一个**不渲染任何东西的会话作用域席位**（和现有 `sidebar.right.tab.menu.item` 同一套做法），拿到 `sessionId` / `inputActions` / `useChat`，通过模块级 channel 把能力交给 root 浮窗。

## 3. 调研结论（DSH 内部，已核实的代码事实）

| 事实 | 证据 |
| --- | --- |
| 工具结果以会话事件 `tool/result` 存在，内容含 `{type:'image', attachment:{attachmentId, mediaType, width, height}}` | `dsh-client-ui-tool` 的 `imageReferences()` |
| 附件不是 URL：渲染走 `loadImage(image)` 回调（图片插槽注入） | `dsh-client-ui-attachment` 的 `MessageImages` |
| 会话可以**取消**：`SessionController.cancel()` → `remote.session.cancel({sessionId})`（子代理走 `interruptByUser`） | `dsh-api-session-controller` |
| 客户端能拿到会话绑定：`ctx.sessions.binding(id)` → `.session`（即上面那个控制器） | 同上 `binding(id)` / `sessionOf()` |
| 会话作用域席位能拿 `useChat` / `useInput` / `inputActions` / `sessionId` 等标准 props | `dsh-cordis-client-runner` 的 `standardProps` |
| `inputActions` 至少含 `insertText` / `insertQuote` / `persistDraft` / `pruneAttachments`（**发消息的提交动作不在其中**） | 会话/语音/引用插件用法 |
| CUA **没有连续流**，只有按步截图 | `dsh-cua` 源码：index.js 52 处 screenshot、client.js 0 处 stream |
| Electron 无 Document PiP；视频 PiP 可用 | electron#39633、本项目 0.2.x 实测 |

## 4. 未知与 spike 清单（开发第一件事）

| # | 未知 | 验证方式 | 不通过时的退路 |
| --- | --- | --- | --- |
| S1 | 如何把 `attachmentId` 变成可渲染的图（客户端有没有可复用的加载器/服务） | 在页面里查 `ctx.get('attachments')` 或附件插槽注入的 `loadImage` 形态 | 退到宿主桥：Host 半区读附件、push 到自定义路由 |
| S2 | 会话作用域席位能否拿到**当前会话的最近一条工具结果图像**（投影/轨迹的字段） | 起一个隐藏席位，打日志看 `useChat`/`useSession` 的形状 | 退到宿主桥：Host 订阅 `tool/result` 事件 |
| S3 | "插入指令"之后能否**一键提交**（`inputActions` 里没有 send） | 查 `inputActions` 的完整类型定义 / 输入控制器的提交动作 | 只做"填进输入框"，由人按回车（体验降级但安全） |
| S4 | `session.cancel()` 在 root 作用域可达（`ctx.sessions.binding(id)?.session`） | 在浮窗里对当前会话调用一次并观察 | 退到"只有打开原生面板" |

## 4.1 Spike 结果（2026-12-07，已在真实页面验证）

| # | 结论 | 证据 |
| --- | --- | --- |
| S1 | **附件可直接变成 URL**：`ctx.uiConversation.imageUrl(sessionId, attachment)`（还有 `peekImageUrl`）；聊天里的图片就是它生成的 `data:image/...;base64` | 会话渲染的 `<img src="data:image/jpeg;base64,...">`；provider 在 `dsh-client-ui-chat` / `dsh-client-ui-trajectory` 的 slot 注入里 |
| S2 | **无头席位可行**，但要选对槽：`conversation.composer.dock` 在当前视图**不渲染**；`conversation.input.left`（工具条左侧）**渲染正常**，且带全套会话标准 props | 探针注册到两个槽对比：dock 无输出，input.left 输出完整 dump |
| S2b | 会话数据形状：`chat.nodes.byKey` 是 `Map`（实测 195 条），节点字段 `{key, kind, id, target, anchorSeq, location, visibility, groupTree, data}`，`kind` 取 `tool-call` / `assistant-step`；另有 `chat.legacy.nodes` 数组；`trajectory.eventNodes` 是事件数组（`{kind, seq, callId, name, args, content, isError, meta, subCalls}`） | `window.__pipProbe` dump |
| S3 | **可以一键发送**：`inputActions` 含 `insertText` / `setDraft` / `submit` / `insertQuote` / `addAttachments` / `removeAttachment` / `pruneAttachments` / `persistDraft` / `captureInsertion` | 同上 |
| S4 | **可以取消运行**：`ctx.sessions.binding(id)?.session.cancel()`（内部走 `remote.session.cancel`，子代理走 `interruptByUser`）——路径已确认，尚未在奔跑中的会话实测 | `dsh-api-session-controller` 源码 |

**由此确定的实现形态**（下一阶段）：

1. PC 源 = `conversation.input.left` 里的无头席位，用 `useTrajectory(selector)`（或 `useChat`）取最近一条带图片的工具调用，再用 `ctx.uiConversation.imageUrl` 变成 data URL，经模块级 channel 交给浮窗（与现有 `pipChannel` 同一套路）。
2. 介入 = 同一席位提供 `inputActions.insertText(...)`（填草稿，人按回车）与 `inputActions.submit(...)`（需二次确认）、`binding.session.cancel()`（需二次确认）。
3. 哨兵：探针只在 `?pip-probe` 下注册，已移除；正式席位应常驻但渲染 `null`。
## 5. 执行记录（2026-12-07）

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| 计划 | ✅ 完成 | 本文件 |
| 调研（DSH 内部） | ✅ 完成 | 见 §3；外部调研子代理失败，改为自查源码 |
| 阶段 A · 显示名 | ✅ | 浮窗标题与插件页显示「AI 工作画中画」/ "AI work picture-in-picture" |
| 阶段 A · 包名 | ✅ 已安装，待重启 | 包名改为 `dsh-ai-work-pip`；旧的 `dsh-browser-pip` 已移除；**需要重启 DSH 才会装载** |
| 阶段 B/C · 多源与 PC 画面 | ✅ 已实现 | 整机快照源 + 来源角标（2026-12-08） |
| 阶段 B2 · 自带浏览器 | ✅ 已实现（MVP） | 私有 Chromium + CDP 截流 + 6 个工具；浏览器视图缺失时自动启用（2026-12-09） |
| 阶段 D · 介入入口 | ✅ 已实现 | 介入条：填写草稿 / 发送 / 二次确认停止 |
| 阶段 A · 存储迁移 | ✅ | 首次读取时把 `dsh-browser-pip:*` 的状态搬到 `dsh-ai-work-pip:*` 并删除旧键 |

**store 问题的结论**（2026-12-07 已修复）：`AppData\Local\pnpm` 是指向 **D:** 的 junction，store 在 D 盘、profile 在 C 盘，跨卷无法硬链接，pnpm 因此改用 `C:\Users\admin\.pnpm-store`，与已有 `node_modules` 记录的 store 不一致 → `ERR_PNPM_UNEXPECTED_STORE`。修法：在 profile 里用内置 pnpm 11.28.5 重装依赖（`--frozen-lockfile`，走 npmmirror 镜像），把 `.modules.yaml` 的 storeDir 更新为 C 盘 store。重装耗时 23.9s，`dsh-ops-worker.exe` 随之恢复。
注意：重装期间 `node_modules` 会被清空重建，此时 dsh-ops 的文件/命令工具不可用，属预期现象，**不要**在那一刻改 profile。

## 6. 分阶段计划

### 阶段 A · 更名与身份（0.5 天）

- 包名 `dsh-browser-pip` → `dsh-ai-work-pip`；patch 行 id、client loader id、`localStorage` 前缀一起改；
- 显示名「AI 工作画中画」/ "AI work picture-in-picture"（`locale/*.json`）；
- 重装（remove + install），确认插件页、浮窗、`verify.mjs` 全绿；
- 迁移：老的 `dsh-browser-pip:*` 键读到就搬到新前缀再删（一次性）。
- **验收**：`node scripts/verify.mjs` 8/8；插件页显示新名字；旧窗口位置被继承。

### 阶段 B · 源适配器（1 天，不含 PC 画面）

- 抽象 `sources` 注册表：`{ id, label, kind, subscribe(handlers) }`；
- 现有浏览器流改造成 `browser-frame` 源；
- 浮窗增加**来源徽标**（当前源 + 时间戳）；无源时显示"等待中"而不是空白；
- **验收**：把 `browser-frame` 关掉（无浏览器）时浮窗行为与今天一致；`verify.mjs` 仍全绿。

### 阶段 C · PC 画面（工具结果镜像，1–2 天）

- 隐藏会话席位读取最近一条**图像类工具结果**，把 `attachmentId` + 元数据交给浮窗；
- 浮窗显示静态帧 + 「来自 computer_use · 14:02:11」+ 已看/新帧标记；
- 与浏览器帧共存：**浏览器帧优先**（有实时流时不用静态图），无浏览器时切到工具结果源；
- **验收**：让 CUA 走一步 → 浮窗出现该步截图并可回看上一张；`browser_navigate` 后自动切回实时帧。

### 阶段 D · 介入入口（1–2 天）

| 入口 | 实现 | 安全边界 |
| --- | --- | --- |
| 插入指令 | `inputActions.insertText()` 把模板/建议填进输入框，浮窗收起 | 不代替用户提交 |
| 打断运行 | `session.cancel()`，需二次确认（悬浮确认条） | 只影响当前会话 |
| 打开原生面板 | 现有 ▯ 扩展成"打开对应表面"（浏览器视图 / CUA 界面） | 只切换焦点，不代操作 |

- **验收**：三个入口各跑通一次；误触有撤销/确认；`verify.mjs` 增加对应断言。

### 阶段 E · 收口（1 天）

- `verify.mjs` 覆盖新源与新入口；HOW_TO_TEST 补场景；CHANGELOG/README/契约文档更新；
- 性能：静态图不重复解码、历史帧上限可配；内存峰值记录。

## 7. 风险

| 风险 | 说明 | 对策 |
| --- | --- | --- |
| 依赖内部投影结构（S2） | 与浏览器契约一样是"寄生" | 和现有 `UPSTREAM` 一样收敛成一个 `pc-source` 接缝 + 失败降级 |
| 介入误伤 | 打断/发指令影响正在跑的任务 | 二次确认 + 只作用于当前会话 + 可在设置里关闭 |
| 语义漂移 | "只读监视器"变成"遥控器"后，与右栏原生面板职责重叠 | 浮窗只做"发话/叫停/跳转"，**不做鼠标键盘接管** |
| 静态帧的困惑 | 不知道画面是新的还是旧的 | 每帧带来源 + 时间戳；沿用「画面停在 N 秒前」角标 |
| 性能 | 大图反复解码 | 只保留最近 1 张 + 可选历史；`ImageBitmap` 复用 |

## 8. 不做

- 抢鼠标键盘（只读定位 + 与原生面板重复）；
- 自建屏幕流（`getDisplayMedia` 抓的是**用户**的屏，不是 Agent 的，语义错）；
- 录制回放、远程共享；
- 为 PC 画面引入第二套 CDP/VNC。

## 9. 命名与兼容

- 新包名 `dsh-ai-work-pip`，旧 `dsh-browser-pip` 作为**独立条目**不保留（开发期直接更名，不做双包）；
- 对上游 `@linxin666/dsh-client-ui-browser-view` 的依赖不变（浏览器源仍然是它的流）；
- 版本从 `0.1.0` 继续（仍未对外发布）。
