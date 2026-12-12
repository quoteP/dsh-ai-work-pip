# CUA 后台操作调研（2026-12-12）

调研对象：DSH 内置的 computer-use 提供者 `@deepseek-ai/dsh-experimental-computer-use-cua-driver-native`
（工具名前缀 `cua_driver_native__`），底层是 **cua-driver 0.28.0**（Rust SDK，在 DSH 宿主进程内运行）。

本文替换同名旧稿。旧稿里标「根因未证实」的三件事，本轮已用实测 + 二进制/会话日志证据钉死：

* 为什么 `get_window_state` 文本里没有 `element_token` / `snapshot_id`；
* 后台坐标点击对 Zotero 到底能不能生效；
* `bring_to_front` 之后怎么把前台还回去。

---

## 0. 五条结论（先看这个）

| # | 结论 | 证据等级 |
| --- | --- | --- |
| 1 | **驱动确实生成了 `snapshot_id` 和每个元素的 `element_token`，但只放在 MCP 的 `structuredContent` 里；模型能看到的 `content` 是驱动自己渲染的「`window_id=… pid=… elements=N` + tree_markdown」摘要。DSH 把 `content`（text+image）写进会话，模型侧拿不到 token。** | 已验证（二进制结构体 + 会话日志） |
| 2 | 因此 `element_index` 系列动作（click/right_click/double_click/press_key(element_index)/set_value）在本机**不可用**——不是参数没给对，是校验强制要 token，而 token 无法被模型读到。 | 已验证 |
| 3 | **后台坐标点击对 Zotero 是真能生效的**（窗口类 `MozillaWindowClass`，驱动不拒绝）。lead 会话里 `click({pid:15028,window_id:1182040,x:277,y:120})` 带 `delivery_mode:"background"`，结果 `✅ Posted click`，随后快照从 65 个元素变成 106 个元素（「新建条目」下拉被真的展开了）。 | 已验证（会话 seq 13992→13999） |
| 4 | 「必须 `bring_to_front`」是个误判：之所以觉得必须前台，是因为用了 **`scope:"desktop"` 的屏幕坐标点击**——那条路走 `SendInput`，需要目标在前台；改用 **`pid + window_id + x,y`（窗口局部坐标）** 就落 `PostMessage`，不抢前台。 | 已验证（seq 14071/14095 结果文本为 `Sent click via SendInput … (desktop scope)`） |
| 5 | 真要前台时的正确做法：优先**动作级** `delivery_mode:"foreground"`（驱动自己 activate→act→restore）；只有必须先解除最小化/对焦这类场景才用 `bring_to_front`，并把返回的 `previous_fg_hwnd` 记下来，事后 `list_windows` 找到同 hwnd 的 pid 再 `bring_to_front` 还原。 | 已验证（0x307ca ↔ 198602 已核对） |

一个容易踩的坑：**最小化窗口的后台坐标点击会「成功」返回但等于没点。** 实测 Zotero 被最小化（`IsIconic=true`，窗口矩形被 Windows 挪到 `(-25600,-25600)` 且只有 159×27）时，`click({x:8,y:8})` 仍返回 `✅ Posted click to pid 15028.`，不报错、不提示。

---

## 1. 环境与版本

| 项 | 值 | 来源 |
| --- | --- | --- |
| 驱动版本 | `cua-driver 0.28.0` on win32 | `cua_driver_native__health_report` |
| 能力自检 | `ax_capability: UIAutomation is reachable`；`screen_capture_capability: D3D11 / WGC reachable` | 同上 |
| 驱动二进制 | `D:\Program Files\DSH NEXT\resources\app.asar.unpacked\node_modules\@trycua\cua-driver-win32-x64-msvc\cua_driver_sdk.dll`（25,250,128 字节） | 磁盘 |
| 运行形态 | **在 DSH 宿主进程内**：进程列表里没有任何独立 cua 进程；`debug_window_info` 返回 `daemon_pid: 25840`，25840 就是 `DSH NEXT.exe` 之一 | `Get-Process` + `debug_window_info` |
| 提供者 | `@deepseek-ai/dsh-experimental-computer-use-cua-driver-native`，工具名 = `cua_driver_native__` + 上游名 | app.asar 内该包 README（偏移 146013475） |
| 目标窗口 | Zotero：`pid 15028`、`window_id 1182040`、`hwnd 0x120958`、类 `MozillaWindowClass`、非 XAML（`xaml_routing_recommended: false`） | `debug_window_info` / `list_windows` |

