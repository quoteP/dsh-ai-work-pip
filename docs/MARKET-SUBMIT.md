# 收录到 DSH Market 的提交材料

> 市场索引：`2BingLing/dsh-market` 仓库的 `web/public/plugins.json`（schemaVersion 2），
> 条目形如 `{ id: "owner/repo", type: "cordis-plugin", name, owner, repo, fullName, description, descriptionZh, homepage, license, topics, tags, curated }`。
> 结论：**它按 GitHub 仓库收录，不按 npm 收录**。

## 1. 仓库侧（1 分钟）

仓库 Settings → Topics，添加：

```
dsh-plugin  dsh  deepseek-harness  cordis-plugin  picture-in-picture  agent-monitor
```

## 2. 提交 issue / PR（复制下面内容）

标题：

```
[新增插件] AI 工作画中画 (dsh-ai-work-pip)
```

正文：

```markdown
## 插件信息

- 仓库：https://github.com/quoteP/dsh-ai-work-pip
- npm：https://www.npmjs.com/package/dsh-ai-work-pip
- 名称：AI 工作画中画 / AI work picture-in-picture
- 类型：cordis-plugin
- 许可证：MIT

## 一句话简介

厌倦了追着 Agent 反复切屏？把它的浏览器实时画面、最近截图和页面切换收进一个可置顶的小窗，随时插话或叫停。

## 详情

浮窗跟随 Agent 驱动的浏览器实时画面；没有实时流时显示它最近一次的工具截图（computer use / 截图 / 读图）。标题栏「×N」点开可滚动页面列表直接切页，行尾可关页。「介入」可以给 Agent 发一句话或二次确认后停止当前运行。只读、只走本机回环。

## 前置依赖

`@linxin666/dsh-client-ui-browser-view`（插件市场可搜到）。未安装时浮窗不出现。

## 配图

见仓库 `docs/media/`：`demo-session-working.png`、`demo-live.gif`、`demo-tabs.gif`、`pip-snapshot.png`。

## 已知限制

- 依赖浏览器视图插件
- 选过页面后暂停自动跟随（关页或重启浏览器恢复）
- Electron 无 Document PiP，桌面置顶走视频 PiP；Wayland 不承诺置顶
```

## 3. 备注

- 索引里的 `curated` 是人工标记位，说明维护者会审；提交时把"能做什么/不能做什么"写清楚更容易过。
- 索引由维护者定期重建（`generatedAt`），收录后通常要等下一轮生成才会出现在市场里。
