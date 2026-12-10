# 0.2 技术调研：browserUse / 市场 / 附件 / 右栏 tab

> 调研对象：`dsh-ai-work-pip@0.1.2`（本仓库 `7e7eb9a`）+ DSH NEXT `0.2.2-rc.5`。
> 调研日期：2026-12-10。**本轮只读，未改任何代码**；唯一新增文件是本文件。
> 证据优先级：运行时包源码（`app.asar` 内 `@deepseek-ai/*` 的 `src/` 与 `README.md`）> DSH 自带文档 > npm 已发布 tarball > 本机 profile > 外部仓库（dsh-market）。
> 每条结论后面都带证据；查不到就写「未证实」，不做推测性断言。

---

## 0. 结论速览

| # | 问题 | 结论 | 一句话依据 |
| --- | --- | --- | --- |
| 1 | 能否复用 `ctx.browserUse` 服务 | **不要迁，继续独立** | 本安装里该服务**不存在**（包未随 DSH 分发）；即使存在，seam 只提供**独占单槽** `register(name)`，不提供工具/状态/帧接口 → 迁过去零收益、只增冲突 |
| 2 | 市场收录规则 | 条目不按 npm 收录、按 GitHub 仓库；**不需要 GitHub Release、不要求 tag 命名**；需要根目录 `cordis.patch.yml`（或 package.json 含 cordis 依赖）。issue #499 **目前不可能被自动收录**（标题前缀不符 + 无 `submission` 标签），且市场索引里确认没有本仓库 | `collector/src/sources/issues.ts:85`、`:192`、`github-search.ts:29-35`；索引 28,085 条 0 命中 |
| 3 | 截图/附件稳定性 | `saveImage` 契约可用且**持久化**（`$DSH_HOME/attachments/v1`、永不自动删除、会话重开可复用）；返回 `ImageAttachmentRef`。跨版本**不是硬承诺**：这些包 pre-1.0，npm 上同名包还停在 `0.0.1-rc.1`，契约只能以运行时为准 | `dsh-attachment/src/index.ts:187`、`types.ts:128-134`、`attachment-local/README.md:56/85/138` |
| 4 | 右栏 tab 槽位 | **有**。`ctx.sidebarRightTabs.register({...})` + slot `sidebar.right.pane.tab`（keyed by `definition.id`），第三方插件 `dsh-better-sidebar@0.33.0` 已在用；旧结论「平台没有给插件注册右栏槽位」**已过时** | `ui-sidebar-right/src/client/index.ts:183`、`tab-registry.ts:254`、`contract/slots.ts:60` |

---

## 1. 调研方法与可复现入口

- 安装目录不是解开的源码树，而是单文件 `app.asar`（273,991,626 B，28,922 个文件）。本轮用一个临时 asar 读取器直接按 offset 读条目（脚本在 `D:\Temp\pip-asar.mjs` / `pip-grep.mjs`，**没有进仓库**）：
  - asar 结构：`[0..3]=4`（pickle 头长度）、`[4..7]=headerPickleSize`、`[8..11]` 与 `[12..15]` 为 pickle 的 size 字段，**头 JSON 从 `offset 16` 开始**；文件数据起点 = 该 JSON 结束位置（本机实测 `headerEnd = base = 7,545,766`，第一个文件 `offset 0`，逐个按 `base + offset` 定位）。
  - 因此下文所有 `@deepseek-ai/...` 路径都指 **asar 内路径**，行号是该文件的**文本行号**（`grep -n` 口径），不是字节偏移。
- 运行时版本：`@deepseek-ai/dsh@0.2.2-rc.5`（`/node_modules/@deepseek-ai/dsh/package.json`）、`@deepseek-ai/cordis@4.1.0`。
- 生效 profile：`~/.dsh/profiles/desktop`（`package.json` 里 `dsh-ai-work-pip: link:E:/my_try/browser pipwindow`）。
- 市场侧：本地缓存 `~/.dsh/plugins/dsh-market/plugins-cache.json`（`generatedAt=2026-12-09T04:16:05Z`，27,886 条）+ 线上索引 `https://dsh.market/plugins-lite.json`（`generatedAt=2026-12-10T09:22:19Z`，**28,085 条**）现场核对。

---

## 2. 问题 1：能否复用 DSH 的 `browserUse` 服务

### 2.1 接口签名（运行时权威）