> 注意：Zotero 不是 Electron，是 Firefox/XUL 系（Gecko），窗口类 `MozillaWindowClass`。网上把 Zotero 当 Electron 会推错结论。

---

## 2. 问题一：为什么 `get_window_state` 不返回 `element_token` / `snapshot_id`？

### 2.1 结论

**不是版本问题、不是参数问题、不是 UIA 后端限制。** 驱动 0.28.0 的返回值里**有**这两个字段；它们只出现在 MCP 的 `structuredContent`，而模型看到的是驱动渲染的 `content` 文本（`window_id=… pid=… elements=N` + `tree_markdown`）。DSH 的会话只记录 `content` 的 text/image 块，`structuredContent` 不进模型上下文，所以 agent 永远读不到 token。

### 2.2 证据链（四段，互相独立）

**(a) 驱动的返回结构体里明确含这两个字段。** 从 `cua_driver_sdk.dll` 的可打印字符串里能读到 serde 的结构体字段表：

```
@16737608: element_index role depth element_token label value value_description
           enabled selected in_web_content actions parent_index frame min max
           struct WindowElement with 15 elements
@16737784: snapshot_id window_title tree_markdown elements element_count total_element_count
           returned_element_count filtered_element_count elements_complete degraded degraded_reason
           truncated truncation_reasons screenshot_width screenshot_height screenshot_scale
           screenshot_mime_type screenshot_file_path screenshot_frame_valid window_bounds
           struct WindowStateOutput with 23 elements
```

**(b) 模型看到的文本是驱动自己渲染的摘要，不是结构化数据。** 同一 DLL 里有格式串 `window_id=.. pid=.. elements=..`（偏移 17002416/17002436），并紧邻 `tree_markdown`、`element_count`、`returned_element_count` 等字段名——说明「一行摘要 + 缩进树」由驱动生成，放进 MCP `content`。

**(c) 那两串文本与校验都在驱动里，不在 DSH 里。** 对整个 `app.asar`（349 MB）做字节级扫描：`bare element_index` 命中 **0 次**、`tree_markdown` 命中 **0 次**；而 `element_token` 只在文档字符串里出现。也就是说 DSH 既没生成这段文本，也没做这个校验。

**(d) 会话日志里工具结果只有 text + image 两部分。** 解压 lead 的会话（多帧 zstd，需逐帧解）后看 `tool/result` 事件：

```json
{
  "type": "tool/result", "seq": 13975,
  "data": { "message": { "role": "tool",
    "content": [
      { "type": "text",  "text": "window_id=1182040 pid=15028 elements=65\n\n- [0] Window \"最近阅读 - Zotero\" …" },
      { "type": "image", "attachment": "…" }
    ], "isError": false } }
}
```

没有 `structuredContent` 字段。`get_window_state` 换成 `snapshot_format:"semantic_v2"` 复测，文本形态不变（仍是摘要 + 树），也印证这一点。

### 2.3 元素级校验的完整规则（驱动原文）

DLL 偏移 18142167 附近是一组元素定位相关的错误码/文案：

```
snapshot_id requires element_index.        → element_index_required
bare element_index is not accepted; pass element_token, or snapshot_id together with element_index.
                                           → snapshot_id_required
snapshot belongs to window_id .., not ..   → conflicting_element_target
element_token conflicts with element_index, snapshot_id, or window_id.
```

即：要么 `element_token` 单独给；要么 `snapshot_id + element_index (+ window_id)`。两者都必须来自一次真实快照。

**当前 DSH 版本下这条链路是断的**：token 在 `structuredContent` 里，模型拿不到 → 元素级动作不可用。这是 DSH 侧的结果投影问题（工具的 `content` 摘要丢掉了句柄），不是驱动缺陷。

