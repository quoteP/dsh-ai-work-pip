# Windows 后台窗口画面采集调研（2026-12-12）

> 范围：Zotero (`zotero.exe`, `MozillaWindowClass`, PID 15028, HWND 1182040 / 0x120958) 在不切前台时给 DSH 画中画浮窗提供接近实时的画面。本报告只调研，不修改驱动、Zotero 或插件代码。**捕获**与**渲染**是两个不同条件：采集器能够绕开遮挡，不保证目标应用在后台生成了新帧。

## 结论表

| 路径 | 不切前台获得 Zotero 新画面？ | 前提／代价 | 证据等级 |
| --- | --- | --- | --- |
| CUA 当前 `get_window_state`（Zotero 的 PrintWindow 路径） | **本机实测否**：UIA 已变化，四张截图字节不变 | 后台仍须由 Gecko 更新实际像素；当前工具没有显式强制 WGC/连续流的公开参数 | 已实测；DLL 路由细节部分未证实 |
| WGC 指定 HWND 窗口采集 | **可能，Zotero 实机未证实** | Win10 1903+、未最小化/未 cloaked、GPU/DWM 持续提交内容；独立实现帧流/图像编码 | Microsoft API + SDK 二进制；Zotero 行为未证实 |
| DWM live thumbnail | **可能，Zotero 实机未证实** | 浮窗必须是调用方拥有的原生顶层 HWND，DWM 把缩略图直接画在窗口上；不是 JS canvas 可直接读取的像素流；源须有新合成内容 | Microsoft 文档；Zotero 行为未证实 |
| PrintWindow / `PW_RENDERFULLCONTENT` + WM_PAINT | **现状否；强制重绘后未证实** | 依赖目标进程处理 WM_PRINT / 真正重绘 Gecko 合成层，PW 标志不构成强制刷新保证 | 本机实测 + Microsoft 文档 |
| OBS 窗口采集（Windows 10 方法） | **可做低成本实机验证；效果未证实** | 可捕获遮挡的窗口，不能保证后台 Gecko 提供新帧；最小化不作保证 | OBS 官方说明；未在该 Zotero 测试 |
| 屏幕 BitBlt / 桌面捕获 | **否**（完全被 DSH 覆盖时） | 只能采屏幕最终合成结果，前景窗口遮挡源窗口 | 本机实测 |

## 1. CUA 0.28.0 二进制证据与能力边界

实际扫描文件：`D:\Program Files\DSH NEXT\resources\app.asar.unpacked\node_modules\@trycua\cua-driver-win32-x64-msvc\cua_driver_sdk.dll`，长度 25,250,128 字节。对 DLL 字节使用 ISO-8859-1 一字节一字符解码并搜索 ASCII 子串，以下为十进制文件偏移（不是 RVA）：

- 16863328：`Windows.Graphics.Capture.GraphicsCaptureItem`，并出现 `Windows.Graphics.Capture.Direct3D11CaptureFramePool`；16951500 附近：`IGraphicsCaptureItemInterop::CreateForWindow`、`Direct3D11CaptureFramePool::CreateFreeThreaded`、`GraphicsCaptureSession::StartCapture`，16951800 附近是 `crates\platform-windows\src\wgc.rs`。**驱动确实编入 WGC 的单窗采集实现**，不能说“只有 PrintWindow”。
- 16867803：`screen-region fallback: BitBlt failed`；16867905：`WGC failed for XAML target ... falling back to screen-region BitBlt (may be occluded)`；16868040：`XAML target screen-region path failed ... falling back to PrintWindow (likely all-black)`；16868193：`PrintWindow returned a mostly-black bitmap ... screen-region fallback failed`。有 PrintWindow、BitBlt 和 WGC 三条路径，且不同窗口类别排序不同。单靠这些字符串不能逆推出 `MozillaWindowClass` 的每条分支；实测已指明本次 Zotero 截图使用 PrintWindow。
- 16950683：`WGC TryGetNextFrame returned no frame within 1500 ms ... DWM may not be compositing this window (cloaked / not actually rendered). Fall through to screen-region BitBlt.` 注意 WGC 是用 frame pool 等待帧，不等于所有目标会持续产生新帧；这一条也揭示 WGC 的回退不保证无遮挡。
- 16952000：`WGC cannot capture a minimized window (no rendered content). Call bring_to_front ...`；16868353：`cannot capture minimized window ... The PrintWindow GDI path and the screen-region BitBlt fallback both return an all-black bitmap for iconic windows`。**最小化与仅后台被遮挡不同**。
- 搜索 `DwmRegisterThumbnail`、`DwmUpdateThumbnailProperties`、`IsBorderRequired`、`PW_RENDERFULLCONTENT` 均无 ASCII 命中；这只能说**在 DLL 可见字符串中无对应名称**，不能严谨排除经间接调用/数字常量调用；现无证据表明 CUA 提供 DWM 缩略图、无边框许可或 PW_RENDERFULLCONTENT 开关。
- DLL 中 `capture_mode` 文案明确标作 `DEPRECATED and ignored`；`get_window_state` 的 `include_screenshot` 是布尔开关，**没有已知公开 captureBackend/WGC 强制选择参数**。`health_report` 所称 D3D11/WGC reachable 只证明设备／API 可达，不证明当前 Zotero 调用了 WGC 或新内容可用。