`@deepseek-ai/dsh-tool-cordis/src/api-catalog.ts:558-568`：

```ts
{
  key: 'browserUse',
  summary: 'Owns one optional provider registration in the shared browser-use service.',
  methods: [
    {
      signature: 'register(name: BrowserUseProviderName): () => Promise<void>',
      description: 'Reserve the sole provider slot until the contribution is disposed. A second registration
        fails even when it repeats the current name. Providers must stop their tools and await owned work
        before releasing this registration.',
      ...
```

同一份目录里的 `computerUse`（`:710-721`）是**逐字相同的设计**：一个独占槽 + 一个 `register(name)`，没有别的方法。这不是巧合，两个 seam 是同一个模板。

已发布 tarball 交叉验证（`npm pack @deepseek-ai/dsh-browser-use@0.1.6-alpha.1` 解出 `lib/types/index.d.ts`）：整个对外类型面就是

```ts
export declare class BrowserUseRegistry extends Service {
  get providerName(): BrowserUseProviderName | undefined
  register(name: BrowserUseProviderName): () => Promise<void>
}
```

`brand.d.ts` 里 `BrowserUseProviderName` 只是一个 `Branded<'BrowserUseProviderName'>` 字符串，不做校验。

### 2.2 关键事实：本安装里这个服务根本不存在

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `@deepseek-ai/dsh-browser-use` 是否随 DSH 分发 | **否**（asar 内 0 个匹配文件） | `list "^/node_modules/@deepseek-ai/dsh-browser-use/"` → total=28922 matched=0 |
| 三个官方 provider（playwright-mcp / chrome-devtools-mcp / stagehand-native） | **全都不在**（0 匹配） | `list "playwright-mcp|stagehand|chrome-devtools-mcp"` → matched=0 |
| 有没有别的包在消费 `ctx.browserUse` | 没有。全库 28 处 `browserUse` 只出现在**生成的** `api-catalog`（声明快照）与 `docs/capability-seams.md`（文档图） | `grep -a -o -b browserUse app.asar` 的偏移全部落在上述两个文件 |
| npm 上能不能拿到兼容版本 | latest=`0.1.6-alpha.1`（peer `cordis ^4.0.2`，勉强可挂）；`0.2.3-alpha.4` 要 `@deepseek-ai/cordis ~4.2.0-alpha.3`，而本机是 **4.1.0** → 装不上 | `npm view ... peerDependencies` |

**结论：在当前 DSH 上 `ctx.browserUse` 是 `undefined`。** 想用它，必须由我们的 bundle 自己把 seam 包挂进宿主 composition（等于替 DSH 装一套服务），再和"将来装官方 provider 的人"抢唯一的槽。

### 2.3 判断：**继续独立，不要改成 provider**

四条理由，全部有据：

1. **迁过去零收益。** seam 契约里没有任何工具路由、状态、帧流、会话归属 —— `browser-use` 包自己的描述是 "This package adds no model-visible tools or browser operations"，"Each provider supplies its own tools and owns browser sessions"（tarball `README.md`）。也就是说 `register()` 只是一块"占位牌"。我们的 9 个工具（`lib/index.js:193-405`）已经是自己在 `ctx.tools` 上注册的，迁过去一行代码都少不掉。
2. **独占槽会把冲突引进用户环境。** "A second registration fails even when it repeats the current name"（`api-catalog.ts:564`）。本机 `computerUse` 的槽就被 `computer-use-cua-driver-native` 占着（`~/.dsh/profiles/desktop/cordis.patch.yml:4`）——同构地，将来官方 `browser-use` provider 一装，我们的注册会让**对方的加载直接失败**（或反之），这比"两个插件各自独立"差得多。
3. **工具重名是硬失败，不是软覆盖。** `tools.register` 的契约是 "duplicates within one layer and the reserved `run_code` name fail"（`api-catalog.ts:4333-4334`）。官方 provider 大概率也叫 `browser_*`；注册成 provider 并不会替我们解决这个命名冲突，反而会让"两者必须二选一"变成加载期异常。
4. **我们的差异化不在 seam 的形状里。** 浮窗的价值是 screencast 帧流（`Page.startScreencast`：`lib/browser.js:790`、`:878`）与稳定 ref（`lib/browser.js:1004-1103`）。seam 没有帧接口，注册了也传不出去；官方 provider 走的是 MCP（playwright / chrome-devtools / stagehand），协议面与浮窗完全不同。

