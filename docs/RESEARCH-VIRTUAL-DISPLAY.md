# Windows 虚拟显示器隔离桌面应用：只读可行性调研

> 调研时间：2026-12-12。**没有安装/启用驱动、修改显示设置、移动窗口或进行 WGC 实测。**下文的「可实现」指 API/架构可实现，不等于已在本机 Zotero 验证。已有 Zotero 截图旧帧的本机证据见 [后台采集调研](RESEARCH-BACKGROUND-CAPTURE.md)。

## 执行摘要

- Windows 10/11 可用 **Indirect Display Driver (IDD/IddCx)** 创建真正的虚拟监视器；不是浏览器 API 或仅用 PowerShell 生成一块屏。驱动能报告 monitor arrival/departure，运行时添加/撤销是否可由普通应用控制取决于具体驱动的 IPC/控制工具。
- **本机已有已签名 GameViewer Virtual Display Adapter 15.6.5.199** (`ROOT\DISPLAY\0000`, PnP 状态 OK；签名者 Microsoft Windows Hardware Compatibility Publisher)，可优先研究其官方控制界面/公开 API，避免叠装第二个驱动；这**不表示虚拟屏已激活**。只读 CIM 同时列出 Intel UHD（当前 1920×1080）、RTX 4060 Laptop GPU，`Win32_DesktopMonitor` 只有一个 Generic PnP 1920×1080，另两条无尺寸的 Default Monitor 不可判为活动显示器。
- 要满足「主屏完全不受影响」，**更改扩展显示拓扑本身可能触发主屏闪烁、窗口重排及输入焦点变化**；目标窗口从主屏移动也可能留下可见过渡帧。此方案只能争取“稳定运行期主屏不展示目标窗口”，不能承诺零干扰。
- WGC 在虚拟扩展屏上的窗口持续新帧、Zotero 后台 Gecko 重绘与现有 CUA `get_window_state` 后端，均 **未证实**；必须先获用户明确授权做真机对照。

## 1. 虚拟监视器的来源、部署成本与动态性

