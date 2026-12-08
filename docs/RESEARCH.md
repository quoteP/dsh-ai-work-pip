# 同类项目调研与经验（GitHub）

> 目的：别在别人踩过的坑里再踩一遍。2026-11-23 通过 GitHub API 核对 star 与活跃度；只列**实际打开并读过代码或文档**的仓库，凭印象的标「未验证」。

---

## 1. 和我们最像的那一个：Skyvern

[Skyvern-AI/skyvern](https://github.com/Skyvern-AI/skyvern)（~2.3 万 star，活跃）
它就是"把浏览器实时画面推给前端"的正面教材，架构几乎同构（吃 CDP screencast、只读、每会话一条流）。源码 `skyvern/forge/sdk/routes/streaming/screencast.py` 里有四个可抄的点：

1. **收到帧立刻 `Page.screencastFrameAck`，即使是准备丢弃的帧**——不 ack 就不发下一帧，表现为"画面冻住"；
2. 转发队列 `maxsize=2`，满了**丢最旧**，并计数 `frames_evicted`；
3. 有人看才推，没人看降频（0.5s → 4s → 30s）；
4. 重绑页面前用 `Page.captureScreenshot` 兜底，避免切换瞬间黑屏。

> 对我们：1、2、4 都在宿主（browser-view）那一侧，它已经 ack 并在换 tab 时重建流；我们在消费端只需保证**按 `seq` 去重、重连时清表**——这已经做了。可借鉴的是 3 的"有人看才推"思路（我们已有空闲收起）。

## 2. 截图式方案的天花板：Cline / Roo / web-ui

- [cline/cline](https://github.com/cline/cline)（~7.2 万）：每次动作后截图，**和 console、pageerror、URL 打成一个 observation bundle** 返回。
- [RooCodeInc/Roo-Code](https://github.com/RooCodeInc/Roo-Code)（~2.4 万，**已归档**）：同路线；截图质量/落盘是显式可调项。
- [browser-use/web-ui](https://github.com/browser-use/web-ui)（~1.7 万）：定时截图刷 `<img>`（[代码地图](https://deepwiki.com/browser-use/web-ui/3.1-browser-use-agent-tab)，未逐行核对）。

> 对我们：这印证了"**画面必须和异常事件一起走**"——Cline 的 bundle 是它们的解法，而我们缺的正是这个（见 §6 建议 1）。另外 Roo 已归档，说明这条路线维护成本不低。

## 3. 官方参考实现：DevTools 的 screencast

[ChromeDevTools/devtools-frontend](https://github.com/ChromeDevTools/devtools-frontend)（4.1k）：
- `startScreencast(Jpeg, quality=80, maxWidth = min(2048, 视口×DPR))` —— 按 DPR 换算，避免高分屏白传像素；
- 收到帧先 ack 再回调 UI；
- **标签页不可见时盖一层 "The tab is inactive"，而不是留着旧画面**；
- `startScreencast` 可重入（保存旧参数、stop 后恢复），resize/切 target 不炸。

> 对我们：第 3 条最有用。我们已加**「画面停在 N 秒前」角标**（0.3.0），因为 screencast 只在变化时推帧，"卡住"和"静态页"长得一模一样。

## 4. 反面对照：Steel / OpenHands

- [steel-dev/steel-browser](https://github.com/steel-dev/steel-browser)（8k）：从 CDP screencast 迁到 **headful + WebRTC 25fps**，理由是 screencast 4–12fps、不稳、拍不到原生弹窗/下拉/PDF。
- [OpenHands/OpenHands](https://github.com/OpenHands/OpenHands)（~9.4 万）：直接给整块虚拟屏（noVNC），所以原生对话框、新窗口都在画面里。

> 对我们：**CDP screencast 天生看不到原生 UI**（文件选择框、跨 target 新窗口）。这不是我们的 bug，是传输方式的边界；要覆盖只能换 VNC/WebRTC，代价与"只读小窗"的定位不符。写进风险登记即可。

## 5. Electron 的置顶：外部证据验证了我们的选择

- [electron/electron issue #39633](https://github.com/electron/electron/issues/39633)（2023-08 至今 open，基本全是 +1）→ **Electron 里没有 Document Picture-in-Picture**。
- [Electron BaseWindow 文档](https://az.electronjs.org/zh/docs/latest/api/structures/base-window-options)：`alwaysOnTop` **在 Wayland 不支持**；macOS 可用 `type:'panel'` + `setVisibleOnAllWorkspaces`；`setIgnoreMouseEvents` 是"点击穿透"的官方入口。

> 对我们：桌面端优先 **视频 PiP** 的排序被外部证据证实（不是猜的）。将来若要做"真正独立的浮窗"，正确路径是 frameless `BrowserWindow` + `setAlwaysOnTop(true,'screen-saver')`，**不是** Document PiP。

## 6. 对我们的三条建议（按收益）

1. **在现有 WS 上补一条"状态事件"通道**（帧 + 事件 + seq 同流）：上游在 `Network.responseReceived(status≥400)`、`Runtime.exceptionThrown`、`Page.frameNavigated`、`Inspector.targetCrashed` 各推一条，浮窗据此打异常条与"画面停在哪一秒"。**需要上游配合**——已写进 [UPSTREAM-CONTRACT](./UPSTREAM-CONTRACT.md) 的"可选扩展"，消费端兜底（本地 stale 计时）已经做了。
2. **按会话记住窗口身份**（[electron-store 思路](https://github.com/sindresorhus/electron-store)）：`bounds/collapsed` 以 sessionId 为 key 存一份 map，换项目回来位置不变。**纯客户端**，缓解多项目混淆。已进路线图。
3. **别为了交互换 iframe**：[vscode-livepreview](https://github.com/microsoft/vscode-livepreview) 的 iframe 路线能真交互，但受 `X-Frame-Options`/CSP 限制、跨域拿不到 DOM、还要自己起 server。我们的定位是"看"，screencast 是对的。

## 7. 负结果（省时间）

[continuedev/continue](https://github.com/continuedev/continue)（3.6 万）、[SWE-agent](https://github.com/SWE-agent/SWE-agent)（2.1 万）、[browserbase/stagehand](https://github.com/browserbase/stagehand)（2.6 万）**都没有浏览器实时预览面板**；Cursor / Windsurf 闭源，无可引用的 preview 实现。

## 8. 已核对的外部事实（写进决策，不必再查）

| 事实 | 来源 |
| --- | --- |
| Electron 无 Document PiP | electron#39633（open） |
| Document PiP 需用户手势、单站点单例、导航即关 | [WICG/document-picture-in-picture](https://github.com/WICG/document-picture-in-picture)、[Chrome 博客](https://developer.chrome.com/blog/watch-video-using-picture-in-picture) |
| 视频 PiP 也需手势，但"已有元素在 PiP 时"是例外 | 同上 |
| screencast 只覆盖一个 page target 的渲染，拍不到原生 UI | Steel 博客、OpenHands noVNC |
| `alwaysOnTop` 在 Linux/Wayland 无效 | Electron 文档 |

## 9. 未验证（别当结论）

Roo 的截图质量配置代码、browser-use/web-ui 的 `browser_view` 实现细节、"换 `srcObject` 后视频 PiP 是否稳定保持"（建议真机试一次）、Browserless 内部 screencast 实现。