**建议的处置（0.2 最小动作，不是迁移）：**

- 保持现状：`inject = ['webServer','tools']`（`lib/index.js:25`），不碰 `browserUse`。
- 仅在文档里记一条"互斥现实"：官方 browser-use 进驻后，两边工具名会撞，届时用探测让位（见 §6 P1-2）。
- 真要做迁移，最小改动是 `inject` 加 `'browserUse'`、`ctx.get('browserUse')?.register(BrowserUseProviderName('dsh-ai-work-pip'))`、disposer 里先停 9 个工具 —— 约 0.5 人日，**但当前不建议**，理由见上。

---

## 3. 问题 2：市场收录规则，以及 issue #499 之后还差什么

### 3.1 收录机制（两个数据源）

`2BingLing/dsh-market` 每日 06:00 跑一次管道（`CONTRIBUTING.md:8`），入口只有两条：

| 源 | 命中条件 | 证据 |
| --- | --- | --- |
| GitHub topic 搜索 | 仓库带 `dsh-plugin` / `dsh` / `deepseek-harness-plugin` / `dsh-bundle` / `dsh-skill` 之一（外加 `dsh-external` 组织） | `collector/src/sources/github-search.ts:29-35`、`:41-64` |
| 本仓库提交 issue | 标题匹配 `/^\[(提交插件\|提交工具\|数据修正\|submit\|plugins?\|plugin submission)\]/i` **且** 标签含 `submission` | `collector/src/sources/issues.ts:85`、`:89`；标签判定在 `:192` 与 `:249` |

特征检测（决定"是不是 DSH 插件"）：根目录有 `SKILL.md` 或 `skills/`（skill 型）；有 `cordis.patch.yml` / `dsh.profile`，或 package.json 依赖含 cordis（插件型）；成品在子目录的 bundle 仓库也认（`CONTRIBUTING.md:33-35`）。

### 3.2 现场核对：本仓库现在**两条路都不命中**

| 项 | 实际值 | 判定 |
| --- | --- | --- |
| issue #499 标题 | `插件提交：AI 工作画中画（dsh-ai-work-pip 0.1.1）` | ❌ 不以 `[提交插件]` 这类方括号前缀开头 → 正则不匹配 |
| issue #499 标签 | `[]`（API 返回 `"labels": []`） | ❌ 没有 `submission` 标签（作者无权自加） |
| issue #499 状态 | `open`、`comments: 0`、`status: Backlog` | 没有"已收录"自动回复 |
| 仓库 topics | `[]`（`description: null`） | ❌ topic 搜索扫不到 |
| 仓库其他条件 | 非 fork、非 archived | ✅ 满足 |
| 线上市场索引 | `generatedAt=2026-12-10T09:22:19.774Z`、`plugins=28,085`，搜 `quoteP` / `work-pip` → **0 命中** | ❌ 未收录（且该次重建发生在我们提交之后，说明不是"还没轮到"） |

### 3.3 条目字段要求（`@dsh-market/schema@0.1.4` 的 `DshPlugin`）

`~/.dsh/profiles/desktop/node_modules/@dsh-market/schema/dist/types.d.ts` —— 必填字段：`id`（`owner/repo`）、`type`（`skill` | `cordis-plugin`）、`name`、`owner`、`repo`、`fullName`、`stars`、`forks`、`openIssues`、`language`、`description`、`descriptionZh`、`tags`、`curated`、`homepage`、`license`、`topics`、`pushedAt`、`createdAt`、`updatedAt`、`readmeSummary`、`install`。
可选但与我们相关的：`introByAuthor`（作者自述，详情页 C 位）、`submissionIssue`（提交的 issue 号）、`install.dshEngines` / `dshEnginesSource`、`install.commands` / `commandSource`、`install.risky`。

安装方式枚举只有 `skills-add | pnpm-profile | git-clone`（`types.d.ts:7`），但**实测全库 27,345 条 cordis-plugin 100% 是 `pnpm-profile`**（本地缓存统计），也就是说：

- 一键安装实际执行的是 `dsh plugin --profile <p> add <pkg>`（`@dsh-market/core/dist/installer.js:194-220`）；
- 包名优先从 `homepage` 里 `npmjs.com/package/<name>` 抽，抽不到就用 `plugin.name`（`installer.js:329-334`）。

