# 全屏接管：计划与调研

上一轮全屏接管已全部回滚（`e8e4a6f`）。本文是重新实现前的计划与调研清单，核心原则：**一次只引入一个变量，每一步在真机上验收后再进入下一步。**

## 一、已知事实（来自上一轮真机测试）

| 事实 | 证据/影响 |
| --- | --- |
| 客户端到宿主的帧流、状态轮询可用 | 全量重启后浮窗跟随导航 |
| 点击事件能到达宿主 | `%TEMP%\ai-work-pip-input.log` 有 `pointer` 记录 |
| 点击**坐标换算**出错 | 日志收到 `(1273,469)`，页面实际目标约在 `(689,393)` |
| 红点（客户端收到的位置）= 鼠标光标 | 事件基准正确，错在"客户端 → 页面坐标"这一步 |
| Electron 原生菜单栏「应用/编辑」页面无法隐藏 | 需窗口级全屏 |
| `requestFullscreen` 后窗口进入系统全屏 | 视口尺寸变化，是偏移的一个来源 |

## 二、调研问题（先回答问题，再写代码）

1. **宿主半区能否拿到 Electron 窗口对象？**
   宿主插件运行在 Electron 主进程；若可 `require('electron')`，就可用
   `BrowserWindow.getAllWindows()[0].setFullScreen(true)` 隐藏原生菜单栏。
   验证方式：宿主加一个临时路由 `/api/ai-work-pip-browser/window-fullscreen`，调一次看菜单栏是否消失。
2. **页面视口与帧尺寸如何对齐？**
   用 CDP `Page.getLayoutMetrics` 或 `Emulation.setDeviceMetricsOverride` 固定视口
   （例如 1280×800、scale=1），让"帧 = 视口"成为确定事实，消灭 DPI/滚动条歧义。
3. **帧消息是否带足够信息？**
   现在只发 `width/height`；应补 `deviceScaleFactor` 与 `viewport`，客户端不再猜。
4. **输入事件的基准应该是什么？**
   结论候选：客户端只发"画面内的 0~1 比例"，宿主用 `layoutMetrics.cssLayoutViewport` 换算；
   避免在客户端做任何 DPR/缩放运算。
5. **全屏层如何确保覆盖？**
   上一版用 `z-index: 2147483000`；若宿主能做窗口全屏，则不需要这么激进。

## 三、分阶段计划

### P0 调研 spike（约 2 小时）
- 验证 Electron 窗口 API 可调用性（问题 1）；
- 验证 `Emulation.setDeviceMetricsOverride` 对帧与视口的一致性（问题 2）；
- 产出：一份简短结论 + 最小 demo 路由，不改 UI。

**验收**：能用宿主命令让窗口进入/退出系统全屏，且帧尺寸与 `innerWidth/innerHeight` 完全一致。

### P1 只读放大（不接管输入）
- 双击展开到视口、留一个退出方式；不渲染输入层；
- 仍用旧头部/浏览器 chrome 方案二选一（P1 先不做 chrome）。

**验收**：真机截图 — 铺满、退出正常、点击不产生任何页面变化（只读）。

### P2 坐标闭环（只做点击）
- 页面注入一个 3×3 的标记网格（10%/50%/90%）；
- 客户端发比例，宿主用 layout metrics 换算；
- 依次点击 9 个点，页面把每次收到的坐标写回可见文本；
- 与预期坐标比对。

**验收**：9 个点误差 ≤ 3px，宿主日志与页面回显一致。达标前不做键盘。

### P3 键盘与滚动
- 只做 `insertText` 与 Backspace/Enter/方向键；
- 中文输入法走 `compositionend → insertText`。

**验收**：真机填一个含中英文的表单，值完全正确。

### P4 浏览器 chrome
- 标签条、地址栏（回车导航）、刷新；
- 依赖宿主已有 `navigate`/`reload` 消息。

**验收**：切换标签标题跟随、地址栏跳转成功、刷新后画面更新。

### P5 打磨
- 实时帧泵（接管时 300ms 一帧）；
- Esc/按钮退出、错误提示、文档与冒烟脚本更新；
- 关闭红点等调试痕迹。

## 四、风险与对策

| 风险 | 对策 |
| --- | --- |
| 窗口全屏 API 不可用 | 退化为"页面内放大"，并在文档明确菜单栏无法隐藏 |
| DPI 差异 | 用 `Emulation.setDeviceMetricsOverride` 固定，不靠猜 |
| 功能再次不可用影响日常 | 配置开关 `fullscreen: false` 默认关闭，验收后再默认开启 |
| 回归破坏现有功能 | 每阶段跑 `scripts/ui-smoke.mjs`；只改客户端时重载页面即可回退 |

## 五、需要你确认

1. 是否允许宿主调用 Electron 窗口 API（用于隐藏原生菜单栏）；
2. 全屏时保留浏览器 chrome（标签/地址栏），还是纯画面 + Esc；
3. 验收方式：我用 computer-use 在你的屏幕上操作并截图，你只在最后确认观感。

## 六、P0 结论（2026-12-09）

1. **视口与帧不一致（偏移根因）**：无头浏览器实际视口是 1262×704，帧消息却写死 1280×800；纵向误差 13.6%、横向 1.4%，与真机症状完全吻合。修复：每页 attach 后调用 `Emulation.setDeviceMetricsOverride(1280×800, dpr=1)`，帧尺寸与视口严格相等（提交 `0b2cb78`）。
2. **Electron 窗口 API 不可达**：宿主插件用 `createRequire` 解析不到 `electron`（报 `Cannot find module electron`），因此无法从插件调用 `setFullScreen`。**「应用/编辑」原生菜单栏只能由用户手动全屏隐藏**，这是长期平台边界。
3. 探针路由 `/api/ai-work-pip-browser/window-probe` 暂时保留用于复验，P5 清理。
