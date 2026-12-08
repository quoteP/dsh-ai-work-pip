# 发布计划 · 从"能用"到"能发"

> 目标：把仓库推上 GitHub，并以 npm 包进 DSH 插件市场。
> 这份文档回答两件事：**现在离真实场景还差什么**，以及**按什么顺序补**。

- 当前状态：功能已闭环（0.1.0 计划版），自动冒烟 8/8；只在**本机 link 安装**下验证过
- 结论先说：**功能不是短板，分发与"第一次使用"才是。** 有 4 个阻断项必须先解决

---

## 1. 分发形态

| 路径 | 用于 | 要准备 |
| --- | --- | --- |
| **npm 包** | 插件市场收录、`dsh plugin add` 安装 | 包名、`files` 内容、README、LICENSE、repository 元数据 |
| **GitHub 仓库** | 源码、issue、Release、文档 | 仓库结构、CI 检查、tag 与 CHANGELOG 对齐 |
| 本地目录安装（当前） | 开发期 | 无需改动，但**不能作为发布形态** |

市场侧的提交入口（社区市场 `dsh-community-market` / `dsh-market`）具体是"提交 npm 包"还是"提交 GitHub 链接"**待确认**；两种都能准备，先把 npm 包做对。

## 2. 差距清单

### A. 阻断发布（不做就不能发）

| # | 缺什么 | 现状 | 动作 | 谁来做 |
| --- | --- | --- | --- | --- |
| A1 | 仓库元数据 | `repository` / `homepage` / `bugs` / `author` 全空 | 需要真实 GitHub 地址与署名后补进 `package.json` | **需要你提供** |
| A2 | 包名归属 | 无 scope（`dsh-ai-work-pip`），可能被占用或将来冲突 | 建议改为 `@<你的 npm 名>/dsh-ai-work-pip`，与 `@linxin666/*` 的惯例一致 | 你定 scope，我改 |
| A3 | 上游依赖没写清 | 必须同时装浏览器视图插件才有画面；现在装完"什么都没有" | README 顶部「前置依赖」+ `meta.description` + DETAIL 三处写明；`compat === 'missing'` 时打一条一次性 `console.info` | 我来做 |
| A4 | 打包内容未核对 | `docs/` 带 3 张截图（约 460 KB）；`scripts/` 是否要发未定 | `npm pack --dry-run` 核对；截图只留市场预览用的一张，其余移出包 | 我来做 |

### B. 影响真实体验（不阻断，但会被投诉）

| # | 缺什么 | 为什么重要 | 估时 |
| --- | --- | --- | --- |
| B1 | **没有设置项** | 空闲分钟数、历史帧数、默认尺寸、是否跟随主题，不同人偏好不同；写死就会被要求改 | 1–2 天（需要 Host `Config` + 客户端读配置） |
| B2 | 英文文案未逐条核对 | 市场有英文用户；`en` 字典是字面翻译，过长的词会挤坏标题栏 | 半天 + 加一个 i18n key 一致性脚本 |
| B3 | 暗色主题未实测 | 颜色都走 token，但从未在深色下逐项对比度检查 | 半天 |
| B4 | 第一次用找不到它 | 入口只有"右栏标签页右键"；装完没看到东西是最大的支持成本 | 1 天（在会话输入区 dock 加一个显式开关） |
| B5 | 多项目混用一个窗口位置 | 换项目回来位置不变会更符合直觉（调研建议：按 sessionId 存 bounds） | 半天 |
| B6 | 没有诊断导出 | 用户报"不出现"，需要能一键导出 `compat` / 通道 / 版本 | 半天 |

### C. 长期（依赖上游或平台能力）

| # | 缺什么 | 卡在哪 |
| --- | --- | --- |
| C1 | 页面级异常（4xx / JS 报错）到达浮窗 | 需要在浏览器视图侧加 `kind:'health'` 事件（提议已写进 `UPSTREAM-CONTRACT.md` §8） |
| C2 | 元素选择回传 Agent | 需要上游暴露选区/ref API |
| C3 | 桌面端"真正独立的浮窗"（带自己的控件、始终置顶） | 需要宿主主进程能力（frameless `BrowserWindow` + `setAlwaysOnTop`）；Electron 无 Document PiP 已确认 |
| C4 | Computer Use 画面 | CUA 只有按需截图、无连续流（已核实） |

## 3. 任务计划

### P0 · 发布阻断（约 1 天，需要你 3 个输入）

