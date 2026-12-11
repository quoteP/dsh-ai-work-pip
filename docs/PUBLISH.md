# 上架清单（GitHub + npm + 插件市场）

当前状态：**已被 DSH Market 收录**（2026-12-10，issue #499 由 bot 自动关闭）；代码、文档、演示素材、本地 git 仓库都已就绪；npm 上仍是 `0.1.0`，需要发 `0.1.2`（市场一键安装走 `pnpm add`，不发新版用户装到的是旧版）。

## npm 发布（0.1.2+）

```bash
# 1) 建 token：npmjs.com → Access Tokens
#    Classic → Automation（绕过 2FA）；或 Granular → Read+Write + 勾选 bypass 2FA + 限定 dsh-ai-work-pip
# 2) 发布（token 只写进临时 .npmrc，发布后自动删除，不进 argv）
NPM_TOKEN=npm_xxx node scripts/publish-npm.mjs
```

脚本会先做四项前置检查（CHANGELOG 有当前版本、工作区干净、npm 上没有同版本、包体积与文件数），全部通过才发布；不给 `NPM_TOKEN` 时只检查不发布。

## 0. 现状核对

| 项 | 状态 |
| --- | --- |
| 包名 `dsh-ai-work-pip` | ✅ 在 npm 上未被占用（2026-12-08 查） |
| 版本 | ✅ `0.1.0` **已发布到 npm**（2026-12-08，`npm view dsh-ai-work-pip version` → 0.1.0） |
| 许可证 | MIT（`LICENSE`） |
| 仓库 | ✅ 已推送到 `github.com/quoteP/dsh-ai-work-pip`（`main` + `v0.1.0` tag），通过 SSH 推送 |
| npm 登录 | ✅ 已登录（`quote_p`） |
| GitHub CLI | ❌ 未安装（`gh` 不在 PATH） |
| 打包校验 | `npm pack --dry-run` 通过（见下） |

## 1. GitHub

```bash
# 在 GitHub 上新建空仓库 dsh-ai-work-pip（不要初始化 README）
git remote add origin git@github.com:<你的用户名>/dsh-ai-work-pip.git
git push -u origin main        # 默认分支可能是 master，按实际来
```

推送后在 `package.json` 补上（目前故意留空，避免写错地址）：

```json
"repository": { "type": "git", "url": "git+https://github.com/<用户名>/dsh-ai-work-pip.git" },
"homepage": "https://github.com/<用户名>/dsh-ai-work-pip#readme",
"bugs": { "url": "https://github.com/<用户名>/dsh-ai-work-pip/issues" }
```

> 建议在 GitHub 仓库设置里加上 topics：`dsh-plugin`、`deepseek-harness`、`picture-in-picture`。

## 2. npm（已完成）

发布于 2026-12-08：`npm publish` 使用一个「Bypass 2FA」的 granular token 完成；新包首次发布走了 npm 的**暂存发布**，placeholder `0.0.0-stage` 先出现在 registry，几分钟后 `0.1.0` 转正（`latest`），tarball 可下载、`npm install` 验证通过。

发布后请在该账号上**删掉那个 token**，并把 "Require two-factor authentication for write actions" 恢复勾选。

### 历史记录（踩坑）
- `npm publish` 报 `EOTP`：账户 2FA 为安全密钥（WebAuthn），CLI 只认 TOTP 动态码；改成 `auth-only` 也仍然要求 OTP。
- 最终用 **Bypass 2FA 的 granular token** 发布成功；该 token 未落盘（临时 `.npmrc` + 一次性文件，发完即删）。

> **2026-12-08 实测**：`npm publish` 返回 `403 ... Two-factor authentication or granular access token with bypass 2fa enabled is required`。
> 账号尚未开启 2FA，而 npm 现在要求发布必须 2FA。两条路：
> 1. 在 npm 账号设置里**开启 2FA**，然后本机终端执行 `npm publish` 并在提示时输入 6 位 OTP；
> 2. 或用带 **bypass 2FA** 的 granular token（风险更高，不推荐长期使用）。
> 本会话的 shell 是非交互的，无法接收 OTP，所以这一步需要你本人在 PowerShell 里跑。

```bash
npm adduser            # 交互式，账号密码只能你本人输入
npm whoami             # 确认登录名
npm publish            # 未 scope 的包默认公开
```

发布前本地自检（我可以代跑，见下）：
`node --check lib/client.js` → `node scripts/verify.mjs` → `npm pack --dry-run`。

## 3. 插件市场

- 市场侧通常以 **npm 包名**收录，或在市场页提交 GitHub 仓库；提交入口以 `插件市场` 页面提示为准。
- 详情页素材已按规范准备：`locale/*.json` 的 `meta.detail` → `docs/DETAIL.md` / `docs/DETAIL.zh.md`，配图 `docs/preview.svg`（无文字、640×300）。
- 演示素材在 `docs/media/`（README 已引用）；建议市场详情页放 `demo-session-working.png` 或 `demo-live.gif`。

## 4. 发布后验证

```bash
# 在干净的 DSH profile 里
dsh plugin add dsh-ai-work-pip        # 或插件页搜索安装
# 确认：插件页出现「AI 工作画中画」；打开浏览器后浮窗出现；9/9 冒烟通过
```

## 5. 已知道具与限制（如实写进商店描述更可信）

- 必须在装 `@linxin666/dsh-client-ui-browser-view` 的环境里使用；没装时浮窗不出现（控制台有一条提示）。
- 页面选择器选中某页后，上游会锁定该页，不再自动跟随 Agent；关掉该页或重启浏览器恢复。
- Electron 里没有 Document PiP，桌面端置顶走视频 PiP；Linux/Wayland 不承诺置顶。

## 6. 回滚

发布 72 小时内可 `npm unpublish dsh-ai-work-pip@0.1.0 --force`；更推荐发一个 patch 版本修复。

## DSH 插件市场提交（2026-12-09）

- Issue：https://github.com/2BingLing/dsh-market/issues/499
- 标题：插件提交：AI 工作画中画（dsh-ai-work-pip 0.1.1）
- 方式：浏览器 manual（fine-grained token 对他人公开仓库只有只读权限，无法用 API 建 issue）
- 正文来源：docs/MARKET-SUBMIT-0.1.1.md
- 坑：PowerShell `Get-Content -Raw | Set-Clipboard` 按 ANSI 读取导致中文乱码；改为 `[System.IO.File]::ReadAllText(path, UTF8)` 后正常。
- npm 已暂停，仅 GitHub 分发。