> 如果以后 DSH 把 `structuredContent` 也投影给模型（或加一个返回原始 JSON 的开关），元素级后台点击立刻可用，不用改驱动。

---

## 3. 问题二：能否不激活窗口就点按 UIA 元素？

### 3.1 需要元素句柄的那条路：现在走不通

| 工具 | 是否可用 | 原因 |
| --- | --- | --- |
| `click` / `right_click` / `double_click`（`element_index`） | ❌ | 必须有 `element_token` 或 `snapshot_id` |
| `press_key`（`element_index` 聚焦） | ❌ | 同上 |
| `hotkey`（`element_index`） | ❌ | 同上 |
| `set_value` | ❌ | 驱动文案：`set_value Missing required integer fields pid, window_id, and element_index.`——本来就是元素级 |
| `scroll`（`element_index`） | ⚠️ | 该参数在 Windows 上**是 no-op**（schema 明说「Accepted for parity; currently no-op on Windows」），本来也不需要 |

驱动内部的后台元素点击确实是走 UIA `InvokePattern`（DLL 字符串：`(element does not support InvokePattern: `、`InvokePattern.Invoke failed: `、`cast to IUIAutomationInvokePattern failed: `）——机制存在，但入口被 token 卡死。

### 3.2 不需要元素句柄的路（可用）

| 工具 | 后台可用性 | 备注 |
| --- | --- | --- |
| `click({pid, window_id, x, y})` | ✅ 实测 | 默认 `background` → `PostMessage(WM_LBUTTONDOWN/UP)` 给该点下最深子窗口 |
| `type_text({pid, window_id, x, y, text})` | ✅ 契约支持 | 先按像素点聚焦，再输入；**XAML/UWP 目标必须用 element_index**，所以对 Zotero/传统 Win32 才适用 |
| `press_key({pid, key})` | ✅ 实测 | 结果文案：`📨 Sent escape to pid 15028 via PostMessage (not verified)` |
| `hotkey({pid, keys})` | ⚠️ 有代价 | 现代 XAML 走 UIA 加速键；**传统 Win32 带修饰键时走 SendInput + 短暂 SetForegroundWindow**，会闪前台 |
| `scroll({pid, direction})` | ✅ | 走 WM_VSCROLL/WM_HSCROLL |
| `invoke_menu({pid, window_id, path})` | ✅ 但对 Zotero ❌ | 只解析**原生**应用菜单；实测 Zotero 返回 `menu path segment 0 was not found`（XUL 自绘菜单栏不是 Win32 HMENU） |

所以对 Zotero 这类应用，**唯一实用的后台路线是「像素坐标」**：拿截图 → 选窗口局部坐标 → 后台 PostMessage。

---

## 4. 问题三：坐标点击对 Zotero（Gecko/XUL）可行吗？

### 4.1 可行，且已实测生效

两处独立证据：

1. **lead 会话 seq 13992 → 13999**：`click({pid:15028, window_id:1182040, x:277, y:120, delivery_mode:"background"})`
   → 结果 `✅ Posted click to pid 15028.`
   → 紧接着 `get_window_state` 从 `elements=65` 变成 `elements=106`，树里多出「报纸文章 / 期刊文章 / 图书 / 图书章节 / 文档…」——「新建条目」下拉菜单被**真的展开**了。
2. **本轮实测**：`click({pid:15028, window_id:1182040, x:8, y:8})`（当时窗口已最小化）→ 也返回 `✅ Posted click to pid 15028.`，随后快照仍是 65 元素、菜单未开、标题未变——**点击被接受但对最小化窗口无效**（见 4.3 陷阱）。

### 4.2 后台被拒的情形长什么样

驱动按「窗口类 × 事件种类」做策略，事件种类是：`mouse_click / mouse_move / mouse_scroll / keystroke / key_combo / text_input`；拒绝原因枚举：`background_unavailable / background_uipi_blocked / background_occluded / higher-integrity / occluded / target_minimized / target_unavailable`（DLL 偏移 16863502、16858795）。