所以：

| 问题 | 答案 | 依据 |
| --- | --- | --- |
| 是否需要 GitHub Release？ | **没有证据要求。** market core 里没有 releases/assets 逻辑（`builds.js` 只处理 pnpm 构建脚本放行）；安装走 pnpm 注册表 | `core/dist/builds.d.ts`、`installer.js:194-220` |
| tag 命名有要求吗？ | **没有。** 全流程没有 tag 解析；本仓库本地只有 `v0.1.0`、远端没有 tag，也不影响收录 | `grep releases\|/tags\|git ls-remote` 在 core/version/update/github 里 0 命中 |
| 需要 `cordis.patch.yml` 吗？ | **要（作为特征）。** 它是插件型检测的入口之一；我们根目录已有（`cordis.patch.yml:1-8`），`package.json:47-49` 的 `dsh.bundle.patch` 也指向它 | `CONTRIBUTING.md:34` |
| 需要 npm 已发布吗？ | **需要（否则装了也是旧版）。** npm `latest=0.1.0`，而仓库已到 0.1.2 | `npm view dsh-ai-work-pip dist-tags` |

### 3.4 提交 issue 之后还需要做什么（按性价比排序）

1. **改 issue 标题**（作者可自改）：`[提交插件] AI 工作画中画（dsh-ai-work-pip）`。不改标题，`issues.ts:85` 的正则永远不匹配 —— 注意 `docs/MARKET-SUBMIT-0.1.1.md` 里草拟的标题是 `[Plugin] ...`（能匹配 `plugins?`），实际提交时被改写成了"插件提交："，这是根因。
2. **给仓库打 topics**：至少 `dsh-plugin`（建议再加 `dsh`、`deepseek-harness`、`cordis-plugin`、`picture-in-picture`），并补 `description`（现在为空）。这一步不依赖维护者，次日 topic 扫描即可命中（`github-search.ts:29-35`）。
3. **发 npm 新版本**：市场一键安装 = `pnpm add dsh-ai-work-pip`，当前会装到 0.1.0（缺 headful 借窗、稳定 ref、元素回传）。这是"收录了但用户装的不是我们想给的版本"的根因。
4. **可选：补作者自述**（`introByAuthor`）。收录后走 `[数据修正]` issue（`CONTRIBUTING.md:41`），或在提交 issue 正文里写进 `作者自述简介：` 段。
5. **收录后**：README 顶部可挂收录徽章（`CONTRIBUTING.md:40`、`PLUGIN-BADGE.md`）；条目里的 `submissionIssue` 会指向 #499，详情页因此能跳到讨论。
6. 若改标题后仍未收录：作者加不了 `submission` 标签，需要在 issue 里直接 @ 维护者请求打标签（这是唯一需要人工的一步）。

---

## 4. 问题 3：截图/附件的稳定性

### 4.1 接口（运行时权威）

`@deepseek-ai/dsh-attachment/src/index.ts:78` 定义 `AttachmentStore extends Service`，`:187`：

```ts
abstract saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef>
```

入参（`src/types.ts:128-134`）：

```ts
export interface SaveImageAttachment {
  data: Uint8Array
  /** Caller-declared media type, checked against fully decoded bytes. */
  mediaType: ImageMediaType          // 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  /** Optional browser/provider display name; it is never interpreted as a path. */
  name?: string
}
```

返回（`src/types.ts:14-33`）：

```ts
export interface ImageAttachmentRef {
  attachmentId: AttachmentId   // 不透明 id（sha256:...），不是文件路径、不是带 token 的 URL
  mediaType: ImageMediaType    // 由存储字节验证得到
  bytes: number                // 精确编码长度
  width: number                // 实际编码宽度
  height: number               // 实际编码高度
  name?: string                // 去掉本地路径信息的展示名
  originalDimensions?: { width: number; height: number }  // 仅在归一化缩小时出现
}
```

我们现在的调用点：`lib/index.js:411-419`（`ctx.get('attachments')` + `typeof saveImage === 'function'` 守卫 + `saveImage({data, mediaType:'image/jpeg', name})`），渲染为内容块 `{ type: 'image', attachment: value.image }`（`lib/index.js:437`）；`browser.js:969/978` 侧用 `Page.captureScreenshot({format:'jpeg'})`，`mediaType` 硬编码 `image/jpeg`。

