# [Plugin] AI 工作画中画（dsh-ai-work-pip）

- 仓库：https://github.com/quoteP/dsh-ai-work-pip
- 版本：0.1.1（GitHub 分发，npm 暂停）
- 类型：cordis bundle（Host + Client 两半）
- 作者：quoteP

## 一句话

在 DSH Web GUI 上开一个始终置顶的小窗，实时看你 Agent 正在用的浏览器；不装浏览器视图插件也能用（插件自带一个私有 headless Chromium）。

## 解决的痛点

1. 长任务里 Agent 在浏览器里干什么看不见 → 浮窗实时画面，支持最近 5 帧回看；
2. 装了浏览器视图的人被它绑死 → 本插件检测不到它时自动回退到自带的私有浏览器；
3. 想看完整页面又要操作 → 提供快照/截图/console 三个工具给 Agent 排错。

## 功能

- 浮窗：拖拽、缩放、折叠、置顶、关闭、Esc；
- 来源：优先借用浏览器视图插件的只读流；缺失时使用自带私有 Chromium（headless、临时 profile、按需启动）；
- 多标签：`×N` 菜单切页/关页；
- 9 个浏览器工具：navigate / snapshot(ref) / click / type / press / scroll / tabs / console / screenshot；
- 配置：`~/.dsh/ai-work-pip.config.json`（headless / 宽高 / 画质 / chromePath）；
- 生命周期：宿主崩溃残留的 Chrome 会在下次启动时被清理。

## 只读边界

浮窗是**只读**的：不转发鼠标键盘。接管输入的全屏模式已在 0.1.1 中移除，后续版本单独评审。

## 安装

```bash
git clone https://github.com/quoteP/dsh-ai-work-pip.git
dsh plugin add "E:/path/to/dsh-ai-work-pip"
```

需要 Chrome 或 Edge；找不到时在配置里指定 `chromePath`。

## 截图

- `docs/media/ui-smoke.png`：浮窗 + 多标签菜单；
- `docs/media/pip-live.png`：实时画面；
- `docs/media/pip-snapshot.png`：仅快照降级。

## 许可

MIT