lead 会话 seq 8917 的真实报错（对象是 `Chrome_WidgetWin_1`，即 Chromium/Electron）：

```
Background delivery is not available for target window class 'Chrome_WidgetWin_1' on this event kind (key_combo).
Retry this action with delivery_mode:"foreground"; Cua Driver will activate the target for the action
and restore the previous foreground afterward.
```

另有：`background input is dropped by this surface; retry this action with delivery_mode:"foreground".`
和 `background input could not be delivered by the coordinate actuator; retry this action with delivery_mode:"foreground".`

推论（**未证实**）：Chromium/Electron 的 `mouse_click` 大概率同样被拒或丢事件（驱动把这类 surface 标为会丢 posted 消息）；但 Zotero 的 `MozillaWindowClass` **不在拒绝表里**，实测放行。

### 4.3 两个必须知道的陷阱

1. **最小化窗口 = 静默无效。** 用 P/Invoke 复查：Zotero `IsIconic=true`，`GetWindowRect = (-25600,-25600)-(-25441,-25573)`（Windows 给最小化窗口的占位矩形，159×27）。此时窗口局部坐标 `(8,8)` 早就跑出真实客户区，驱动仍照发 PostMessage 并报成功。**截图在此状态下也不可用**（驱动文案：`cannot capture minimized window 0x…: it has no rendered content. Call bring_to_front with this window_id to restore it first.`）。但 `get_window_state` 的 UIA 树**照样能拿**（本轮对最小化 Zotero 连做三次快照都正常）——纯读取不需要前台。
2. **坐标是「窗口局部像素」，不是屏幕坐标。** 同一工具的 `x/y` 和它返回的截图同一坐标系（源点 = 截图左上角）。旁证：`(277,120)` 窗口局部点击能命中「新建条目」，而 lead 随后用 `scope:"desktop"` 点的屏幕坐标是 `(1307,367)`，两者差 `(1030,247)`，可反推当时 Zotero 窗口原点就在 `(1030,247)` 附近（窗口现已最小化，无法复测，标**未证实**）。
   → 实操上不要自己算屏幕坐标，**直接用同一次 `get_window_state` 截图里的像素**最稳；也不要混用 `scope:"desktop"`。

### 4.4 `scope:"desktop"` 与 `pid + window_id` 的区别（这就是「必须抢前台」的来源）

| 写法 | 投递方式 | 结果文本 | 是否抢前台 |
| --- | --- | --- | --- |
| `click({pid, window_id, x, y})` | PostMessage 到子窗口 | `✅ Posted click to pid 15028.` | 否 |
| `click({scope:"desktop", x, y})` | SendInput（真实鼠标事件） | `✅ Sent click via SendInput at screen (1307,367) on HWND 0x120958 (desktop scope).` | **是**（必须在前台才点得中） |

---

## 5. 问题四：必须前台时，怎么把原前台还回去？

### 5.1 首选：根本不用 `bring_to_front`

对单个动作直接给 `delivery_mode:"foreground"`。驱动会做 **activate → act → restore** 三步（DLL 原文）：

> `Retry this action with delivery_mode:"foreground"; Cua Driver will activate the target for the action and restore the previous foreground afterward.`
> `For an ordinary background_unavailable response, retry only the refused action with delivery_mode:"foreground"; the input tool performs its own activate, act, and restore sequence.`

这比「先 `bring_to_front` 常驻前台、做一堆事、最后再还原」侵入小得多：窗口只在动作那一瞬在前台。

### 5.2 必须显式 `bring_to_front` 时（例如窗口已最小化，要先还原才能截图/定位）

```text
1) list_windows()                       → 记下目标 pid / window_id（顺带看是否 [off-screen]）
2) bring_to_front({pid, window_id})     → 结构化返回 {previous_fg_hwnd, now_fg_hwnd}
                                          文本形如：bring_to_front: pid 15028 hwnd 0x120958 is now foreground (was 0x307ca).
                                          ⇒ 记住 previous_fg_hwnd = 0x307ca
3) 干活（get_window_state / click / type_text …）
4) list_windows()                       → 找 window_id == previous_fg_hwnd(十进制) 的那一项，拿到它的 pid
5) bring_to_front({pid: 原pid, window_id: previous_fg_hwnd})   → 还原
```

