# 市场提交稿（复制粘贴用）

## 名称

- 中文：AI 工作画中画
- English: AI work picture-in-picture

## 一句话简介

厌倦了追着 Agent 反复切屏？把它正在做的事放进一个可置顶的小窗：实时画面、最近截图、页面切换，随时插话或叫停。

## 详情描述

浮窗跟随 Agent 驱动的浏览器实时画面，也能在没有实时流时显示它最近一次产生的截图（computer use / 截图 / 读图）。标题栏的「×N」可以点开页面列表直接切换要看的标签页，不用打开侧栏。需要介入时点「介入」：给 Agent 一句话（填进草稿并发送），或二次确认后停止当前运行。

- 只读画面，输入仍由 Agent 发起；只有「发话 / 叫停 / 切页」三个人工动作
- 不上传任何页面数据，只走本机回环
- 明暗主题跟随、置顶时保留 chip 作为出口

## 前置依赖

`@linxin666/dsh-client-ui-browser-view`（提供浏览器与画面流）。未安装时浮窗不会出现，控制台会有一条提示。

## 链接

- npm：https://www.npmjs.com/package/dsh-ai-work-pip
- 仓库：https://github.com/quoteP/dsh-ai-work-pip

## 标签

`picture-in-picture`、`browser`、`computer-use`、`monitor`、`intervention`

## 配图建议（按顺序）

1. `docs/media/demo-session-working.png` —— 开发进行中的全景
2. `docs/media/demo-live.gif` —— 浮窗里的页面在跑
3. `docs/media/demo-tabs.gif` —— 页面选择器
4. `docs/media/pip-snapshot.png` —— 整机快照模式

## 已知限制（如实写）

- 必须在装有浏览器视图插件的环境使用
- 页面选择器选过某页后暂停自动跟随，关掉该页或重启浏览器恢复
- Electron 无 Document PiP，桌面置顶走视频 PiP；Linux/Wayland 不承诺置顶