### 4.2 持久性与有效期

| 问题 | 结论 | 证据 |
| --- | --- | --- |
| 存哪 | `<DSH_HOME>/attachments/v1/objects/<sha256 前2>/<sha256>`，内容寻址、同字节去重、写入走"临时文件 + 硬链接 + 逐级目录 fsync" | `dsh-attachment-local/README.md:85` |
| 会不会被清理 | **不会。永不自动删除**，也不做未引用对象回收 | `dsh-attachment/README.md:120`、`attachment-local/README.md:138` |
| 会话重开还能引用吗 | **能。**"after a restart, a resumed session shows and reuses the same images"；读校验 digest/格式/字节数/尺寸，缺失或损坏显式报错 | `dsh-attachment/README.md:49` |
| 会话日志里存的是什么 | 存**引用**（两种对象：图片 `attachmentId/mediaType/bytes/width/height`，文件 `attachmentId/name/bytes`），不存 base64、不存本地路径 | `dsh/docs/persistence-schema.json:1158`（图片）、`:1311`（文件）、`dsh-attachment/README.md:13` |
| 限制是写入时还是读取时策略 | 写入时（admission）策略，之后收紧限制不会让已存对象不可读 | `attachment-local/README.md:56`、`:81` |
| 具体限制默认值 | `maxImageBytes 50 MiB`、`maxImagesPerMessage 20`、`maxImagePixels 64,000,000`、`maxImageDimension 65535`、归一化 `2048×2048` / `4 MiB` / 长边上限 8192 | `attachment-local/README.md:38-50` |

**对 0.2 有直接影响的一条：**图片会被**归一化重编码**（alpha→WebP，不透明→JPEG，85/75/60 质量梯子取最小可用），所以返回的 `width/height` 是**归一化后**的尺寸，不要假设等于 screencast 视口（1280×800）。若浮窗要拿"截图尺寸 == 视口尺寸"做断言，必须用 ref 里的 `width/height` 或另存一份本地尺寸，不能反推。

### 4.3 跨 DSH 版本是否稳定

**接口面：稳。** 证据是"有多个内部消费者 + 存储带 `v1` 段"：

- `dsh-acp`（`src/content.ts` 里 `attachments.saveImages(images)`）与 `dsh-client-file-upload`（`ctx.attachments.saveImages`）都在用同一族方法。
- 存储路径与对象格式带版本段 `attachments/v1`（`attachment-local/README.md:56/85`），说明作者预期换代会另起段。

**但不构成硬承诺：**

- 全部 `@deepseek-ai/dsh-*` 都在 `0.2.x`（含 `-rc`），按 semver 允许在 minor 里破坏；`browser_screenshot` 依赖的 `saveImage` 是 `AttachmentStore` 上的抽象方法，而 seam 表里 `ctx.attachments` 的实现**只有 `attachment-local` 一个**（`dsh/docs/capability-seams.md:680`，`| ctx.attachments | seam | attachment | attachment-local |`），换实现即可能改语义。
- **npm 上的同名包是陈旧的**：`@deepseek-ai/dsh-attachment` latest = `0.0.1-rc.1`、`attachment-local` = `0.0.1-rc.1`、`client-ui-slots` = `0.0.1-rc.1`，而运行时是 `0.2.2-rc.5`。**不要按 npm 上的 `.d.ts` 写代码**，只能以 `app.asar` 内的 `src/` 为准（这也是本轮为什么逐个读 asar 内源码）。
- 我们已经有 fail-soft 的第一层（`typeof attachments.saveImage !== 'function'` → 抛一条指名错误，`lib/index.js:412-413`），但它是**让整个工具失败**，不是降级。

**未证实：**

- `output.render` 返回的 `{type:'image', attachment}` 是否原样写进会话日志、并在后续轮次被复用（`persistence-schema.json` 里只有两种引用对象，没有"工具渲染块"的形状）。当前可用性只由 0.1.2 实机使用事实支撑，不是契约保证。
- `attachments/v1` 是否在 DSH 大版本升级时迁移（文档只说"永不删除"，没说迁移策略）。

---

## 5. 问题 4：右栏 tab 槽位（更正旧结论）

### 5.1 结论：**有一个完整的公开扩展点**，不只是 `sidebar.right.tab.menu.item`

