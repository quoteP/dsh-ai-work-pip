/**
 * npm 发布：把当前 package.json 版本发到 npmjs。
 *
 * 前置：
 *   1. 在 https://www.npmjs.com/settings/<user>/tokens 建 token
 *      （Classic → Automation；或 Granular → Read+Write + 勾选 bypass 2FA）
 *   2. 提供 NPM_TOKEN 环境变量（不给就跑检查，不发布）
 *
 * 用法：
 *   NPM_TOKEN=npm_xxx node scripts/publish-npm.mjs
 *   node scripts/publish-npm.mjs            # 只校验
 *
 * 两个 Windows/平台坑（都踩过）：
 *   - 通过 npm.cmd 调用时，项目路径里的空格会把命令行截断（'C:\Program' 不是命令），
 *     所以优先用 `node <npm-cli.js>`；
 *   - 带 bypass 2FA 的 token 发布可能进入 npm 的 staged 区，CLI 打印成功但
 *     registry 仍看不到该版本，需要在网页 Staged Packages 里批准。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const token = process.env.NPM_TOKEN;
const publish = typeof token === 'string' && token.length > 0;

/** Prefer the npm CLI script over the shell shim: paths with spaces break the shim. */
function resolveNpm() {
  const beside = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  if (fs.existsSync(beside)) return { kind: 'cli', value: beside };
  const lib = path.join(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js');
  if (fs.existsSync(lib)) return { kind: 'cli', value: lib };
  return { kind: 'shim', value: process.platform === 'win32' ? 'npm.cmd' : 'npm' };
}

const npm = resolveNpm();
function npmRun(args, options = {}) {
  const base = { cwd: root, encoding: 'utf8', ...options };
  return npm.kind === 'cli'
    ? execFileSync(process.execPath, [npm.value, ...args], base)
    : execFileSync(npm.value, args, { ...base, shell: process.platform === 'win32' });
}

const problems = [];
const notes = [];
notes.push('npm 调用：' + (npm.kind === 'cli' ? 'node npm-cli.js' : npm.value));

const changelog = fs.readFileSync(path.join(root, 'docs/CHANGELOG.md'), 'utf8');
if (!changelog.includes('## [' + pkg.version + ']')) problems.push('docs/CHANGELOG.md 里没有 ' + pkg.version + ' 的条目');
else notes.push('CHANGELOG 有 ' + pkg.version);

try {
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim();
  if (status.length > 0) problems.push('工作区不干净：\n' + status);
  else notes.push('工作区干净');
} catch {
  problems.push('不是 git 仓库，无法确认提交状态');
}

const registryUrl = 'https://registry.npmjs.org/' + pkg.name;
async function registryVersions() {
  const response = await fetch(registryUrl, { headers: { 'cache-control': 'no-cache' } });
  if (!response.ok) return null;
  const json = await response.json();
  return { latest: json['dist-tags']?.latest, versions: Object.keys(json.versions ?? {}) };
}

const before = await registryVersions();
if (before === null) {
  notes.push('registry 查询失败（网络问题），跳过版本比对');
} else {
  notes.push('npm latest = ' + (before.latest ?? '(空)'));
  if (before.versions.includes(pkg.version)) problems.push('npm 已有 ' + pkg.version + '，需要先升版本');
}

try {
  const pack = JSON.parse(npmRun(['pack', '--dry-run', '--json']));
  const info = pack[0];
  notes.push('包体积 ' + (info.size / 1024 / 1024).toFixed(2) + ' MB，文件数 ' + info.entryCount);
  if (info.files.some((file) => file.path.endsWith('.tgz'))) problems.push('打包内容里混进了 .tgz');
} catch (error) {
  problems.push('npm pack 失败：' + String(error?.stderr ?? error).slice(0, 200));
}

console.log('=== 发布前检查 ===');
for (const note of notes) console.log('  ok   ' + note);
for (const problem of problems) console.log('  FAIL ' + problem);
if (problems.length > 0) {
  console.log('\n有问题，停止。');
  process.exit(1);
}
if (!publish) {
  console.log('\n没有 NPM_TOKEN：只做了检查，没有发布。');
  console.log('设置后重跑：NPM_TOKEN=npm_xxx node scripts/publish-npm.mjs');
  process.exit(0);
}

const npmrc = path.join(root, '.npmrc.publish');
fs.writeFileSync(npmrc, '//registry.npmjs.org/:_authToken=' + token + '\n', { mode: 0o600 });
let failure = null;
try {
  console.log('\n=== npm publish ===');
  console.log(npmRun(['publish', '--access', 'public'], { env: { ...process.env, npm_config_userconfig: npmrc } }).trim());
} catch (error) {
  // Remember it and still clean up: exiting here would leave the token on disk.
  failure = String(error?.stdout ?? '') + String(error?.stderr ?? error);
} finally {
  try {
    fs.rmSync(npmrc, { force: true });
  } catch {}
}

if (failure !== null) {
  console.log('publish 失败：\n' + failure);
  process.exit(1);
}

// The CLI can print success while the version only lands in the staged area.
let after = await registryVersions();
for (let attempt = 0; attempt < 12 && after !== null && !after.versions.includes(pkg.version); attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  after = await registryVersions();
}
if (after !== null && after.versions.includes(pkg.version)) {
  console.log('\nregistry 已可见：' + pkg.version + '（latest = ' + after.latest + '）');
} else {
  console.log('\nCLI 报告成功，但 registry 还看不到 ' + pkg.version + '。');
  console.log('这通常意味着版本进了 npm 的 staged 区（bypass 2FA 的 token 会这样）。');
  console.log('去网页批准：https://www.npmjs.com/settings/' + (process.env.NPM_USER ?? '<user>') + '/staged-packages');
  console.log('批准后再跑一次本脚本（只检查）确认 latest。');
}