本机既有实测（委托方提供，**不是此文重新执行**）：Zotero 未激活时 `get_window_state` 连续四张截图字节完全一样，期间 PostMessage 成功建条目并更改标题，UIA 树/标题能反映变化；`set_window_frame` 后图像字节变化而正文仍是旧缓冲；`bring_to_front` 后才捕到新内容。画面字节变化不等于业务内容更新。桌面 BitBlt 正确记录最终屏幕，但 DSH 最大化时源窗口完全被盖。详见已有 [CUA 后台操作调研](RESEARCH-CUA-BACKGROUND.md)；此报告不重复进行任何 Zotero 写入操作。

## 2. Windows API 能做什么、不能做什么

### Windows.Graphics.Capture（WGC）

Microsoft 的[屏幕捕获说明](https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture)说明 WGC 从指定应用窗口获取逐帧画面，帧池 `FrameArrived` 可以用于持续采集；[CreateForWindow](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) 在 Windows 10 1903 起允许按 HWND 建 `GraphicsCaptureItem`。窗口级采集与屏幕 BitBlt 不同，设计上可在其他窗口遮挡时捕源窗口，不需激活；**但窗口不提交新画面时不会凭空生成新业务像素**。系统屏蔽捕获、cloaked、最小化和显示驱动问题都须独立处理；SDK 自身字符串明确认为最小化没有可采渲染内容、无帧超时会回退屏幕区域。对本机 Zotero 被遮挡但未最小化时 WGC 是否接到新画面，**未证实**。

[IsBorderRequired](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession.isborderrequired) **只控制捕获提示彩色边框，不是“允许被遮挡捕获”开关**；想去掉边框需系统版本和 Borderless 授权/用户同意，不能以此解决卡帧。

### DwmRegisterThumbnail