`@deepseek-ai/dsh-client-ui-sidebar-right@0.2.2-rc.5` 对外提供**两个服务**（`src/client/index.ts:183-184`）：

```ts
const disposeRegistry = ctx.reflect.provide('sidebarRightTabs', tabs)
const disposeService  = ctx.reflect.provide('sidebarRight', controller)
```

即 `ctx.sidebarRightTabs`（tab 类型注册表）与 `ctx.sidebarRight`（导航控制器）。

**注册签名**（`src/client/tab-registry.ts:254`）：

```ts
register(definition: SidebarRightTabDefinition): () => void
```

`SidebarRightTabDefinition` 字段（`src/client/tab-registry.ts:95-120` 的接口注释 + `README.md:86`）：

| 字段 | 必填 | 含义 |
| --- | --- | --- |
| `id` | ✅ | 类型身份，全局唯一（重复注册抛错）；包名是最自然的取值。**同时是同名 slot 的 key** |
| `kind` | ✅ | 类型判别键（`openTab` 用它）；一个 kind 最多容纳一个 `builtin` + 一个 `extension` |
| `patterns` | ⬜ | 资源型才给：`dsh-resource://` 地址的 glob（含 `:` 匹配整地址，否则匹配 URI path） |
| `priority` | ⬜ | `'extension'`（外部插件默认，最高）/ `'builtin'` / `'fallback'` |
| `canOpen(address)` | ⬜ | 否决匹配 |
| `title(address)` | ✅ | tab 标题（开页时捕获；动态标题走 title 槽） |
| `guide` | ⬜ | 宫格卡片（右栏空态/Guide 里可点开）——**这是"用户怎么发现我们"的关键** |
| `keepMounted` | ⬜ | 切走后是否保活（帧流是否继续跑） |
| `multiple` | ⬜ | 允许同 kind 多开 |

**槽位**（`src/client/contract/slots.ts`）：

| Slot | 形状 | 行号 | 用途 |
| --- | --- | --- | --- |
| `sidebar.right.pane.tab` | keyed / scope session / `hookContext: TabHookContext` / `inject: SidebarRightTabInjected` | `:60` | tab **正文**，key = `definition.id` |
| `sidebar.right.pane.tab.title` | keyed，同上 | `:74` | tab **动态标题**（可选） |
| `sidebar.right.tab.guide` | chain | `:85` | 替换 Guide 正文 |
| `sidebar.right.tab.menu.item` | list | `:106` | 我们**目前**用的那个右键菜单项 |

`ctx.slots.register` 的 options 形状：`{ name, key?, id?, order?, label?, priority?, inject?, store? }`（`dsh-client-ui-slots/src/index.ts:897-905`、`:1267`）。

**打开方式**：`ctx.sidebarRight.openTab(kind, options?)` / `ctx.sidebarRight.openResource(address, options?)`（`README.md:96`）。

### 5.2 有第三方插件已在用（不是纸面能力）

- `dsh-better-sidebar@0.33.0`（本机 profile 已装）`lib/client.js:36901`：

```js
const disposeType = tabs.register({
  id, kind: descriptor.id, keepMounted: true, ...,
  priority: 'extension',
  title: (address) => isEditor ? fileTitleOf(address) ?? titleOf(descriptor) : titleOf(descriptor),
  guide: [{ id: descriptor.id, order: descriptor.order ?? 100, title: () => titleOf(descriptor), ... }],
})
```

再配 `ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id, inject: (sessionId) => ({...}) }, Body)`（同文件 `:36876-36890` 一带），并用 `ctx.get('sidebarRightTabs')` 做能力探测（`:4524`、`:54813`）。
它在 `lib/client.js:35903` 还用 `ctx.inject(['sidebarRightTabs'], ...)` 的 seat 形态拿注册表 —— 说明"注入等待服务就绪"这条路也是被验证过的。

- 我们的 `package.json:57` 已经声明了 client inject `@deepseek-ai/dsh-client-ui-sidebar-right`，**依赖面不用改**；客户端里已有 `inject = ['slots','locale']`（`lib/client.js:3096`），要加的是 `sidebarRightTabs`（或用 `ctx.get` 兜底，和宿主半区一个写法）。

### 5.3 对旧结论的更正

