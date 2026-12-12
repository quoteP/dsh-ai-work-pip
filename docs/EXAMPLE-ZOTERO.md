# 示例：不切屏操作 Zotero（CUA 后台路径）

日期：2026-12-12。目标：Agent 操作桌面应用时**不抢用户前台**，同时让画中画浮窗尽量跟上。

## 结论先说

| 目标 | 结果 |
| --- | --- |
| 不抢前台、不切屏 | ✅ 全程 PostMessage，用户前台始终是 DSH |
| 操作确实生效 | ✅ 条目创建 + 标题写入（UIA 树验证） |
| 浮窗实时同步画面 | ✅ **可以**，但有一个前提：目标窗口**在屏幕上可见**（被完全遮挡时不行） |

### 同步画面的真正条件（2026-12-12 10:xx 实测）

驱动的截图后端不止 `PrintWindow`：`cua_driver_sdk.dll` 里有 `wgc.rs`、`IGraphicsCaptureItemInterop::CreateForWindow`、`Direct3D11CaptureFramePool::CreateFreeThreaded`、`GraphicsCaptureSession::StartCapture`，WGC 拿不到帧（1500ms 超时）才回退 `PrintWindow`/BitBlt。

WGC 抓的是 **DWM 合成表面**，而 DWM 只对**屏幕上可见**的窗口做合成。所以：

| Zotero 状态 | 截图内容 |
| --- | --- |
| 被 DSH 完全遮挡（最大化） | ❌ 旧缓冲（回退 BitBlt） |
| 最小化 | ❌ 直接报 `cannot capture minimized window` |
| **可见但不在前台** | ✅ **实时**（实测条目、标题全部画出） |

实测做法：DSH 缩到左侧 1100×780，Zotero 放右侧 1120,60（780×700），前台始终是 DSH。此时 `get_window_state(include_screenshot:true)` 返回 778×698 的实时画面，画中画浮窗同步显示「整机快照 · cua_driver_native__get_window_state · 09:38:50」，画面里能看到刚写入的标题。截图见 `docs/media/pip-zotero.png`。

**强制重绘无效**：`InvalidateRect` + `UpdateWindow` + `RedrawWindow(RDW_UPDATENOW|RDW_ALLCHILDREN)` 全部返回 True，截图仍停在旧内容——Gecko 虚拟列表在完全遮挡时不渲染，重绘消息只重画了外壳。

## 可复现的操作序列

```text
1. list_windows()                                  # 确认窗口不是 [off-screen]
   ⚠️ 最小化（IsIconic=true）时坐标点击会返回成功但等于没点

2. get_window_state({pid, window_id, include_screenshot:true})
   # 只读，不激活窗口；同时给出窗口局部坐标的参考截图

3. click({pid, window_id, x:277, y:120})
   # 窗口局部坐标 → PostMessage，不抢前台
   # 绝对不要用 scope:"desktop"（SendInput，必须前台）

4. get_window_state(...)                           # 复核：元素数从 116 → 233 才说明菜单展开

5. press_key({pid, window_id, key:"down"}) ×2 → {key:"return"}
   # 菜单里选「图书 / 期刊文章」

6. click({pid, window_id, x:1045, y:225})          # 点标题输入框
   type_text({pid, window_id, x:1045, y:225, text:"..."})
   # 返回 "could not read the focused field back" 是正常的：后台输入没法回读，
   # 必须用 UIA 文本树复核 value 是否真的写进去了

7. get_window_state({query:"<刚输入的文本>"})      # 复核
```

## 实测记录（2026-12-12 09:33）

- 窗口：`zotero.exe`，`MozillaWindowClass`（Gecko/XUL，不是 Electron）
- 步骤 3 后：元素数 116 → 233，`条目类型 = 期刊文章` 出现
- 步骤 6 后：`[159] Edit "标题" [value="Zotero 后台操作示例：DSH 画中画全程无切屏"]`
- 全程 `foreground` 始终是 DSH 主窗口（`0x50930`）

## 为什么浮窗跟不上

`get_window_state` 的截图走 `PrintWindow`（GDI）。Gecko 窗口在**非活动**状态下不重绘，所以：

- 创建条目、填完标题后，截图内容仍是操作前的画面；
- 把窗口挪到屏幕另一处（`set_window_frame`）后截图会"变一张"，但仍是旧缓冲；
- 只有把窗口真正激活（前台）才会重绘，而那正是要避免的切屏。

`get_desktop_state`（屏幕 BitBlt）能拍到真实内容，但只拍屏幕上看得见的部分——DSH 最大化时 Zotero 完全被遮挡，同样拍不到。

## 三种可选方案

| 方案 | 效果 | 代价 |
| --- | --- | --- |
| **A. 窗口并排**（推荐）：目标窗口占屏幕一侧，DSH 不最大化 | ✅ 浮窗**实时**同步，操作全程后台 | 目标占一块屏幕区域 |
| **B. 阶段快照**：每阶段激活 0.3 秒截图后还原 | 每阶段一张真实快照 | 约 1–2 次可见闪烁 |
| **C. 完全遮挡** | 操作无感、完全看不见目标 | 浮窗停在旧画面，只有 UIA 文本实时 |

**先决条件：目标窗口在屏幕上可见**，否则任何截图 API 都只能拿到旧缓冲（见上）。

## 附：最小化窗口的恢复

最小化时 `set_window_frame` 直接拒绝：

```
set_window_frame: window_id 1182040 is minimized; restore it with bring_to_front before setting its frame
```

唯一路径是 `bring_to_front` → 记录返回的 `previous_fg_hwnd` → 操作结束后用 `list_windows` 找到该 HWND 的 pid 再 `bring_to_front` 还原。这一步**无法做到完全无感**（窗口会短暂出现在前台）。