| ID | 任务 | 验收 | 依赖 |
| --- | --- | --- | --- |
| P0-1 | 仓库元数据：`repository` / `homepage` / `bugs` / `author` | `npm pack --dry-run` 与 README 头部链接可点 | GitHub 地址、署名 |
| P0-2 | 包名加 scope（或确认不冲突） | `npm view <name>` 不存在 | npm 名 |
| P0-3 | 前置依赖写清 + 缺失时一条 `console.info` | 未装上游 → 控制台出现一次提示，浮窗不出现、不报错 | 无 |
| P0-4 | 打包瘦身 + `npm pack --dry-run` 核对 | 包内无开发截图；`files` 与 `exports` 一致 | 无 |
| P0-5 | GitHub 仓库落地：`.gitignore`、`LICENSE`、`README` 双语、CI（语法 + i18n + pack） | push 后 CI 绿；README 有安装/前置/权限说明 | P0-1 |

### P1 · 首个公开版本（约 1 周）

| ID | 任务 | 验收 |
| --- | --- | --- |
| P1-1 | Host `Config`：`idleMinutes` / `historyFrames` / `defaultSize` / `followTheme` | 插件页出现配置表单，改动无需重启生效（volatile） |
| P1-2 | 输入区 dock 显式开关（B4） | 新用户不看文档也能找到入口 |
| P1-3 | i18n 一致性脚本 + 英文逐条校对 | `scripts/check-i18n.mjs` 退出码 0；英文界面不溢出 |
| P1-4 | 暗色主题实测并调对比度 | 明暗两套截图各一张，写进 HOW_TO_TEST |
| P1-5 | 按 sessionId 记忆窗口身份（B5） | 两个会话来回切，位置各自恢复 |
| P1-6 | 诊断一键导出（B6） | 复制到剪贴板：版本、`compat`、置顶通道、最近错误 |

### P2 · 等上游（不排期，先提需求）

| ID | 任务 | 前置 |
| --- | --- | --- |
| P2-1 | 事件通道 `kind:'health'` | 浏览器视图接受提议（`UPSTREAM-CONTRACT.md` §8） |
| P2-2 | 元素选择回传 | 上游暴露选区 API |
| P2-3 | 帧参数（`quality` / `maxWidth` 按窗口尺寸） | 上游 `startScreencast` 可配 |
| P2-4 | 桌面端独立浮窗 | DSH 主进程提供窗口 API |

### P3 · 探索（不做承诺）

录制 / 回放、远程共享、VNC 全屏镜像（解决"拍不到原生弹窗"，但与我们"只读小窗"的定位冲突）。

## 4. 发布流程

```text
# 1) 发布前
node --check lib/client.js
node scripts/verify.mjs          # 8 项自动冒烟（需要 DSH 与浏览器视图在跑）
npm pack --dry-run               # 看包内容

# 2) 切版本（只在发布时做）
#    CHANGELOG: [Unreleased] → [x.y.z] — 日期；package.json version 同步
git tag vX.Y.Z && git push --tags

# 3) 发布
npm publish                      # 带 scope 时按 scope 权限
# 4) 市场提交：提交包名（入口待确认）
```

**发布节奏**：按里程碑（P0 完成 → `0.1.0`；P1 完成 → `0.2.0`），不按提交。补丁版本只在已发布代码需要修时切。

## 5. 风险与对策

| 风险 | 后果 | 对策 |
| --- | --- | --- |
| 用户只装了本插件、没装浏览器视图 | 装完什么都看不到 → 差评 | A3 三处写明 + 缺失时一条提示 + DETAIL 首段 |
| 上游升级改契约 | 浮窗静默消失 | `compat` 诊断 + `scripts/verify.mjs` 首项 + 契约文档核对清单 |
| 包名/scope 被占 | 无法发布 | A2 先 `npm view` 确认 |
| 市场审核要求未知 | 返工 | 先按 npm + README 齐全准备，提交时按反馈补 |
| 支持成本 | 时间被 issue 吃掉 | B6 诊断导出 + HOW_TO_TEST 让用户自助 |
| 隐私质疑（能看到我屏幕） | 信任问题 | README 明写：只读、只走 loopback、不上传、不转发输入 |

## 6. 发布后 7 天看什么

- 装完看不到东西的比例（对应 A3/B4）
- 关掉后不回来的抱怨（对应活动窗口是否太短）
- 置顶通道在 Windows 上的兼容性反馈（视频 PiP）
- 首次 issue 的类型分布（决定 P1 优先级）

> 参考：[USER-NEEDS](./USER-NEEDS.md)（人怎么用）、[RESEARCH](./RESEARCH.md)（别人怎么做的）、[MAINTENANCE](./MAINTENANCE.md)（版本与验证）。