- `docs/CODEX-REVIEW.md` §五-2 与 `docs/RELEASE-PLAN.md:49`（C3）写的是"平台没有给插件注册右栏槽位"。C3 的原文语境是"**桌面端真正独立的浮窗**（frameless `BrowserWindow` + `setAlwaysOnTop`）"，那条对；但把它推成"右栏 tab 不可扩展"**是错的**。在 `0.2.2-rc.5` 上右栏 tab 类型是公开扩展点，且已有第三方插件在跑。

### 5.4 落地形态（0.2 可选）

- 注册 **page 型**（不写 `patterns`）：`{ id: 'dsh-ai-work-pip', kind: 'ai-work-pip', title: () => '画中画', guide: [{ id: 'ai-work-pip', order: 50, title: () => '画中画' }], keepMounted: true }`，正文用 `sidebar.right.pane.tab` 渲染"实时帧 + 切片 + 介入栏"。
- 好处：解决 `docs/RELEASE-PLAN.md:39`（B4"第一次用找不到它，入口只有右栏标签页右键"）这个最大支持成本 —— 宫格卡片是**可发现**入口。
- 代价/注意：`keepMounted` 决定帧流是否随 tab 存活；tab 正文与浮窗共用同一条 WS（`/api/ai-work-pip-browser/socket`），要多订阅者广播（宿主现在是 `sinks` 集合，`lib/index.js:92`，天然支持多客户端）；同一 kind 有两屏时要注意 `attach` 语义（谁被观看）。

---

## 6. 0.2 优先级建议（只按证据排）

### P0 —— 不做就"装了没用"或"发不出去"

| # | 事项 | 一句话理由（证据） | 工作量 |
| --- | --- | --- | --- |
| P0-1 | 修市场入口：改 issue 标题为 `[提交插件] …` + 仓库打 `dsh-plugin` 等 topics + 补 description | issue 标题不匹配 `issues.ts:85` 的正则、标签为空、仓库 topics 为空 → 两条数据源都不命中，且线上 28,085 条索引里确认 0 命中 | 0.2 人日（都是网页操作）+ 等一个 06:00 周期 |
| P0-2 | 发 npm 新版本（0.1.2 或直接 0.2.0） | 市场安装 = `pnpm add dsh-ai-work-pip`（`installer.js:194-220`），npm `latest` 还停在 **0.1.0**，收录后用户装到的是缺 headful/稳定 ref/元素回传的旧版 | 0.5 人日（含 PUBLISH 流程与 smoke） |
| P0-3 | `browser_screenshot` 附件缺失时降级而非抛错 | 现在 `attachments.saveImage` 不存在就整条工具失败（`lib/index.js:412-413`），而附件契约是 pre-1.0、只随运行时走 | 0.2 人日 |
| P0-4 | 兼容声明搬家：`dsh.engines.dsh` → 顶层 `engines.dsh`（保留旧字段兼容） | manifest 文档只把 **`engines.dsh`** 列为作者声明位（`dsh-package-manifest/README.md:57`），插件管理器的兼容拒绝也按 `engines.dsh` / DSH peer 归键（`dsh-plugin-manager/README.md:84`）；市场字段 `install.dshEngines` 同源。**待复验**：loader 是否也读嵌套的 `dsh.engines` | 0.1 人日（改 json + 复验一次加载诊断） |

### P1 —— 能力/可发现性

| # | 事项 | 一句话理由（证据） | 工作量 |
| --- | --- | --- | --- |
| P1-1 | 右栏 tab 面板（`ctx.sidebarRightTabs.register` + `sidebar.right.pane.tab`） | 入口客观存在且第三方已跑通（§5.2）；直接消掉"第一次找不到插件"这个最大支持成本（`RELEASE-PLAN.md:39`） | 1 人日（含一个 tab body 与共享 WS 的多订阅） |
| P1-2 | 官方 browser-use 探测让位：若宿主已有 provider，则跳过我们的 9 个工具注册并打一条诊断 | 工具重名在同层是硬失败（`api-catalog.ts:4334`）；而 seam 是独占槽（`:564`）→ 不探测就是"谁后装谁崩" | 0.3 人日 |
| P1-3 | 截图尺寸以 `ImageAttachmentRef.width/height` 为准（不要用视口反推） | 附件会被归一化重编码（`attachment-local/README.md:38-50`），尺寸可能变 | 0.2 人日 |

### P2 —— 观察 / 门后