Microsoft [IDD 模型说明](https://learn.microsoft.com/en-us/windows-hardware/drivers/display/indirect-display-driver-model-overview)：第三方 UMDF 驱动通过 IddCx 创建适配器，报告监视器连接/断开和可用模式，接收桌面图像 DirectX surface。驱动内部依次用 `IddCxMonitorCreate` → [`IddCxMonitorArrival`](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/iddcx/nf-iddcx-iddcxmonitorarrival)；拆除用 [`IddCxMonitorDeparture`](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/iddcx/nf-iddcx-iddcxmonitordeparture)。这些是**驱动侧函数**，不是网页/PowerShell 可直接创建显示器的系统调用。Windows 驱动包须按签名策略部署（[Microsoft 驱动签名](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/driver-signing)）；常规驱动安装通常要管理员/UAC，可能要重启设备/系统，不应在无人同意时自动安装。

| 实现与证据 | 签名/管理员/装机 | 运行时增删 | 判断 |
| --- | --- | --- | --- |
| [Microsoft IndirectDisplay sample](https://github.com/microsoft/Windows-driver-samples/tree/main/video/IndirectDisplay) | 源码示例；自行构建、签名、安装；管理员。正式签名/测试签名方案须由发布者解决。 | IDD API 支持 arrival/departure；示例是否暴露面向应用的控制协议：**未证实**。 | 研发参考，不是免安装产品。 |
| [roshkins/IddSampleDriver](https://github.com/roshkins/IddSampleDriver)、[ge9 fork](https://github.com/ge9/IddSampleDriver) | 开源 IDD，版本/打包签名需逐个核实；不能假定测试签名能正常分发。安装需管理员。 | ge9 的 `option.txt` 定义数量和模式；修改后能否即时生效：**未证实**。 | 适合改驱动 PoC，产品化成本高。 |
| [VirtualDrivers/Virtual-Display-Driver（原 MikeTheTech VDD）](https://github.com/VirtualDrivers/Virtual-Display-Driver) | README 明确 Windows 10/11、选择**已签名** release，安装需管理员；可选 portable Control `.exe` 安装或手工驱动安装。无需重启的承诺：**未证实**。 | 官方 README 称 Control 可实时添加/移除虚拟显示器、配置模式；控制传输 XML/命名管道。Control 的稳定自动化 CLI 契约、权限：**未证实**。 | 最强公开候选，但首次安装/显示拓扑变化仍重。 |
| [nomi-san/parsec-vdd](https://github.com/nomi-san/parsec-vdd)、[Parsec 官方虚拟显示器说明](https://support.parsec.app/hc/en-us/articles/32381733729044-Multiple-Monitors-and-Virtual-Displays) | 前者是使用 Parsec VDD 的开源控制项目，**不等于 Parsec 驱动源码开源**；驱动来源/签名及首次安装授权要分别核验。 | 该类驱动通过 IOCTL/注册表控制，具体版本动态添加/删除能力与许可证须核实。 | 可替代但依赖第三方驱动。 |
| [Amyuni usbmmidd v2](https://www.amyuni.com/downloads/usbmmidd_v2.zip) | Amyuni 提供可下载驱动/命令行，签名和管理员要求按其包/说明核实；下载链接仅供调研，未下载执行。 | 社区项目对比记载 CLI/注册表控制；确切指令与运行时效果：**未证实**。 | 小型试验可选，但非首选可控开源驱动。 |
| [spacedesk](https://www.spacedesk.net/) | 商业/免费使用条件需核对，安装 server display driver 通常管理员；服务+viewer/网络链路。 | 依赖 viewer 连接/断开，是否支持稳定无 viewer 的持久头less 扩展屏、外部 CLI：**未证实**。 | 面向第二设备显示，不适合 DSH 内嵌单机无感隔离。 |
| **本机 GameViewer Virtual Display Adapter** | `Get-PnpDevice -Class Display` 状态 OK；`Get-CimInstance Win32_PnPSignedDriver` 查到 `oem295.inf`、IsSigned=True、Signer=Microsoft Windows Hardware Compatibility Publisher。已安装，无须为“探测”再装。 | 是否有官方公开创建/关闭接口、当前是否有活动 monitor：**未证实**。不要直接复用/注入私有控制协议。 | **优先只读确认现状及用户是否同意复用**；不能冒称它已经可用。 |

上述 VDD 仓库 README 说明 Control 工具的安装与实时加减；仓库维护者的[IDD 项目比较](https://github.com/VirtualDrivers/Virtual-Display-Driver/blob/master/README.md#comparison-with-other-idds)可用于发现替代品，但它是**第三方自述**，各行签名、源码与功能应独立核对。驱动已安装 ≠ 监视器已连接/已扩展。

### Windows API 与脚本边界

- [`QueryDisplayConfig`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-querydisplayconfig) 枚举 active / all paths；[`SetDisplayConfig`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setdisplayconfig) 可验证/应用/恢复已有显示路径和源/目标模式，例如 `SDC_VALIDATE | SDC_USE_SUPPLIED_DISPLAY_CONFIG` 仅验证、`SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG` 临时应用、保存拓扑另需 `SDC_SAVE_TO_DATABASE`；`SDC_TOPOLOGY_EXTEND` 可能依数据库选择**现存目标**，不创建监视器。操作会影响整个交互 session，远程/无控制台权限可能 `ERROR_ACCESS_DENIED`。
- [`EnumDisplayDevices`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-enumdisplaydevicesw)/`EnumDisplaySettingsEx` + [`ChangeDisplaySettingsEx`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-changedisplaysettingsexw) 可给**已枚举的显示设备**设置 `DEVMODE` 分辨率与 `dmPosition` 并启用/断开扩展监视器；Microsoft 文档明确给出添加/拆下已有设备的模式设置方法，调用不等于热插入虚拟硬件。返回值可能要求重启，且向所有程序广播 `WM_DISPLAYCHANGE`。
- Windows 内置 `DisplaySwitch.exe /extend` 只是切换已存在显示目标的拓扑；没有可靠内置 PowerShell cmdlet 可以“凭空创建虚拟显示器”。社区 PowerShell 脚本通常 P/Invoke `SetDisplayConfig`/`ChangeDisplaySettingsEx` 或调用驱动私有控制面；**本调研没有运行任何设置命令**。
- DPI：上述显示配置 API 使用**物理像素**，[`GetDpiForWindow`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getdpiforwindow) 对 Per-Monitor aware 窗口取所在显示器 DPI；跨屏 `WM_DPICHANGED` 后目标布局/字体可能变化。输入坐标需显式区分虚拟桌面屏幕坐标（可为负数）、window-local 坐标、逻辑 DIP 与捕获图像像素；每次移动后重取 HWND/窗口位置、DPI 与采集帧尺寸，不可沿用主屏 1920×1080 的比例。

## 2. 虚拟扩展屏上的画面、前台与主屏干扰

`IddCx` 提供虚拟屏的桌面合成面，故**推测**非最小化且位于活动扩展屏的窗口会被系统持续合成；[WGC 官方文档](https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture)支持窗口/显示器帧采集、`FrameArrived` 与 `SystemRelativeTime`；Win10 1903+ 的 [`CreateForWindow(HWND)`](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) 指向窗口。这两份文档**并不直接承诺“虚拟屏上的 Gecko/Zotero 一定不断产生新业务帧”**。应用节流、屏幕锁定、设备掉线、WGC 受保护内容、WGC 提示边框和采集后端回退均须测试。现有 CUA `get_window_state` 是一次截图和 UIA，不是连续 `FrameArrived` 流；按窗口类型可能落 PrintWindow/BitBlt，不能用“虚拟屏亮着”推出它会自动切到 WGC。参见现有 [后台采集研究](RESEARCH-BACKGROUND-CAPTURE.md)。

用户主屏不会物理显示虚拟屏区域，**但动态增删屏通常可能黑闪/短暂重排**（风险推断，具体机器未实测），桌面和任务栏可能重排；首次移动 Zotero 前它仍可能在主屏出现，`SetForegroundWindow` 会抢用户焦点，系统对话框/菜单可能弹回主屏。一般桌面输入焦点属于整个交互 session，**屏幕隔离不等于焦点隔离**：即便图像在虚拟屏，使用键盘快捷键、前景输入依然可能抢焦点/影响用户。仅用 HWND 精确的 background UIA/消息动作且事后验证，才可能避免抢前台；不支持时应停止而非降级 `scope:desktop`。驱动异常时 Windows 可能把窗口迁回主屏，必须设计主动保护/撤销。

## 3. 替代路线与核心未知

| 方案 | 实际隔离能力与捕获 | 失败风险 |
| --- | --- | --- |
| Windows 任务视图**虚拟桌面**（Win+Ctrl+D） | 同一用户会话的窗口分组，非真正新显示输出/新 WinSta0；切桌面时离开桌面的窗口可能被 DWM cloaking。**WGC 捕获未激活虚拟桌面窗口能否持续取到更新：未证实**，不能默认可用。 | 更换前景虚拟桌面会打断用户；即使窗口被留在非当前桌面，WGC 也可能黑帧/旧帧。须在不干扰生产环境的授权测试机上验证。 |
| 新 Win32 desktop (`CreateDesktop`/`SwitchDesktop`) | 不等于 Win+Ctrl+D 虚拟桌面；未切换 desktop 的图像合成/采集能力**未证实**；切换必干扰用户。 | 输入桌面、权限、安全桌面限制，可能无法采集且启动应用复杂。 |
| RDP 独立 session / 远端 VM | [Microsoft RDS 文档](https://learn.microsoft.com/en-us/windows/win32/termserv/terminal-services-sessions)确认每个登录 session 有独立的 WinSta0；远端 VM/单独机器真正分离焦点与屏幕。 | Windows 客户端单用户并发限制、RDP 可能锁/切走本地会话；跨 session 的 HWND/UIA/CUA 无法沿用，需在远端运行采集与控制代理；授权、凭据、网络与 Zotero 数据同步成本高。VM+远程显示更稳但最重。 |
| 隐藏/最小化 + PrintWindow | [PrintWindow 文档](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-printwindow)依赖目标自己绘制；已在本机 Zotero 得到旧帧，最小化更糟。 | 不解决 Gecko 后台不重绘，成功返回不能证明画面新鲜。 |
| Zotero 应用级本地接口 | [Zotero Connector HTTP Server](https://www.zotero.org/support/dev/client_coding/connector_http_server)说明内置 `127.0.0.1:23119` 服务，默认有 `/connector/saveItems`、`/connector/saveSnapshot`、`/connector/selectItems`、`/connector/ping` 等；扩展可加 endpoint。可处理特定数据任务而无需窗口截图。 | 默认 endpoint **不是通用控制 Zotero UI API**；无 GUI 画面，部分操作需 Zotero 插件/用户授权。防跨站请求与误写入；Web API 也不是本地 GUI 控制。 |
| 原 HWND WGC/OBS 先试 | 不安装显示驱动；[现有调研](RESEARCH-BACKGROUND-CAPTURE.md)列出 WGC/OBS PoC 测试矩阵。 | Zotero 后台即使 WGC 可捕也可能旧帧；但验证成本与用户副作用最小。 |

## 4. 推荐路径、授权点和停机条件

1. **先只读**：通过 `Get-PnpDevice -Class Display`、CIM、`QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS/QDC_ALL_PATHS)` 与 `EnumDisplayMonitors` 确认 GameViewer 驱动是否已经提供可扩展目标；找其官方文档/控制器支持的**公开**协议，不猜私有 IOCTL；记录当前显示拓扑、主屏分辨率/DPI、用户窗口位置、前景 HWND。此步无安装、无显示配置修改。
2. **优先不装驱动**：征得用户对“仅无窗口移动的采集实验”的明确同意，在其可接受的时间验证窗口 HWND WGC/OBS 对被盖住但未最小化 Zotero 的 `FrameArrived` 时间戳与实际文本同步；**不能拿 CUA 单帧截图代替 WGC 连续采集**。若 WGC 更新，则仅开发本仓库 Host sidecar 帧流→loopback WS→浮窗；主屏不动，不需虚拟屏。连续流的数据范围/用户授权边界必须明确。
3. 若 WGC 停帧、用户同意系统级变化，选择**已有 GameViewer 的公开能力**（若证实符合要求），或让用户明确授权一次安装已签名 VDD（管理员/UAC；可能重启），在测试账户/备用机先做临时扩展屏 PoC。预存可恢复拓扑，用户手动确认屏幕布局与虚拟屏 ID；**不要把自动安装和切换显示拓扑作为插件首次启动默认行为**。
4. 有明确许可后，试一次目标仅在虚拟屏的隔离：主屏仍 1920×1080、保持 primary；先启动/定位目标，再按用户授权移动目标窗口，窗口必须非最小化，验证 `MonitorFromWindow` 显示器 ID 与 `GetDpiForWindow`，比较 GUI 帧时间戳、图像内容和 UIA 新值。检验激活/弹窗、主屏黑闪、窗口回迁、掉线恢复；**此步骤已超出本次只读调研，未执行。**
5. 仅在所有画面/输入/恢复断言通过后考虑集成动态屏生命周期；每次动态启停都会触碰用户显示拓扑，不保证“完全不改变主屏”。一旦主屏闪烁、焦点转移、旧帧或窗口回迁即停止，提供明确的一键退出/用户手动恢复说明。若必须做到真正用户主屏和焦点绝对隔离，应改用独立 VM/会话并单独部署代理，而不是声称虚拟扩展屏可保证。

**推荐**：先做不安装、不移动窗口的 WGC/OBS 对照；必要时在用户明确许可下优先验证本机已安装的 GameViewer 虚拟适配器。虚拟显示器是**可行候选，不是已验证的无扰动解决方案**。
