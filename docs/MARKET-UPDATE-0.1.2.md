# 0.1.2 更新说明（可直接粘贴为 issue #499 评论）

> 版本 0.1.2 已发布到 GitHub（https://github.com/quoteP/dsh-ai-work-pip/releases 或 main 分支），npm 仍暂停。本次新增三项能力：

## 1. 借出真实浏览器窗口（B 阶段）

配置 `headless: false` 后，Agent 用的浏览器是一个**可见窗口**，可以直接登录、过验证码、手动纠错：

```json
// ~/.dsh/ai-work-pip.config.json
{ "headless": false }
```

- 浮窗标题栏出现「聚焦浏览器窗口」，一键把窗口带到前台；
- 窗口可用 `POST /api/ai-work-pip-browser/window-bounds` 摆到指定位置；
- 可选 `keepProfile: true` 复用固定 profile（`~/.dsh/ai-work-pip/profile`），**登录态跨重启保留**；
- 默认仍是无头（不打扰桌面），需要时才切。

## 2. 稳定的元素 ref（C 阶段）

`browser_snapshot` 的 `ref` 以前每次调用都重新编号，人挑中的 `e3` 可能在下一次快照里变成别的元素。现在 ref 由元素的 `id` / `name` / 结构路径推导（如 `e7076ae8b`），同一元素跨多次快照保持不变，只有页面跳转或 DOM 大改才失效。

## 3. 选择元素交给 Agent（C 阶段）

浮窗新增「选择元素」按钮：

1. 点一下进入拾取模式，画面变十字准星；
2. 点页面里任意按钮 / 输入框 / 链接；
3. 浮窗底部出现 `[e7076ae8b] button “Save”`；
4. 点「交给 Agent」，会话里收到「请操作这个页面元素：[ref] button “Save”，当前页面 https://…」。

Agent 拿到 ref 后可以直接 `browser_click` / `browser_type`，不会点错元素。

## 兼容性与边界

- 仍需 Chrome 或 Edge（自动探测，可用 `chromePath` 指定）；
- 浮窗仍是只读：不转发鼠标键盘，「选择元素」只读取 ref；
- 所有路由 loopback-only；不发任何数据到外部；
- 回归：`node scripts/test-refs.mjs`、`node scripts/test-pick.mjs`、`node scripts/ui-smoke.mjs`。

## 安装

```bash
git clone https://github.com/quoteP/dsh-ai-work-pip.git
dsh plugin add "<本仓库路径>"
```
