# CUA 截图为何未进入画中画：安装版源码调查

> 只读调查，未修改插件逻辑或 DSH。调查版本：安装包 `@deepseek-ai/dsh-experimental-computer-use-cua-driver-native@0.2.3-alpha.4`；未取得 Zotero 那次调用的原始 Session `tool/result` 事件，以下区分源码确定的行为和运行态待核验事项。

## 结论

1. CUA 原生 provider 并非直接向聊天窗口推送帧：它把驱动返回的 MCP JSON 交给 `createMcpToolDefinition`。该适配器在图像准入成功时将图片保存为持久附件，在工具结果中投影 `ContentBlock { type: 'image', attachment: ImageAttachmentRef }`；`tool/result` 而非 `tool/call` 才承载图像。原始 `result.value.content` 也含 MCP 图像块和 `attachment` 引用，可能同时含大段 base64；不要把它当作浏览器 URL。
2. Client 的 Chat `ToolResultNode.content` 和 `ToolChatData.root` 可承载上述数组；现有 `PcSourceSeat` 的 `root.content` 路径在一个**已结算的工具结果节点**上有理论可行性。但 Zotero 那次结果的实际 store 内容未读取，不能断言它已在该 Chat store 里；模型界面显示 `Image sha256:...` 只能证明某个投影/附件呈现成功，不证明浮窗选择器能够扫到它。
3. `__pipSnapshot.length=64` 只是所发布的 **URL 的字符串长度**，并非文件大小、attachment id 或路径。`uiConversation.imageUrl` 使用 Session 附件读取并生成 `blob:` URL（在无 `URL.createObjectURL` 时退回 `data:` URL）；正常情况下可以给 `<img src>` 渲染，必须保持同一页面及 Session binding 有效。64 字符高度符合 blob URL 但未实测实际 URL 前缀，故具体类型未证实。
4. `computerUse` 仅为独占 provider 注册（`register(name)`），不是桌面画面帧流；Client 的已发现 Service 清单不含 `attachments` 或 `computerUse`。Host `attachments` 可保存/读取二进制，但并不会自动订阅驱动截图。当前 Chat Store 公开契约提供 `nodes.values()` / `nodes.get(key)`，不保证 `nodes.byKey`；现有实现依赖内部字段，升级脆弱。

## 源码证据（均为安装版而非网络资料）

- `D:\Program Files\DSH NEXT\resources\app.asar\node_modules\@deepseek-ai\dsh-experimental-computer-use-cua-driver-native\src\index.ts:107-128`：每个 `cua_driver_native__*` 工具通过 `createMcpToolDefinition(inner, { call(...) { return JSON.parse(result.rawJson) } })` 注册。该包 `package.json:2-4` 为上述版本。
- `...\@deepseek-ai\dsh-mcp-client\src\tools.ts:431-451`：定义包含 `projectContent`，返回暂存的富内容投影；`:454-470`：默认 `output.render` **仅文本**，故不能只读 `output.render` 判断图像是否存在；`:506-523`：遇 image 后准备投影与 attachment，并把附件引用写入规范值；`:562-581`：附件准入需 Host attachment service 和当前模型明确支持图像输入；`:626-653`：成功保存时投影 `{ type: 'image', attachment: ref }`，失败则文本诊断并保留原始值（但没有持久图片引用）。
- `...\@deepseek-ai\dsh-client-ui-conversation\src\client\contract\records.ts:162-185`：`ToolResultNode` 有 `name`, `seq`, `content: readonly ContentBlock[]`, `subCalls`。`...\@deepseek-ai\dsh-client-ui-chat\src\client\contract\chat-nodes.ts:53-56,128-138`：Chat 工具行 `data.root` 为 `ToolCallBlock`，结算时是 `tool-result`。
- `...\@deepseek-ai\dsh-client-ui-chat\src\client\contract\snapshot.ts:32-55`：`ChatNodeStore` 对外提供 `get`, `source`, `values`，没有 `byKey` 契约；`:110-118`：`ChatSnapshot` 有 `order`, `nodes`, `locations` 等。
- 本插件 `lib/client.js:991-1024`：选择器扫描 `store.nodes.byKey` 且只选 `root.content` 中 `type === 'image'`；`:1026-1073`：用选中的 key 再读节点，调用 `props.imageUrl` 并发布；`:970-974`：`__pipSnapshot.length = next.src.length`；`:3337-3357`：`imageUrl` 委托 `ctx.get('uiConversation').imageUrl`，Seat 注入 `conversation.input.left`。
- `...\@deepseek-ai\dsh-client-ui-conversation\src\client\conversation\assembly.ts:412-421`：`imageUrl(sessionId, ref)` 返回缓存后的浏览器 URL。`...\conversation\historical-images.ts:36-52,103-124`：按 attachmentId 缓存，`binding.session.readAttachment()` 后生成 `URL.createObjectURL(new Blob(...))` 或 `data:` URL；`:153-180`：Session binding 释放时撤销 URL。
- `C:\Users\admin\.dsh\profiles\desktop\cordis.patch.yml:4`：开启 `computer-use-cua-driver-native`。Host Runtime Inspect 列出 `computerUse.register(name)`，`attachments.saveImages/readImage`；Client Service 目录没有同名 Service，因而不能在 Client 直接调用 Host 附件服务。