**HWND 映射已验证**：`0x307ca = 198602`，`list_windows` 里正好是 `DSH NEXT.exe (pid 29800) "DeepSeek Harness" [window_id: 198602]`；再用 P/Invoke `GetForegroundWindow()` 复查也返回 `198602`。也就是说 **`window_id` 就是十进制 HWND**，可以直接和 `previous_fg_hwnd` 比对。

`bring_to_front` 的失败模式（DLL 文案，需要判断，不要当成成功）：

```
foreground_unavailable
bring_to_front: exact target hwnd 0x.. was raised in z-order, but Windows kept foreground on hwnd 0x..
               ; foreground activation failed
bring_to_front could neither focus nor raise target 0x.. (current foreground 0x..)
```

> 还原前建议先 `list_windows` + 上面那条失败文案自检：如果这期间**用户自己**切过窗口（当前前台既不是我们，也不是记录的原窗口），就**放弃还原**，别把用户正在用的窗口顶掉。

---

## 6. 问题五：操作桌面应用的规范流程（可直接照做）

### 6.1 只读阶段（永远先做，零干扰）

```text
1. list_windows()                      # 找 pid / window_id / 标题；看 [off-screen]
   （可选）debug_window_info({pid})     # 看窗口类名、是否 XAML、当前 focused_element
2. get_window_state({pid, window_id, include_screenshot: true})   # 树 + 截图，不激活窗口
3. 用树确认控件存在（label / id / actions），用截图估窗口局部像素
```

要点：
* 最小化窗口也能拿 UIA 树（只是没截图）——**能用只读回答的问题就别点**。
* 每次新的 `get_window_state` 都会作废旧句柄（如果将来能用 token，也一样）。

### 6.2 写操作阶段（默认后台）

```text
4. click({pid, window_id, x, y})                       # 默认就是 background；不要加 scope:"desktop"
5. 看结果文本：Posted click ≠ 生效
6. get_window_state({pid, window_id, include_screenshot:false})   # 必须复核：元素数/标题/值/树形变化
7. 需要输入文本：type_text({pid, window_id, x, y, text})   # 像素点聚焦后输入；XAML 目标不适用
   需要快捷键：press_key({pid, window_id, key})           # PostMessage，不抢前台
   ⚠️ hotkey 在传统 Win32 上可能走 SendInput 短暂抢前台，能不用就不用
8. 菜单类操作：仅当目标是原生菜单（Win32/UIA MenuBar）才用 invoke_menu；Zotero 这种自绘菜单栏不行
```

### 6.3 升级阶段（确有后台不可用时）

```text
9.  出现 background_unavailable / "background input is dropped by this surface" /
    复核无变化  →  把**同一个动作**加 delivery_mode:"foreground" 重发一次
10. 仍不成 且需要长时间占据前台  →  bring_to_front，记 previous_fg_hwnd，见 §5.2 的还原序列
11. 任何情况下：动作后都以「新快照 / verify_state」为准，不信 "Posted/✅" 本身
```

### 6.4 红旗清单

* 目标窗口 `IsIconic = true`（或被 `list_windows` 标 `[off-screen]`）：坐标点击**必然无效**，要么先 `bring_to_front` 还原（会抢前台，先跟用户说），要么只用 `press_key` / `type_text`（pid 形式）这类不依赖坐标的通道。
* 目标窗口类是 `Chrome_WidgetWin_1` / Electron / Chromium：别指望后台鼠标键盘，直接按「要不要打扰用户」决策；`key_combo` 已确认被拒。
* 目标以管理员权限运行（UIPI 更高完整性）：后台投递会被 `background_uipi_blocked` 挡掉。
* 会话报 `this session has ended; call start_session explicitly to reuse its label`：同名 `start_session` 可复活该 label（本轮多次遇到，不影响语义）。

---

## 7. 未证实 / 待补实验

