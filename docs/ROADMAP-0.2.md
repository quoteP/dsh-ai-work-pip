# 0.2 路线（定稿）

基线：0.1.2（`7e7eb9a`）。依据：[docs/RESEARCH-0.2.md](RESEARCH-0.2.md)（codex-research 调研，含证据）。本文替换草案，草案里的"待确认"已全部有答案。

## 进度（2026-12-10）

- ✅ P0-3 `browser_screenshot` 无附件服务时降级（`scripts/test-screenshot-degraded.mjs` 7/7）
- ✅ P0-4 manifest 补顶层 `engines.dsh`
- ✅ P1-4 帧流看门狗（30s 补帧 → 仍无帧重建 socket）
- ✅ P1-5 `GET /api/ai-work-pip-browser/health`
- ⛔ P0-1 / P0-2 市场与 npm：**已决定只走 GitHub，不做**（`docs/MARKET-*.md` 归档）
- ⏳ P0-5 headful 真机走查（需要用户改配置重启）
- ✅ P1-1 右栏 tab 面板（`ctx.inject(['sidebarRightTabs'])` + `sidebar.right.pane.tab`，真机验证面板显示实时画面）


## 一、调研结论摘要

| 问题 | 结论 | 影响 |
| --- | --- | --- |
| 是否迁 `ctx.browserUse` | **不迁**。该服务在本安装里不存在（asar 内 0 个 `dsh-browser-use` 文件），契约是独占槽位且不提供工具，迁过去收益为零、还会引入工具重名硬失败 | 保持 `lib/browser.js` 独立 |
| 市场收录 | **issue #499 目前收不到**：标题不匹配 `^\[(提交插件|…)\]`、无 `submission` 标签、仓库无 topics/description。收录按 GitHub 仓库，**安装走 `pnpm add`**，所以 npm `latest` 必须是新版本 | 需要修入口 + 发 npm 版本 |
| 附件服务 | `saveImage` 持久存在 `$DSH_HOME/attachments/`，会话重开可引用；截图会被归一化重编码，**尺寸以返回值 width/height 为准** | 截图工具小修 |
| 右栏 tab | **有入口**：`ctx.reflect.provide('sidebarRightTabs')` + slot `sidebar.right.pane.tab`，`dsh-better-sidebar` 已在用。此前"平台没有槽位"的结论是错的 | 右栏面板可做 |

## 二、优先级

### P0 · 让插件真正能被装到

| # | 项 | 成本 | 验收 |
| --- | --- | --- | --- |
| P0-1 | 修市场入口：issue 标题改成 `[提交插件] …`、仓库补 topics（`dsh-plugin`/`dsh`/`deepseek-harness`/`cordis-plugin`/`picture-in-picture`）与 description | 0.2d | 索引能搜到 `quoteP/dsh-ai-work-pip` |
| P0-2 | **发 npm 新版**（市场一键安装 = `pnpm add`，npm `latest` 仍是 0.1.0） | 0.5d | `npm view dsh-ai-work-pip version` = 0.1.2+ |
| P0-3 | `browser_screenshot` 在宿主没有附件服务时降级（返回 `saved:false` + 原因），不再整条工具失败 | 0.2d | 单测：无 attachments 时 `ok:true, saved:false` |
| P0-4 | manifest 的 `dsh.engines.dsh` 迁到顶层 `engines.dsh`（待复验 loader 是否也认嵌套） | 0.1d | 插件页不再报版本警告 |
| P0-5 | headful 真机走查（B 阶段唯一未验证路径） | 0.2d | 弹窗、聚焦按钮、窗口摆放、比例正确 |

### P1 · 体验与平台对齐

| # | 项 | 成本 | 验收 |
| --- | --- | --- | --- |
| P1-1 | 右栏 tab 面板：注册 `sidebarRightTabs` + `sidebar.right.pane.tab`，把浮窗画面放进右栏（不需要 browser-view） | 1d | 右栏出现「AI 工作画中画」tab |
| P1-2 | 检测到平台已挂官方 browser-use provider 时让位（不注册同名工具），避免硬失败 | 0.3d | 有 provider 时日志提示并跳过注册 |
| P1-3 | 截图尺寸改用 `ImageAttachmentRef.width/height` | 0.2d | 工具返回尺寸与图片一致 |
| P1-4 | 帧流卡顿自愈（静止 10s 补帧、30s 无帧重连） | 0.5d | 停止 30s 后自动恢复 |
| P1-5 | `/health` 诊断端点 | 0.3d | 返回 Chrome 版本、profile、运行时长、标签数 |

### P2 · 长期

| # | 项 | 说明 |
| --- | --- | --- |
| P2-1 | 迁成 browserUse provider | **不建议**（见调研） |
| P2-2 | 验证工具图片结果随会话落盘、下一轮可复用 | 唯一空白，0.5d |
| P2-3 | 市场收录自动监测脚本 | 0.2d |
| P2-4 | 只读放大 / 地址栏导航 / 截图整页 | 体验项，按需 |

## 三、阻塞项：npm 决策

市场一键安装依赖 npm。当前状态：

- npm `latest` = **0.1.0**（旧版，没有自带浏览器）；
- 我们已决定"npm 暂停"，只走 GitHub；
- 结论冲突：**不做 npm 发布 = 市场收录后用户装到旧版**。

三个选项：

1. **恢复 npm 发布**（推荐）：发 `0.1.2`，之后每次 GitHub 发布同步 npm。需要你提供一次发布凭据（OTP 或 bypass token）；
2. **放弃市场收录**：只维护 GitHub，`docs/MARKET-SUBMIT-0.1.1.md` 归档；
3. **市场只做展示**：收录但 README 注明"请从 GitHub 安装"，接受一键安装装到旧版的风险（不推荐）。

## 四、明确不做

- 全屏接管输入（已回滚，不重启）；
- 迁 `browserUse` provider；
- 右栏 tab 的"替代 browser-view"承诺——只做我们自己的面板，不碰上游包。
