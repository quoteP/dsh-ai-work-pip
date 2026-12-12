# 桌面画面同步：五份调研的合并结论

日期：2026-12-12。来源：`RESEARCH-COMPETITORS.md`、`RESEARCH-OSS-AGENTS.md`、`RESEARCH-VIRTUAL-DISPLAY.md`、`RESEARCH-BACKGROUND-CAPTURE.md`、`RESEARCH-CUA-BACKGROUND.md`。

## 一句话结论

**「操作宿主机上的第三方应用」+「实时画面」+「零干扰」三者不可同时满足。** 能做到前两者的，都把操作搬进了独立环境（VM / 云桌面 / 内嵌视图）；留在宿主机的，只能退到结构化语义（UIA 文本）。

## 范式对比

| 范式 | 代表 | 零干扰 | 实时画面 | 能接管用户现有应用 | 关键机制 |
| --- | --- | --- | --- | --- | --- |
| 云端 / 独立 VM + 直播 | Manus、Cua Spaces、WindowsAgentArena | ✅ | ✅ | ❌ | QMP screendump、VNC framebuffer |
| 虚拟显示器（Xvfb / IDD） | Anthropic Computer Use | ✅ | ✅ | ✅（窗口移过去） | Xvfb、IddCx |
| 应用内嵌视图 | TRAE | ✅ | ✅ | ❌（只限自家 UI） | CDP、内嵌终端/文件面板 |
| 宿主真实桌面 + 截屏 | UFO、screenpipe、本插件 | ❌ | 需可见 | ✅ | PrintWindow / WGC |

## 四个 Windows 机制的事实

| 机制 | 结论 |
| --- | --- |
| Windows 虚拟桌面（任务视图） | ❌ 无效。[WinSta0 只有一个 input desktop](https://learn.microsoft.com/en-us/windows/win32/winstation/desktops)，切走后不合成 |
| RDP 独立会话 | ✅ 可隔离（[每 Session 独立 WinSta0](https://learn.microsoft.com/en-us/windows/win32/termserv/terminal-services-sessions)），但需开远程会话，代价大 |
| IddCx 虚拟显示驱动 | ✅ 唯一能**动态造屏**的（驱动层报告显示器到达/离开）；`SetDisplayConfig` 只能配置已有路径 |
| WGC / DWM | 只对**屏幕上可见**的窗口合成。遮挡 → 无帧；最小化 → 直接不可采 |

## 我们驱动的特殊缺陷

Cua 的 `platform-windows/src/capture.rs:527-548` 在窗口被遮挡时**主动拒绝** BitBlt，宁可报"采不到"。

我们的驱动则回退 BitBlt，**返回旧缓冲**——浮窗看起来在直播，其实画面早停。这是"诚实性"问题，不是能力问题。

## 最终选型

| 档 | 方案 | 干扰 | 画面 | 结论 |
| --- | --- | --- | --- | --- |
| A | 浏览器 CDP screencast（已有） | 零 | 实时 | ✅ 保持 |
| B | 桌面 UIA 语义 + 旧帧显式标记 | 零 | 真帧才显示，否则标"已停" | ✅ **下一步做** |
| C | 虚拟显示器 + WGC | 零 | 实时 | ⏸ 需用户授权一次 PoC（改显示配置） |
| D | RDP 独立会话 / 云 VM | 零 | 实时 | ❌ 成本不匹配 |
| E | 宿主现有应用 + 零干扰 + 实时 | — | — | ❌ 物理不可行 |

## B 的设计要点

1. 桌面截图超过 30 秒未更新 → 画面变暗 + 角标「画面停在 HH:MM:SS」；
2. 角标副行显示「最后一步：<工具名 + 摘要>」，数据取自会话里的 CUA 工具调用，不依赖截屏；
3. 只有"截图确实比上一步晚"才当实时画面，旧图永远带停帧标记；
4. 只改 `lib/client.js`，不动系统、不动窗口。

## C 的 PoC 前提（未执行）

1. 核验本机已安装的 `GameViewer Virtual Display Adapter`（`ROOT\DISPLAY\0000`，状态 OK，`oem295.inf`）能否启用虚拟屏；
2. 需改一次显示拓扑（可能黑闪、任务栏重排），必须用户授权；
3. 验证目标：Zotero 在虚拟屏上时，`get_window_state` 是否返回**真新帧**（而非旧缓冲）；
4. 无论成败，立刻移除虚拟屏并还原拓扑。

## 仍待证实

- Zotero（Gecko）在虚拟屏上是否正常重绘；
- CUA 驱动在虚拟屏上是否走 WGC 而非 BitBlt；
- GameViewer 虚拟适配器是否有公开控制接口。