Microsoft 的[DWM Thumbnail Overview](https://learn.microsoft.com/en-us/windows/win32/dwm/thumbnail-ovw)明确称它是动态、持续的源到目标渲染连接，并非静态图片；[DwmRegisterThumbnail](https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/nf-dwmapi-dwmregisterthumbnail) 规定源/目标均顶层窗口，目标须属于调用者进程（或桌面），还必须设属性并调用 `DwmUpdateThumbnailProperties` 才显示。适合原生悬浮窗直接显示后台窗口的 DWM 合成内容，不直接提供 PNG/Video 帧给 DSH WebView 画布，也不能强制 Gecko 重画。被遮挡源能否实时更新 Zotero 内容以及最小化后的表现，**未在本机证实**。如插件浮窗仅是 DSH 页面中的 DOM，需另外拥有原生 HWND 才能用此技术，工程代价不低。

### PrintWindow + PW_RENDERFULLCONTENT

[PrintWindow 文档](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-printwindow)指出目标进程接收 `WM_PRINT`/`WM_PRINTCLIENT`，**由目标自己**往指定 DC 绘图；调用阻塞，成功返回也不承诺取得最新的 GPU 合成画面。官方该页仅列 `PW_CLIENTONLY`，未对 `PW_RENDERFULLCONTENT` 给出可靠的跨应用刷新语义；该常量常写作 `0x00000002`，但把 flag 改为 2 **不能保证 Gecko 会重新合成 XUL/Compositor 图层**。本机 PrintWindow 旧帧实测已经反证了“调用截图即可迫使内容同步”这一假设。

### WM_PAINT / InvalidateRect / RedrawWindow

[InvalidateRect](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-invalidaterect) 只登记更新区域，普通 `WM_PAINT` 在消息队列空闲时处理；[RedrawWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-redrawwindow) 的 `RDW_INVALIDATE|RDW_UPDATENOW|RDW_ALLCHILDREN` 则请求立刻分派相关绘制消息。[WM_PAINT 文档](https://learn.microsoft.com/en-us/windows/win32/gdi/wm-paint)明确不建议应用自己发送 `WM_PAINT`，要绘入特定 DC 时需目标支持 `WM_PRINTCLIENT`。Gecko/Firefox 可能把 DOM/XUL 画面通过独立合成器 GPU surface 提交，Win32 顶层窗口的 GDI `WM_PAINT` 不一定引起 DOM 重绘；**Zotero 的具体版本是否响应这些请求并更新后台 DWM 表面未证实**，不能把 API 返回 TRUE 当作新帧证据。没有查到可信官方证据表明 `MOZ_LAYER` 是能打开后台连续重绘的通用开关；勿将其当修复方案。

## 3. 轻量验证顺序（不修改 Zotero 数据）

1. **首选 OBS 对照实验**：添加“窗口采集”，目标选 Zotero，Windows 10 采集方法；不要用显示器采集/BitBlt 混淆。让 Zotero 正常显示但被 DSH 全部遮挡（**不最小化**），通过原本允许的 UI 操作让 UIA 出现状态变化，观察 OBS 预览的文字/列表是否随之更新。再切换 OBS `BitBlt` 方法作对照。OBS [官方窗口采集文档](https://obsproject.com/kb/window-capture-sources)称即使其他窗口在前，也只采选中窗口；没有承诺 Zotero 后台重绘一定正常。OBS 窗口预览若新鲜，证明 WGC 类路线值得做独立采集器；若也停帧，先排查目标提交画面，而不是移植 VNC。
2. **最小 WGC PoC**：用目标 HWND `CreateForWindow`，留存会话、监听 `FrameArrived`（不是每秒重建 session），记录 `SystemRelativeTime`、帧 SHA 和若干像素/文字区域；和 UIA 变化及 Zotero 前后台/最小化状态同步记录。起码测“可见但不激活”“被盖满但不最小化”“最小化”“恢复但不激活”四格。此实验未执行；SDK `get_window_state` 是逐次截图，不宜把它当实时流 API。
3. **重绘对照（可选，先征得使用者同意）**：在窗口处于后台、未最小化时，先记录截图 SHA 和新 UIA 文本，再对**精确** HWND 1182040 调用 `RedrawWindow(hwnd,NULL,NULL,RDW_INVALIDATE|RDW_UPDATENOW|RDW_ALLCHILDREN)`；稍后以完全同样方式采集并检查实际文字区域。另做 `InvalidateRect(hwnd,NULL,FALSE)` / `UpdateWindow` 对照。此举不写 Zotero 文献数据，但仍会改窗口可视状态，不应在用户正操作窗口时擅自执行。切勿给 `hWnd=NULL`（会导致全部窗口重绘），也勿把 `WM_PAINT` 随意 `PostMessage` 作为验证。仅 API 成功、仅 SHA 变化或仅位置变化，均不足以证明业务画面新鲜。
4. 若目标完全不产新画面、确需无人打扰的长时间可视会话，可考虑**独立虚拟显示器/独立交互桌面/虚拟机+远程显示**（VNC/RDP 属更重方案）。单纯 `SetProcessDpiAwareness` 只处理坐标缩放，与遮挡/重绘无关；把窗口移到屏幕外或最小化反而可能停止合成，不能当成免切前台方案。

## 4. 推进建议与尚未证实事项

**优先做 OBS/WGC 对照而不是改插件。** SDK 已有 WGC，但工具没有已知可指定后端或持续推帧的开关；若 OBS 的 Windows 10 窗口采集确实显示 Zotero 的后台更新，再考虑本仓库内私有采集 sidecar，通过 loopback 推给浮窗。若连 OBS 的 WGC 都停帧，则 WM_PAINT/RedrawWindow 实验也可能只让 GDI 框架刷新、不触发 Gecko 合成；这时要以窗口级 WGC PoC 的帧时间戳证据决定是否采用隔离桌面／虚拟显示器。

**未证实：** 该 Zotero 版本 WGC 与 DWM thumbnail 在完全遮挡时的新鲜度；Gecko 后台重绘条件、`MOZ_LAYER` 是否有相关可配置行为；`PW_RENDERFULLCONTENT` 对当前窗口的实际效果；OBS 此机是否安装与其实际采集方法；CUA 针对 `MozillaWindowClass` 的完整后端判定分支。DLL 的可打印字符串只证明代码路径编入，不证明本次截图具体调用链。以上不应写成已解决。