## 最小落地方案（现有结构）

**目标若是“Agent 每次取的桌面截图可显示”**：修改 `lib/client.js` 的 `selectLatestToolImage`，用公开 `store.nodes.values()` 枚举 Chat 节点（或 `store.order` 加 `store.nodes.get(key)`），筛 `node.kind === 'tool'`、`node.data.root.kind === 'tool-result'`、`root.name.startsWith('cua_driver_native__')`（若同时保留 read_image 则扩展筛选），从 `root.content` 找 `type === 'image' && part.attachment?.attachmentId`，按 `root.seq` 选最新；返回稳定 token（最好 `root.callId + imageIndex + attachmentId`），后续读取通过公开 `get(key)` 或直接通过 token 中的 ref 映射；仍复用现有 `uiConversation.imageUrl(sessionId, part.attachment)` 与 `pcChannel.publish`。注意工具调用结算/Chat 可见时才更新，不能承诺连续实时视频。

**目标若是“Agent 操作中持续看到正在变化的整个桌面”**：不能指望会话消息流；CUA 仅在 Agent 显式截图时产出单帧。需要插件 Host 半区另建经授权的桌面采集/帧流，按照现有 loopback-only WS 协议下发并让 Client 浮窗切换到该源；或安全地复用明确公开、已获授权的采集 provider API（在已检查的 `computerUse.register` 契约中不存在帧订阅）。不要用 Host `attachments` 盲扫全部图片：无法保证是哪一次会话、哪一个窗口以及用户的授权边界。

## 待核验/边界

- 未证实：Zotero 那次 CUA `tool/result` 的精确 Event payload、Client `store.nodes.values()` 中对应节点是否出现、对应 `root.content` 是否含图片。建议在当前 Seat 内**仅开发诊断**输出 CUA 行的 `kind/name/seq/content.map(type, attachmentId)`，切勿打印 base64 或真实附件内容。
- 现有插件实测已抓到 read_image 图，与“`byKey` 恒不存在”矛盾；公开契约不保证它，运行时可能有内部 Map，**不能以此单独解释 CUA 未被抓到**。若 CUA 行的 `content` 为文本，可检查是否图片准入失败、Chat 窗口是否加载、是否 PTC 子调用嵌在 `root.subCalls`；若只在子调用，则递归查询 `subCalls`，或从 Session event 单独投影。不要在取得原始节点前断言哪个分支是事实。
- 64 字符无法确定 URL scheme；需要临时记录 `src.startsWith('blob:')` / `src.startsWith('data:')` 和 `<img>` 的 `onload/onerror`，不要打印完整 URL。