1. **窗口局部坐标的精确原点**：是客户区左上角还是含边框，未复测（窗口已最小化）。实操上「用同一次返回的截图取像素」可绕开该问题。
2. **Chromium 类窗口的 `mouse_click` 后台行为**：只观察到 `key_combo` 被拒，鼠标类未实测（不愿在用户正在用的 Edge/微信上试）。
3. **Zotero 非最小化状态下的 `keystroke` / `text_input` 后台是否被拒**：只在最小化时试过 `press_key(escape)`，结果文案是 `not verified`，无法判定落地。
4. **`set_window_frame` 能否在不激活的前提下解除最小化**：未试（写入型工具，且可能带动前台）。
5. **原前台还原的可靠性**：`bring_to_front` 有 `foreground activation failed` 路径，Windows 前台锁在本机是否会被触发未复测。
6. **token 的具体生命周期规则**（「新快照使旧 token 失效」的窗口范围），当前拿不到 token，无法验证。

---

## 8. 复现方法（想自己复核时用）

**A. 从驱动 DLL 里看字段表 / 错误文案**

```js
// node dump-strings.cjs
const fs = require('fs');
const p = 'D:\\Program Files\\DSH NEXT\\resources\\app.asar.unpacked\\node_modules\\@trycua\\cua-driver-win32-x64-msvc\\cua_driver_sdk.dll';
const s = fs.readFileSync(p).toString('latin1');
for (const needle of ['struct WindowElement', 'struct WindowStateOutput', 'bare element_index', 'delivery_mode']) {
  const i = s.indexOf(needle);
  console.log('===', needle, i, '===');
  console.log(s.slice(Math.max(0, i - 800), i + 800).replace(/[^\x20-\x7e]/g, '.'));
}
```

**B. 证明 DSH 侧没有这些字符串**（对 349 MB 的 asar 做字节扫描，用 latin1 保证 1 字节 = 1 字符，别用 UTF-8 否则偏移会错）：

```js
const s = fs.readFileSync('D:\\Program Files\\DSH NEXT\\resources\\app.asar').toString('latin1');
console.log(s.indexOf('bare element_index'), s.indexOf('tree_markdown')); // 两个 -1
```

**C. 看会话里工具结果的真实形态**（`~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd` 是**多帧拼接**的 zstd，`zstdDecompressSync` 只解第一帧，必须按 magic `28 B5 2F FD` 切帧逐段解）：

```js
const offs = []; let i = 0;
while ((i = buf.indexOf(Buffer.from([0x28,0xB5,0x2F,0xFD]), i)) !== -1) { offs.push(i); i += 4; }
// 逐段 zstdDecompressSync(buf.subarray(offs[k], offs[k+1]))，失败就把终点往后挪一帧
```

然后 grep `tool/result` 事件，看 `data.message.content` 是否有 `structuredContent`。

**D. 复核窗口的真实状态**（判断「最小化陷阱」）

```powershell
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$r = New-Object W+RECT; [void][W]::GetWindowRect([IntPtr]1182040, [ref]$r)
"iconic=$([W]::IsIconic([IntPtr]1182040)) rect=$($r.Left),$($r.Top)-$($r.Right),$($r.Bottom) fg=$([W]::GetForegroundWindow().ToInt64())"
```

Zotero 最小化时应看到 `iconic=True`、矩形在 `-25600,-25600`；把它和 `list_windows` 的 `[off-screen]` 标记对齐。

---

## 9. 对插件的直接结论

* 想让 Agent 后台驱动 Zotero：**用窗口局部坐标 + `pid/window_id`**，不要 `scope:"desktop"`，不要 `bring_to_front`。
* 想用元素级点击（更稳、不怕窗口移动）：**必须让 DSH 把 `structuredContent` 暴露出来**（或提供原始 JSON 视图）。这件事只能改 DSH 侧/提上游 issue，本仓库（`dsh-ai-work-pip`）改不了，也不该改。
* 浮窗要展示「Agent 正在点的东西」：一次 `get_window_state(include_screenshot:true)` 就同时给出截图和 UIA 树，且不抢前台；截图在窗口最小化时不可用（这是浮窗「没画面」的一种合理解释）。