| # | 事项 | 一句话理由（证据） | 工作量 |
| --- | --- | --- | --- |
| P2-1 | 迁移成 `browserUse` provider | **不建议**：seam 只登记不路由，迁过去零收益且引入独占冲突（§2.3） | 0.5 人日（若真要做） |
| P2-2 | 验证 tool 渲染图片是否随会话持久化并跨轮次复用 | `persistence-schema.json` 只有引用对象形状，没有工具渲染块证据 → 这是"我们截图能不能被下轮看见"的唯一空白 | 0.5 人日（写一个两轮会话的回归） |
| P2-3 | 市场收录自动监测脚本（拉 `plugins-lite.json` 查本仓库 id） | 收录是异步的（每日管道），人工盯等于靠运气；索引 24 MB，`grep id` 即可 | 0.2 人日 |

---

## 7. 未证实清单（写代码前必须回避的假设）

1. **官方 browser-use provider 的完整契约**（工具命名、会话归属、帧流）——本机无该包，只有 `register(name)`；推测"它也叫 `browser_*`"**未证实**。
2. **市场是否要求 GitHub Release / tag** —— 现有 market core 代码与 CONTRIBUTING 都没有要求，但维护者侧的其它脚本（`scripts/`）未全量审计，结论限于"没有证据要求"。
3. **`dsh.engines`（嵌套）是否被 loader 接受** —— 只核到文档位是顶层 `engines.dsh`。
4. **工具 `output.render` 图片块的会话持久化行为**（见 P2-2）。
5. **收录后的评分**（`collector/src/scoring.ts` 五维，含"便捷/信号"）——我们 README 安装段是 `git clone` 而非 `dsh plugin add`，是否压低"便捷度/信号质量"未验证。
6. **`sidebar.right.pane.tab` 与浮窗同时存在时的 `attach` 语义**（两个客户端看同一 tab）——宿主目前是广播（`lib/index.js:92` 的 `sinks`），但"谁锁定当前 tab"的规则未实测。

---

## 8. 复核命令（可复现，只读）

```bash
# 1) DSH 运行时版本与 profile
node -e "const a=require('D:/Temp/pip-asar.mjs')" 2>/dev/null; # 见下：临时 asar 读取器
# asar 读取器（临时脚本，不入库）：
#   node D:/Temp/pip-asar.mjs list  "<regex>"      # 列条目
#   node D:/Temp/pip-asar.mjs cat   "<asar path>"  # 打印文件
#   node D:/Temp/pip-grep.mjs       "<regex>" "<path filter>" <maxHits>

node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/dsh/package.json" | head -5   # 0.2.2-rc.5
node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/cordis/package.json" | grep version

# 2) browserUse seam
node D:/Temp/pip-grep.mjs "browserUse" "" 12
node D:/Temp/pip-asar.mjs list "browser-use|playwright-mcp|stagehand"        # 期望 matched=0
npm view @deepseek-ai/dsh-browser-use dist-tags peerDependencies

# 3) 市场
curl -s https://api.github.com/repos/2BingLing/dsh-market/issues/499 | grep -o '"title":"[^"]*"\|"labels":\[[^]]*\]'
curl -s https://api.github.com/repos/quoteP/dsh-ai-work-pip | grep -o '"topics":\[[^]]*\]'
curl -sL --max-time 280 https://dsh.market/plugins-lite.json | grep -c "work-pip"   # 期望 0 = 未收录
node -e "const j=JSON.parse(require('fs').readFileSync('$HOME/.dsh/plugins/dsh-market/plugins-cache.json','utf8'));console.log(j.generatedAt,j.plugins.length)"

# 4) 附件
node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/dsh-attachment/src/index.ts" | grep -n "abstract saveImage"
node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/dsh-attachment/src/types.ts"  | sed -n '14,45p;128,134p'

# 5) 右栏 tab
node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/dsh-client-ui-sidebar-right/src/client/index.ts" | grep -n "reflect.provide"
node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts" | grep -n "register(definition"
node D:/Temp/pip-asar.mjs cat "/node_modules/@deepseek-ai/dsh-client-ui-sidebar-right/src/client/contract/slots.ts" | grep -n "sidebar\.right\."
grep -n "sidebarRightTabs\|sidebar.right.pane.tab" "$HOME/.dsh/profiles/desktop/node_modules/dsh-better-sidebar/lib/client.js" | head
```
