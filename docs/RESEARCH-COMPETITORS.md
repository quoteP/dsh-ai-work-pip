# AI 桌面／浏览器 Agent 的可视化与无干扰方案横评

> 调研日期：2026-12-12。只读调研，未动插件代码、窗口或用户桌面。这里的“无干扰”特指用户仍可使用原桌面的前台、鼠标和键盘，**不等于**截图一定实时。证据分级：官方文档／项目说明可核实的写“官方”；本项目此前实测写“本机实测”；资料不能确认的明确写“未证实”。部分厂商网页只返回截断内容、GitHub 抓取超时，不能把营销表述推定成底层技术。

## 一、产品对比

| 产品／证据 | 操作发生在哪 | 用户怎么看到 | 干扰用户现有桌面？ | 关键机制 | 代价和边界 |
| --- | --- | --- | --- | --- | --- |
| [OpenAI Operator](https://openai.com/index/introducing-operator/)／[ChatGPT agent](https://openai.com/index/introducing-chatgpt-agent/) | **自有浏览器／自有计算机**，不是接管用户本地 Zotero；服务器具体虚拟化栈未证实 | 官方产品界面呈现浏览器与任务进程；是否逐帧直播、编码技术未证实 | 独立执行环境原则上不占本地输入；登录、付款等接管另论 | 浏览器视觉交互 + agent 工具；CDP/VNC 具体实现未证实 | 托管环境／账号与数据迁移，持续云资源和网络延迟；无法透明操作原桌面状态 |
| [Anthropic Computer Use API](https://www.anthropic.com/news/3-5-models-and-computer-use)／Claude Desktop | **API 仅定义模型的截图、鼠标、键盘动作**；执行机由开发者提供。Claude Desktop 是否把普通本机桌面作为官方受控目标：未证实 | API 工具调用／截图由集成方展示；官方产品统一“直播”未证实 | 取决于集成方：真实本地桌面会竞争焦点，VM 则不占原桌面 | 视觉模型 + computer tool，非 Anthropic 自带 WGC/远控驱动 | 需要自行部署执行机、授权和监控；不能误称 API 自带隔离 |
| [Google Project Mariner（Gemini 2.0 公告）](https://blog.google/innovation-and-ai/models-and-research/google-deepmind/google-gemini-ai-update-december-2024/) | 官方早期方案为浏览器内网页任务；当前 Gemini computer-use API 的执行环境须集成方提供，具体产品版本需另核 | 浏览器侧过程／步骤，持续视频流未证实 | 浏览器自动化若在用户浏览器中运行，会改变标签／焦点；若独立实例则可隔离；本项未证实 | 浏览器视觉理解和动作，具体 CDP／扩展／远程桌面栈未证实 | 不直接解决 Windows 第三方桌面应用的渲染问题 |
| [Manus 官网](https://www.manus.im/) | 通常描述为云端异步执行环境；**本轮官方首页未证实 VM 类型和具体宿主** | 用户侧任务过程／交付物；实时直播机制未证实 | 不接管用户本机前台（若确为远端运行） | 云端浏览器／沙箱的具体实现未证实 | 云端成本、隐私和本地数据同步；不可等同于读写当前本机 Zotero |
| [Microsoft UFO](https://github.com/microsoft/UFO)／[WindowsAgentArena](https://github.com/microsoft/WindowsAgentArena) | UFO 研究原型面向 Windows 应用；WindowsAgentArena 为评测环境，并非终端用户产品；本轮仓库 README 抓取超时，细节未证实 | 多模态截图／UI 元素／轨迹日志（具体版本须查论文或仓库） | 在同一个真实交互桌面执行时可能打断；评测 VM 可隔离。不能把 UIA 推定成完整无干扰输入 | Windows UI Automation + 视觉定位是研究路线，实际用哪种输入／捕获依版本 | UIA 覆盖率与不一致、应用焦点限制；研究基准不等于产品级直播 |
| [Cua Driver 官方](https://cua.ai/docs/cua-driver)／[平台限制](https://cua.ai/docs/cua-driver/concepts/platform-support) | **本机真实桌面**，可后台语义／窗口级动作；有些应用需前台 | agent 独立光标；工具截图／AX 树；[Cua Spaces](https://cua.ai/docs/spaces/guides/stream-a-desktop)另有窗口／屏幕 H.264/PNG 帧流 | 对已支持的后台动作不占用户鼠标键盘；官方明确“某些应用只在前台工作”；遮挡/最小化窗口的像素实时性不保证 | UIA/Win32 窗口消息、按目标精确绑定的浏览器 CDP；Cua Spaces 媒体 ticket + WS/QUIC | 安装驱动／权限，按应用回退；本机 Zotero 的旧帧见[既有测试](RESEARCH-BACKGROUND-CAPTURE.md)，不能由“后台能点”推断“后台有新帧” |
| [Cua Lume](https://cua.ai/docs/lume)／[Spaces](https://cua.ai/docs/spaces) | Lume 是 **Apple Silicon 上 macOS/Linux VM**；Spaces 可用用户自有电脑、VM／容器，不必是 Cua 托管云 | 独立桌面可看、接管、共享；[媒体协议](https://cua.ai/docs/spaces/guides/stream-a-desktop)提供实时帧 | 独立机器／VM 中运行时不碰主机前台；把用户原有本机窗口迁入并非自动 | Apple Virtualization.framework／guest 流媒体 | Lume 不支持本项目 Windows 宿主；VM 需内存、磁盘、应用安装和数据迁移 |
| [Browser Use Cloud：Live preview & recording](https://docs.browser-use.com/cloud/browser/live-preview) | 托管浏览器；开源本地模式则由调用者运行浏览器 | 官方有直播预览／录制 | 托管或 headless 不占本地前台；复用用户有头浏览器则另论 | 浏览器自动化和云会话；底层直播编码未证实 | 仅浏览器；云费用／账号会话迁移 |
| [Skyvern](https://www.skyvern.com/) | 官网同时给云浏览器 SDK 和自托管 Docker | 每次运行的解释、摘要和动作记录；直播画面机制未证实 | 独立浏览器／容器时不抢原桌面 | 视觉浏览器自动化、事件流和截图 | Docker／云资源和站点账号；非通用本机桌面 |
| [TRAE 官网](https://www.trae.ai/) | IDE 内编程工作区；具体 preview 是否独立浏览器未证实 | IDE 内嵌面板／工作日志是产品类型，**本轮未取得明确官方 preview 实现证据** | IDE 内视图可避免系统级桌面抢焦点，但会改变当前 IDE 工作区 | 编辑器／终端／应用内预览，底层机制未证实 | 只适用于 IDE 可承载的项目，不适用于任意现存 Zotero 窗口 |
| [Cline 文档入口](https://docs.cline.bot/cline-overview)／[Goose 项目](https://github.com/block/goose) | 主要是本地 IDE／桌面 agent，借浏览器工具或扩展执行；具体版本有差异 | 任务日志、步骤与截图；浏览器预览具体形态未证实 | 终端／编辑器操作会改用户项目；在独立浏览器可不占原桌面 | 工具调用、Playwright/CDP／扩展（逐产品版本未证实） | 适合开发流程，不是通用 WGC 窗口直播；GitHub 原始 README 本轮连接超时 |
| [UI-TARS Desktop](https://github.com/bytedance/UI-TARS-desktop)／[OmniParser](https://github.com/microsoft/OmniParser) | 前者为桌面 GUI agent 项目；后者是截图转 UI 元素解析器，**不是独立执行产品** | 屏幕截图与动作轨迹；持续视频未证实 | 若在用户真实桌面用坐标鼠标，通常会影响焦点／输入；不借隔离机制就不能保证零干扰 | 截图→视觉定位→动作；OmniParser 只感知，不负责隔离或更新旧帧 | 模型／视觉开销，安装与权限；仓库页面本轮超时，具体实现未证实 |
| [screenpipe 项目](https://github.com/mediar-ai/screenpipe) | 用户真实桌面的**观察／记录**，不是默认具备桌面操作的 agent | 本地屏幕录制／搜索；对 AI 回放有帮助 | 被动观察通常不抢输入；屏幕隐私与性能成本 | 屏幕／音频采集和索引，具体 Windows 后端／最小化目标能力未证实 | 不能把“记录当前屏幕”推断成能采到被遮挡、已停止合成的 Zotero |

**阅读表格的关键反例**：Cua 官方把“后台输入”和“桌面直播”作为不同能力；其 [Space 媒体协议](https://cua.ai/docs/spaces/guides/stream-a-desktop)含 `view_only`／`background_only`／`allow_activation` 约束。直播只是把已有帧传出来，不能保证本机某应用在被遮挡或最小化时仍持续绘制。

## 二、四种范式及适用边界

1. **独立执行环境 + 直播**：云浏览器、VM、另一台电脑内的 agent，以 WS/WebRTC/VNC 等媒体流给用户看并提供接管。最容易同时做到画面实时和原桌面零干扰，但需在隔离环境中重新打开应用、转移文件、账号、配置和许可证；**不能无损直播原本用户会话中的 Zotero 窗口**。Operator、Browser Use Cloud、Cua Spaces 属此类；不要猜测它们都用 VNC。
2. **真实本地桌面 + 最佳努力的窗口抓取／后台动作**：UIA 读元素，原生控件 Invoke、Win32 PostMessage 或准确绑定的浏览器 CDP 发动作；WGC／DWM 尝试取帧，浮窗展示。好处是直接操作现有 Zotero 库；局限是应用自己的后台绘制、最小化、UIPI 和信任输入门槛。**不可能从 UIA 文本保证视频像素新鲜**。Cua Driver 和本项目现有桌面路线属此类。
3. **应用内嵌受控视图**：IDE 预览、专用 Chromium WebView/无头浏览器。进程／渲染器可被应用自己管理、CDP screencast 能获得连续帧；适合网页和开发预览，不等同于嵌入任意 Windows 第三方窗口。当前插件浏览器部分已采用最合适的变体。
4. **结构化工具/API + 步骤证据**：DOM/AX 树、窗口标题、元素值、动作前后差分、带时间戳的截图与审计日志；在抓屏停帧时明确标“画面暂停／非实时”。很少成本且对桌面焦点最友好，但不能称视觉直播，不适合无法经结构树表达的画布／3D 应用。OmniParser 仅帮助解析截图，不能解决截图源停止更新。

## 三、Windows“本地隔离”专项判定

| 手段 | 真的提供独立输入和新画面吗？ | 能否不大改插件即处理“现有 Zotero + 零干扰 + 实时”？ | 判定依据 |
| --- | --- | --- | --- |
| Windows 任务视图“虚拟桌面” | 是窗口分组／工作区体验，**不是等价于独立登录 Session 或 VM**；是否可对非当前工作区稳定 WGC 窗口取帧依应用而异，未证实。不能仅靠“移去另一个工作区”保证后台 Gecko 新帧 | **否**。移动用户窗口已改变其工作状态，用户明确不接受；捕获效果须实测 | 区分 Win32 desktop object 与任务视图工作区；[Win32 Desktop](https://learn.microsoft.com/en-us/windows/win32/winstation/desktops)官方对前者说明同一 WinSta0 一次仅一输入 desktop；它不是任务视图 workspace API |
| Win32 `CreateDesktop` 的另一个 desktop object | 分开窗口／消息；但同一 WinSta0 只有一个 input desktop 可见和接收输入，切换会打断用户；在非激活 desktop 对 GPU 应用采集实时帧**未证实** | **否**。须新进程在特定 desktop 启动，不能无损转移已有 HWND；跨 desktop 消息受限，现有 CUA 工具按用户桌面目标窗口定位，须改代理与采集进程 | [Desktops](https://learn.microsoft.com/en-us/windows/win32/winstation/desktops)：“only one … active”；“window messages … only … same desktop”；[CreateDesktopW](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-createdesktopw) |
| 另一 RDP 登录 Session | **独立 WinSta0 与输入桌面**，在有持续图形渲染的会话内可通过远程显示直播；不是对现有桌面同进程的取景器。断连／锁屏后的绘制连续性与客户端并发许可须单独核 | **否**。另开登录会话、应用／文件／授权同步、远程控制与连接管理，且 Windows 客户端系统并发行为／许可不能假定允许双人同时交互 | [Remote Desktop Sessions](https://learn.microsoft.com/en-us/windows/win32/termserv/terminal-services-sessions) 每次登录独立 Session ID/WinSta0；不据此承诺客户端并发能力 |
| IddCx 虚拟显示器（Indirect Display Driver） | **可以新建可合成的显示输出**，不等于新键鼠/会话/安全桌面。若把另启动的 Zotero 放虚拟屏上且一直不最小化，可能持续取到帧，**本机未证实**；输入焦点仍共享，原有窗口必须移动 | **否，至少不是轻量功能**。需安装并维护 UMDF 驱动、签名／权限、监视器拓扑、移窗与恢复、采集器、坐标映射；触犯“不要动用户原窗口”前提。若作为明确 opt-in 的**独立新实例** PoC 才值得考虑 | [Microsoft IDD 概览](https://learn.microsoft.com/en-us/windows-hardware/drivers/display/indirect-display-driver-model-overview)明确 virtual monitors、驱动在 Session 0、接收 DirectX surface；**官方未承诺独立输入** |
| 本地完整 VM（Windows guest + 虚拟显示/VNC/RDP） | 是，前提是 guest 内持续渲染并通过 guest agent/远程显示连接 | **可实现新任务的零干扰直播，但不是轻改现有插件**，且不能直接操作用户已运行的 Zotero 实例 | VM／guest／许可证／库数据迁移是另一个产品级功能；[Cua Lume](https://cua.ai/docs/lume)只证明 Apple Silicon 上的 macOS/Linux 变体，不能把它当 Windows 现成方案 |

**特别澄清**：`CreateDesktop`、Windows 任务视图虚拟桌面、IddCx 虚拟显示器、RDP Session、虚拟机是五种不同层级的隔离，不能把“virtual desktop”字眼当作同一技术。虚拟显示器能解决“目标不在主显示器上”，却不会自动解决前台键盘竞争；RDP 独立 Session 能解决竞争，却不能自动接管原会话的 HWND。

## 四、对 DSH 画中画插件的建议

**当前可落地：三档可见性，绝不伪称全都实时。**

1. **浏览器档**：维持现有私有 headless Chromium + CDP screencast + loopback WebSocket 浮窗；这是无干扰直播的主路径，不再折腾主浏览器窗截图。
2. **第三方桌面档**：首选后台 UIA／窗口局部动作；浮窗以“动作时间线 + 前／后 UIA 状态差分 + 最近一次截图 + 截图新鲜度/来源/停帧提示”为主。时间戳须区分“采集时间”和“业务像素更新”：截图 SHA 不变但 UIA 值变化时，明确显示“窗口画面可能停更，文本状态已更新”。截图不能当动作成功验证；动作后独立读取 UIA／应用数据。只在用户主动允许且确有必要时切前台，并告知会打断工作。
3. **可选实验档**：先在用户同意的受控测试环境做 WGC/OBS **被遮挡但未最小化**的 Zotero 帧时间戳＋内容对照；若验证有新帧，才考虑本仓库 Host 侧私有采集 sidecar 与当前 WS 帧协议对接。不能对旧截图简单上定时器称“直播”。[既有研究](RESEARCH-BACKGROUND-CAPTURE.md)记载本机 PrintWindow 旧缓冲、重绘失败；WGC 连续效果本机尚未证实。若也停帧，停止“无干扰实时采原实例”的承诺，转为步骤日志／用户授权前台或新隔离实例。
4. **长期选配**：只为高价值、允许重开应用和数据同步的任务设计独立 VM／外部机器执行器。DSH Host／Client 插件负责会话显示、权限、接管、状态与帧转发；独立执行器负责系统级显示／输入隔离。宿主／渲染进程里的纯 JS 插件不能凭一个网页面板凭空提供 Windows guest、虚拟显示驱动或隔离 Session。部署前先明确 Windows 许可、磁盘内存和用户数据边界。

**为什么不推荐捷径**：远程云 VM 无法直接操作原会话的 Zotero；Cua Lume 不是 Windows VM；Windows 任务视图不能保证新合成内容；RDP 要重建 Session 和应用实例；IddCx 涉驱动安装且共享输入；`InvalidateRect`/`RedrawWindow` 已不能使该目标生成新业务画面。用户已明确反对调整现有窗口位置／大小／前后台来换可见性，所以不要把挪到第二屏、“短暂切前台”、缩小 DSH 或屏幕录制包装成零干扰。

## 五、证据缺口与核验次序

- 本轮 `web_search` 因搜索服务 API 401 不可用；若干厂商页面正文截断、GitHub 直链超时。因此 UFO、WindowsAgentArena、TRAE、Cline、Goose、UI-TARS、OmniParser、screenpipe 的直播具体形态和版本实现均须后续逐项查官方技术文档／源码，不将推测写成确定事实。对 Google、Manus 的 VM 类型或连续视频也保留“未证实”。
- [本项目既有后台采集调研](RESEARCH-BACKGROUND-CAPTURE.md)和[CUA 后台动作实测](RESEARCH-CUA-BACKGROUND.md)证明的是当前本机/版本现象，不可外推所有 Windows 应用；尤其“可后台点击”与“背景图像新鲜”完全不同。
- 技术验证优先级：① 同一 Zotero 窗口在可见但被遮挡、最小化、前台三态，比较 UIA 文本、WGC `SystemRelativeTime`、画面内容区域哈希；② 若 WGC 可靠，才评估最小 sidecar／WS；③ 若不可靠，转文本步骤视图，不做“每秒抓旧图”的虚假直播。所有需改变桌面状态的测试先征得用户同意。
